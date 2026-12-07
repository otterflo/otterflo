//! Storage backends (`contracts/object-storage.md`): the service on a local folder and on
//! versitygw (S3), the storage check's messages (against a fake S3), and `migrate` between a
//! local folder and versitygw.
//!
//! versitygw comes from `make infra` (http://localhost:4371), or `OTTERFLO_TEST_S3_ENDPOINT`. In
//! the storage container, its `S3_ENDPOINT` (http://objects:7070). These tests write only under
//! a new workspace's prefix in the dev bucket, and delete it afterwards.

mod common;

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;

use axum::http::header::RANGE;
use axum::http::{Method, Request, StatusCode};
use common::fake_s3::{FakeS3, Op};
use common::{Options, TestApp, id, random_bytes};
use futures::StreamExt;
use object_store::ObjectStoreExt;
use object_store::path::Path;
use otterflo_chunk::Hash;
use otterflo_storage::backend::{self, StorageSettings, Tuning};
use otterflo_storage::chunks;
use otterflo_storage::migrate;
use otterflo_storage::objects::{self, Objects};
use otterflo_storage::probe::{self, CheckError, Step};
use otterflo_storage::store::Storage;
use uuid::Uuid;

fn plain(settings: &StorageSettings) -> Storage {
    Storage::plain(settings.clone())
}

fn settings(vars: &[(&str, &str)]) -> StorageSettings {
    let vars: HashMap<String, String> = vars
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
    StorageSettings::from_lookup(|name| vars.get(name).cloned()).unwrap()
}

/// A folder that is removed when the test ends.
struct TempDir(std::path::PathBuf);

impl TempDir {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("otterflo-backends-{}", Uuid::new_v4()));
        Self(dir)
    }

    fn local(&self, name: &str) -> StorageSettings {
        StorageSettings::Local {
            dir: self.0.join(name),
        }
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = make_writable(&self.0);
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[cfg(unix)]
fn make_writable(dir: &std::path::Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    for entry in std::fs::read_dir(dir)? {
        let path = entry?.path();
        if path.is_dir() {
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755))?;
        }
    }
    Ok(())
}

#[cfg(not(unix))]
fn make_writable(_: &std::path::Path) -> std::io::Result<()> {
    Ok(())
}

/// The dev stack's versitygw, with its local-only keys. Never another bucket: a plain `http://`
/// `S3_ENDPOINT` is a local service, anything else is ignored.
fn versitygw() -> StorageSettings {
    let endpoint = std::env::var("OTTERFLO_TEST_S3_ENDPOINT")
        .ok()
        .or_else(|| {
            std::env::var("S3_ENDPOINT")
                .ok()
                .filter(|e| e.starts_with("http://"))
        })
        .unwrap_or_else(|| "http://localhost:4371".into());
    settings(&[
        ("STORAGE_BACKEND", "s3"),
        ("S3_ENDPOINT", &endpoint),
        ("S3_BUCKET", "otterflo-dev"),
        ("S3_REGION", "us-east-1"),
        ("S3_ACCESS_KEY_ID", "otterflo"),
        ("S3_SECRET_ACCESS_KEY", "local-only-objects-secret"),
    ])
}

async fn versitygw_objects() -> Objects {
    let settings = versitygw();
    if let Err(err) = probe::check_settings(&settings).await {
        panic!(
            "these tests need versitygw: run `make infra` or set OTTERFLO_TEST_S3_ENDPOINT\n{err:#}"
        );
    }
    backend::build(&settings, Tuning::Serve).unwrap()
}

/// Deletes everything under `ws/<workspace>/` when the test ends, even when it fails.
struct Cleanup {
    objects: Objects,
    workspace: Uuid,
}

impl Drop for Cleanup {
    fn drop(&mut self) {
        let objects = self.objects.clone();
        let prefix = Path::from(format!("ws/{}", self.workspace));
        let _ = std::thread::spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            runtime.block_on(async move {
                let paths = objects
                    .list(Some(&prefix))
                    .map(|meta| meta.map(|m| m.location));
                let mut deleted = objects.delete_stream(paths.boxed());
                while deleted.next().await.is_some() {}
            });
        })
        .join();
    }
}

async fn fake(backend: &str) -> (Arc<FakeS3>, StorageSettings) {
    let (fake, endpoint) = FakeS3::start().await;
    let mut vars = vec![
        ("S3_ENDPOINT", endpoint.as_str()),
        ("S3_BUCKET", "acme-files"),
        ("S3_ACCESS_KEY_ID", "key-id"),
        ("S3_SECRET_ACCESS_KEY", "key-secret"),
    ];
    match backend {
        "b2" => vars.extend([("STORAGE_BACKEND", "b2"), ("S3_REGION", "us-west-004")]),
        "r2" => vars.extend([("STORAGE_BACKEND", "r2"), ("R2_ACCOUNT_ID", "abc123")]),
        _ => vars.push(("STORAGE_BACKEND", "s3")),
    }
    (fake, settings(&vars))
}

/// The check's failure: its step and message.
async fn failure(settings: &StorageSettings) -> (Step, String) {
    let err = probe::check_settings(settings)
        .await
        .expect_err("the check should fail");
    let check = err
        .downcast_ref::<CheckError>()
        .unwrap_or_else(|| panic!("not a check failure: {err:#}"));
    (check.step, check.message.clone())
}

#[tokio::test]
async fn the_check_passes_and_leaves_nothing_behind() {
    let (fake, settings) = fake("s3").await;
    probe::check_settings(&settings).await.unwrap();
    assert!(fake.keys().is_empty(), "left behind: {:?}", fake.keys());
}

#[tokio::test]
async fn b2_rejecting_the_key_asks_about_the_region() {
    let (fake, settings) = fake("b2").await;
    fake.fail(
        Op::Put,
        403,
        "InvalidAccessKeyId",
        "Malformed Access Key Id",
    );
    let (step, message) = failure(&settings).await;
    assert_eq!(step, Step::Write);
    assert!(
        message.starts_with(
            "Storage check failed for the B2 bucket `acme-files` in us-west-004: B2 rejected the \
             key: is the region right?"
        ),
        "{message}"
    );
    assert!(
        message.contains("InvalidAccessKeyId"),
        "the store's words follow: {message}"
    );
}

#[tokio::test]
async fn the_check_names_the_likely_cause() {
    let cases: &[(&str, Op, u16, &str, &str, Step, &str)] = &[
        (
            "b2",
            Op::Put,
            403,
            "SignatureDoesNotMatch",
            "",
            Step::Write,
            "B2 rejected the key's secret: check S3_SECRET_ACCESS_KEY",
        ),
        (
            "b2",
            Op::Put,
            404,
            "NoSuchBucket",
            "",
            Step::Write,
            "there's no bucket `acme-files` in B2's us-west-004",
        ),
        (
            "b2",
            Op::Put,
            403,
            "AccessDenied",
            "",
            Step::Write,
            "B2 refused the write: is the region right?",
        ),
        (
            "b2",
            Op::Delete,
            501,
            "NotImplemented",
            "",
            Step::Delete,
            "doesn't support multi-object delete",
        ),
        (
            "r2",
            Op::Put,
            401,
            "Unauthorized",
            "",
            Step::Write,
            "R2 rejected the key",
        ),
        (
            "r2",
            Op::Put,
            400,
            "InvalidArgument",
            "Credential access key has length 20, should be 32",
            Step::Write,
            "R2 rejected the key",
        ),
        (
            "r2",
            Op::Put,
            404,
            "NoSuchBucket",
            "",
            Step::Write,
            "check S3_BUCKET and R2_ACCOUNT_ID",
        ),
        (
            "s3",
            Op::Put,
            403,
            "InvalidAccessKeyId",
            "",
            Step::Write,
            "rejected the access key: check S3_ACCESS_KEY_ID",
        ),
        (
            "s3",
            Op::Put,
            301,
            "PermanentRedirect",
            "",
            Step::Write,
            "says the region is wrong: check S3_REGION",
        ),
        (
            "s3",
            Op::Put,
            403,
            "RequestTimeTooSkewed",
            "",
            Step::Write,
            "clock is off",
        ),
        (
            "s3",
            Op::Put,
            503,
            "ServiceUnavailable",
            "",
            Step::Write,
            "answered with an error (503)",
        ),
        (
            "s3",
            Op::Get,
            403,
            "AccessDenied",
            "",
            Step::Read,
            "may write to the bucket `acme-files` but not read",
        ),
        (
            "s3",
            Op::Get,
            404,
            "NoSuchKey",
            "",
            Step::Read,
            "reading it back found nothing",
        ),
        (
            "s3",
            Op::Delete,
            403,
            "AccessDenied",
            "",
            Step::Delete,
            "may write and read but not delete",
        ),
    ];
    for (backend, op, status, code, detail, expected_step, expected) in cases {
        let (fake, settings) = fake(backend).await;
        fake.fail(*op, *status, code, detail);
        let (step, message) = failure(&settings).await;
        assert_eq!(step, *expected_step, "{backend} {code}: {message}");
        assert!(message.contains(expected), "{backend} {code}: {message}");
    }
}

#[tokio::test]
async fn a_key_that_may_not_delete_is_explained() {
    // DeleteObjects answers 200, with an error per key.
    let (fake, settings) = fake("b2").await;
    fake.fail_delete_keys("AccessDenied");
    let (step, message) = failure(&settings).await;
    assert_eq!(step, Step::Delete);
    assert!(
        message.contains("may write and read but not delete"),
        "{message}"
    );
    assert!(message.contains("deleteFiles"), "{message}");
}

#[tokio::test]
async fn a_store_that_ignores_ranges_fails_the_check() {
    let (fake, settings) = fake("s3").await;
    fake.ignore_ranges.store(true, Ordering::SeqCst);
    let (step, message) = failure(&settings).await;
    assert_eq!(step, Step::RangeRead);
    assert!(message.contains("ignored the range request"), "{message}");
    assert!(
        fake.keys().is_empty(),
        "the probe object is deleted after a failed read"
    );
}

#[tokio::test]
async fn a_store_that_changes_bytes_fails_the_check() {
    let (fake, settings) = fake("r2").await;
    fake.corrupt_reads.store(true, Ordering::SeqCst);
    let (step, message) = failure(&settings).await;
    assert_eq!(step, Step::Read);
    assert!(
        message.contains("returned other bytes than were written"),
        "{message}"
    );
}

#[tokio::test]
async fn unreachable_stores_are_explained() {
    // Port 1: nothing listens there, and it is never handed out to a test's server (they bind
    // port 0, which picks from the ephemeral range). A port bound and dropped here could be, and
    // then a fake S3 answered.
    let closed = "http://127.0.0.1:1".to_string();
    let started = std::time::Instant::now();
    let (_, message) = failure(&settings(&[
        ("S3_ENDPOINT", &closed),
        ("S3_BUCKET", "acme-files"),
        ("S3_ACCESS_KEY_ID", "key-id"),
        ("S3_SECRET_ACCESS_KEY", "key-secret"),
    ]))
    .await;
    assert!(
        message.contains(&format!("nothing answers at {closed}")),
        "{message}"
    );
    assert!(
        started.elapsed() < Duration::from_secs(30),
        "the check gives up quickly"
    );

    let (_, message) = failure(&settings(&[
        ("STORAGE_BACKEND", "b2"),
        ("S3_REGION", "us-west-004"),
        ("S3_ENDPOINT", "http://s3.us-west-004.invalid"),
        ("S3_BUCKET", "acme-files"),
        ("S3_ACCESS_KEY_ID", "key-id"),
        ("S3_SECRET_ACCESS_KEY", "key-secret"),
    ]))
    .await;
    assert!(
        message.contains("can't find s3.us-west-004.invalid: is the region right?"),
        "{message}"
    );
}

#[tokio::test]
async fn a_local_folder_passes_the_check() {
    let temp = TempDir::new();
    let local = temp.local("objects");
    probe::check_settings(&local).await.unwrap();
    let left: Vec<_> = walk(&temp.0.join("objects"));
    assert!(left.is_empty(), "left behind: {left:?}");
}

#[cfg(unix)]
#[tokio::test]
async fn a_folder_the_service_cannot_write_is_explained() {
    use std::os::unix::fs::PermissionsExt;
    let temp = TempDir::new();
    let dir = temp.0.join("read-only");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o555)).unwrap();
    if std::fs::write(dir.join("root-writes-anyway"), b"x").is_ok() {
        eprintln!("skipped: running as root, so permissions don't stop writes");
        return;
    }
    let (step, message) = failure(&StorageSettings::Local { dir: dir.clone() }).await;
    assert_eq!(step, Step::Write);
    assert!(
        message.contains(&format!(
            "the service's user can't write files in STORAGE_LOCAL_DIR {}",
            dir.display()
        )),
        "{message}"
    );
}

/// Every file under `dir`, relative to it.
fn walk(dir: &std::path::Path) -> Vec<String> {
    let mut files = Vec::new();
    let mut pending = vec![dir.to_path_buf()];
    while let Some(next) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(&next) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                pending.push(path);
            } else {
                files.push(path.strip_prefix(dir).unwrap().display().to_string());
            }
        }
    }
    files.sort();
    files
}

/// Uploads a file big enough to be chunked, reads it back whole and in part, and checks every
/// chunk is in `objects`.
async fn round_trip(app: &TestApp, objects: &Objects) {
    let token = app.token();
    let root = app.root("Marketing").await;
    let data = random_bytes(21, 5 * 1024 * 1024 + 17);
    let node = id(&app
        .upload(&token, root, "brand-guide.pdf", None, &data)
        .await["node"]["id"]);
    let read = app.get(&format!("/v1/nodes/{node}/content"), &token).await;
    assert_eq!(read.status, StatusCode::OK);
    assert!(read.body == data, "the file reads back");
    let request = Request::builder()
        .method(Method::GET)
        .uri(format!("/v1/nodes/{node}/content"))
        .header("authorization", format!("Bearer {token}"))
        .header(RANGE, "bytes=1000000-1500000")
        .body(axum::body::Body::empty())
        .unwrap();
    let part = app.request(request).await;
    assert_eq!(part.status, StatusCode::PARTIAL_CONTENT);
    assert!(
        part.body == data[1_000_000..=1_500_000],
        "a range reads back"
    );
    let manifest = app
        .get(&format!("/v1/nodes/{node}/manifest"), &token)
        .await
        .json();
    let listed = manifest["chunks"].as_array().unwrap();
    assert!(listed.len() > 1, "the file is chunked");
    for chunk in listed {
        let hash: Hash = chunk["hash"].as_str().unwrap().parse().unwrap();
        let stored = objects::get_chunk(objects, app.workspace_id, &hash, None)
            .await
            .unwrap();
        assert_eq!(Hash::of(&stored), hash);
    }
}

/// `PUT /v1/chunks/{hash}`: a chunk no version uses.
async fn upload_unused_chunk(app: &TestApp, data: &[u8]) -> Hash {
    let hash = Hash::of(data);
    let response = app
        .send(
            Method::PUT,
            &format!("/v1/chunks/{hash}"),
            Some(&app.token()),
            None,
            data.to_vec(),
        )
        .await;
    assert_eq!(response.status, StatusCode::CREATED, "{}", response.text());
    hash
}

#[tokio::test]
async fn the_service_runs_on_a_local_folder() {
    let temp = TempDir::new();
    let local = temp.local("objects");
    let objects = backend::build(&local, Tuning::Serve).unwrap();
    let app = TestApp::with(Options {
        objects: Some(objects.clone()),
        ..Options::default()
    })
    .await;
    round_trip(&app, &objects).await;

    // Chunks are plain files at their keys.
    let files = walk(&temp.0.join("objects"));
    assert!(!files.is_empty());
    let prefix = format!("ws/{}/chunks/", app.workspace_id);
    assert!(
        files.iter().all(|file| file.starts_with(&prefix)),
        "{files:?}"
    );

    // The sweep deletes a chunk no version uses, and only that one.
    let unused = upload_unused_chunk(&app, &random_bytes(22, 90 * 1024)).await;
    let unused_file = temp
        .0
        .join("objects")
        .join(objects::chunk_path(app.workspace_id, &unused).as_ref());
    assert!(unused_file.is_file());
    chunks::sweep(&app.db.pool, &objects, Duration::ZERO)
        .await
        .unwrap();
    assert!(!unused_file.exists(), "the unused chunk's file is deleted");
    assert_eq!(walk(&temp.0.join("objects")), files, "the used chunks stay");
}

#[tokio::test]
async fn versitygw_passes_the_check() {
    probe::check_settings(&versitygw()).await.unwrap();
}

#[tokio::test]
async fn the_service_runs_on_versitygw() {
    let objects = versitygw_objects().await;
    let app = TestApp::with(Options {
        objects: Some(objects.clone()),
        ..Options::default()
    })
    .await;
    let _cleanup = Cleanup {
        objects: objects.clone(),
        workspace: app.workspace_id,
    };
    round_trip(&app, &objects).await;
    let unused = upload_unused_chunk(&app, &random_bytes(23, 90 * 1024)).await;
    chunks::sweep(&app.db.pool, &objects, Duration::ZERO)
        .await
        .unwrap();
    assert!(
        objects
            .head(&objects::chunk_path(app.workspace_id, &unused))
            .await
            .is_err(),
        "the unused chunk is deleted from the bucket"
    );
}

/// `count` chunks of different sizes for `workspace` in `objects`; returns their hashes.
async fn put_chunks(objects: &Objects, workspace: Uuid, count: u64) -> Vec<Hash> {
    let mut hashes = Vec::new();
    for i in 0..count {
        let data = random_bytes(100 + i, 1000 + i as usize * 777);
        let hash = Hash::of(&data);
        objects::put_chunk(objects, workspace, &hash, data.into())
            .await
            .unwrap();
        hashes.push(hash);
    }
    hashes
}

fn options(workspace: Uuid) -> migrate::Options {
    migrate::Options {
        jobs: 4,
        sample: 5,
        dry_run: false,
        workspaces: vec![workspace],
    }
}

#[tokio::test]
async fn migrates_between_a_local_folder_and_versitygw() {
    let temp = TempDir::new();
    let workspace = Uuid::new_v4();
    let from = temp.local("from");
    let local = backend::build(&from, Tuning::Serve).unwrap();
    let hashes = put_chunks(&local, workspace, 12).await;
    local
        .put(
            &Path::from(format!("ws/{workspace}/notes.txt")),
            b"not a chunk".to_vec().into(),
        )
        .await
        .unwrap();
    let bucket = versitygw();
    let _cleanup = Cleanup {
        objects: versitygw_objects().await,
        workspace,
    };

    // Local to versitygw: every chunk, and a sample checked by hash.
    let report = migrate::run(
        &plain(&from),
        &plain(&bucket),
        &options(workspace),
        None,
        |_| {},
    )
    .await
    .unwrap();
    assert!(report.ok(), "{report:?}");
    assert_eq!(
        (
            report.chunks,
            report.copied,
            report.skipped,
            report.other,
            report.verified
        ),
        (12, 12, 0, 1, 5)
    );
    assert!(report.copied_bytes > 12 * 1000);

    // Again: nothing to copy.
    let again = migrate::run(
        &plain(&from),
        &plain(&bucket),
        &options(workspace),
        None,
        |_| {},
    )
    .await
    .unwrap();
    assert_eq!((again.copied, again.skipped), (0, 12), "{again:?}");
    assert_eq!(again.skipped_bytes, report.copied_bytes);

    // A chunk missing from the target (an interrupted run) is copied, the rest skipped.
    let target = versitygw_objects().await;
    target
        .delete(&objects::chunk_path(workspace, &hashes[3]))
        .await
        .unwrap();
    let resumed = migrate::run(
        &plain(&from),
        &plain(&bucket),
        &options(workspace),
        None,
        |_| {},
    )
    .await
    .unwrap();
    assert_eq!((resumed.copied, resumed.skipped), (1, 11), "{resumed:?}");

    // A dry run copies nothing.
    let dry = temp.local("dry");
    let mut dry_options = options(workspace);
    dry_options.dry_run = true;
    let report = migrate::run(&plain(&bucket), &plain(&dry), &dry_options, None, |_| {})
        .await
        .unwrap();
    assert_eq!((report.copied, report.verified), (12, 0), "{report:?}");
    assert!(walk(&temp.0.join("dry")).is_empty());

    // versitygw back to another folder: the same bytes.
    let to = temp.local("to");
    let mut back_options = options(workspace);
    back_options.sample = 100;
    let report = migrate::run(&plain(&bucket), &plain(&to), &back_options, None, |_| {})
        .await
        .unwrap();
    assert!(report.ok(), "{report:?}");
    assert_eq!((report.copied, report.verified, report.other), (12, 12, 0));
    let copy = backend::build(&to, Tuning::Serve).unwrap();
    for hash in &hashes {
        let original = objects::get_chunk(&local, workspace, hash, None)
            .await
            .unwrap();
        let copied = objects::get_chunk(&copy, workspace, hash, None)
            .await
            .unwrap();
        assert_eq!(original, copied);
    }
    let summary = report.summary(&plain(&to), &back_options);
    assert!(summary.contains("Copied 12 of 12 chunks"), "{summary}");
    assert!(summary.contains("12 match"), "{summary}");
}

#[tokio::test]
async fn migrate_leaves_out_damaged_chunks_and_says_so() {
    let temp = TempDir::new();
    let workspace = Uuid::new_v4();
    let from = temp.local("from");
    let local = backend::build(&from, Tuning::Serve).unwrap();
    put_chunks(&local, workspace, 3).await;
    let damaged = Hash::of(b"what the bytes should be");
    local
        .put(
            &objects::chunk_path(workspace, &damaged),
            b"other bytes".to_vec().into(),
        )
        .await
        .unwrap();
    let to = temp.local("to");
    let report = migrate::run(
        &plain(&from),
        &plain(&to),
        &migrate::Options::default(),
        None,
        |_| {},
    )
    .await
    .unwrap();
    assert!(!report.ok());
    assert_eq!(
        (report.chunks, report.copied, report.failed),
        (4, 3, 1),
        "{report:?}"
    );
    assert!(
        report.failures[0].contains("don't match its hash"),
        "{report:?}"
    );
    let copy = backend::build(&to, Tuning::Serve).unwrap();
    assert!(
        copy.head(&objects::chunk_path(workspace, &damaged))
            .await
            .is_err(),
        "the damaged chunk isn't copied"
    );
    let summary = report.summary(&plain(&to), &migrate::Options::default());
    assert!(summary.contains("run the same command again"), "{summary}");
}

#[tokio::test]
async fn migrate_refuses_to_copy_onto_itself() {
    let temp = TempDir::new();
    let from = temp.local("objects");
    backend::build(&from, Tuning::Serve).unwrap();
    let same = StorageSettings::Local {
        dir: temp.0.join("objects").join("..").join("objects"),
    };
    let err = migrate::run(
        &plain(&from),
        &plain(&same),
        &migrate::Options::default(),
        None,
        |_| {},
    )
    .await
    .unwrap_err();
    assert!(
        err.to_string().contains("where the chunks already are"),
        "{err}"
    );
}
