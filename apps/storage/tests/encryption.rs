//! The encryption layer (`contracts/object-storage.md`, "Encryption"): the service on an
//! encrypted store, the key check's messages, the database check, rotation with `rekey` and
//! `key drop` (the commands themselves, run as a process), `migrate` between plain and encrypted
//! stores on a local folder and on versitygw, and the format's overhead on a real file.
//!
//! versitygw comes from `make infra` (http://localhost:4371), or `OTTERFLO_TEST_S3_ENDPOINT`, as
//! in `tests/backends.rs`. Every encrypted test on versitygw uses the same fixed test key, so
//! their key check objects in the shared dev bucket agree; they write only under a new
//! workspace's prefix and delete it afterwards.

mod common;

use std::collections::HashMap;
use std::path::{Path as FsPath, PathBuf};
use std::process::Command;
use std::sync::Arc;
use std::time::Duration;

use axum::http::header::RANGE;
use axum::http::{Method, Request, StatusCode};
use chrono::{TimeZone, Utc};
use common::{Options, TestApp, id, random_bytes};
use futures::StreamExt;
use object_store::ObjectStoreExt;
use object_store::path::Path;
use otterflo_chunk::Hash;
use otterflo_storage::backend::StorageSettings;
use otterflo_storage::encryption::format;
use otterflo_storage::encryption::keys::{self, StorageKey};
use otterflo_storage::encryption::store::EncryptedStore;
use otterflo_storage::encryption::{KeyCheckError, key_check_path};
use otterflo_storage::objects::{Objects, chunk_path};
use otterflo_storage::store::{self, Opened, Purpose, Storage};
use otterflo_storage::{chunks, migrate, rekey};
use uuid::Uuid;

/// A folder that is removed when the test ends.
struct TempDir(PathBuf);

impl TempDir {
    fn new() -> Self {
        Self(std::env::temp_dir().join(format!("otterflo-encryption-{}", Uuid::new_v4())))
    }

    fn local(&self, name: &str) -> StorageSettings {
        StorageSettings::Local {
            dir: self.0.join(name),
        }
    }

    fn key(&self, name: &str) -> PathBuf {
        self.0.join("keys").join(name)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Every file under `dir`, relative to it.
fn walk(dir: &FsPath) -> Vec<String> {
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

fn check_error(err: &anyhow::Error) -> String {
    err.downcast_ref::<KeyCheckError>()
        .unwrap_or_else(|| panic!("not a key check error: {err:#}"))
        .message
        .clone()
}

async fn open(storage: &Storage) -> Opened {
    store::open(storage, Purpose::Serve)
        .await
        .unwrap_or_else(|err| panic!("{err:#}"))
}

/// Uploads a file of `len` bytes to `root`; returns its node and bytes.
async fn upload(app: &TestApp, root: Uuid, name: &str, seed: u64, len: usize) -> (Uuid, Vec<u8>) {
    let data = random_bytes(seed, len);
    let node = id(&app.upload(&app.token(), root, name, None, &data).await["node"]["id"]);
    (node, data)
}

async fn read(app: &TestApp, node: Uuid) -> Vec<u8> {
    let read = app
        .get(&format!("/v1/nodes/{node}/content"), &app.token())
        .await;
    assert_eq!(read.status, StatusCode::OK, "{}", read.text());
    read.body.to_vec()
}

async fn read_range(app: &TestApp, node: Uuid, from: usize, to: usize) -> Vec<u8> {
    let request = Request::builder()
        .method(Method::GET)
        .uri(format!("/v1/nodes/{node}/content"))
        .header("authorization", format!("Bearer {}", app.token()))
        .header(RANGE, format!("bytes={from}-{to}"))
        .body(axum::body::Body::empty())
        .unwrap();
    let part = app.request(request).await;
    assert_eq!(part.status, StatusCode::PARTIAL_CONTENT);
    part.body.to_vec()
}

/// The hashes of a node's chunks.
async fn chunk_hashes(app: &TestApp, node: Uuid) -> Vec<Hash> {
    let manifest = app
        .get(&format!("/v1/nodes/{node}/manifest"), &app.token())
        .await
        .json();
    manifest["chunks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|chunk| chunk["hash"].as_str().unwrap().parse().unwrap())
        .collect()
}

/// The service, with the TestApp's database, on another store.
fn switch_store(app: &mut TestApp, objects: Objects) {
    let mut state = app.state.clone();
    state.objects = objects;
    app.router = otterflo_storage::router(state);
}

#[tokio::test]
async fn the_service_runs_on_an_encrypted_local_folder() {
    let temp = TempDir::new();
    let key_file = temp.key("storage-key");
    let storage = Storage::encrypted(temp.local("objects"), &key_file);
    let opened = open(&storage).await;
    assert!(
        opened
            .notes
            .iter()
            .any(|note| note.contains("Made a new storage key")),
        "{:?}",
        opened.notes
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(&key_file).unwrap().permissions().mode();
        assert_eq!(
            mode & 0o777,
            0o600,
            "the key file is the service's user's only"
        );
    }
    let app = TestApp::with(Options {
        objects: Some(opened.objects.clone()),
        ..Options::default()
    })
    .await;
    let root = app.root("Marketing").await;
    let (node, data) = upload(&app, root, "brand-guide.pdf", 31, 5 * 1024 * 1024 + 17).await;
    assert!(read(&app, node).await == data, "the file reads back");
    assert!(
        read_range(&app, node, 1_000_000, 1_500_000).await == data[1_000_000..=1_500_000],
        "a range reads back"
    );
    // Across a chunk's segment boundary, and the last byte.
    assert!(read_range(&app, node, 65_530, 65_545).await == data[65_530..=65_545]);
    let last = data.len() - 1;
    assert!(read_range(&app, node, last, last).await == data[last..]);

    // On disk: ciphertext under HMAC names, no hash, no plaintext.
    let hashes = chunk_hashes(&app, node).await;
    assert!(hashes.len() > 1, "the file is chunked");
    let dir = temp.0.join("objects");
    let files = walk(&dir);
    let chunk_files: Vec<_> = files.iter().filter(|f| f.starts_with("ws/")).collect();
    assert_eq!(chunk_files.len(), hashes.len(), "{files:?}");
    for file in &chunk_files {
        for hash in &hashes {
            assert!(!file.contains(&hash.to_hex()), "{file} names a hash");
        }
        let bytes = std::fs::read(dir.join(file)).unwrap();
        assert_eq!(&bytes[..4], b"OFE1");
        assert!(!bytes.windows(48).any(|w| w == &data[2_000_000..2_000_048]));
    }
    assert!(
        files.contains(&"otterflo-key-check/1".to_string()),
        "{files:?}"
    );

    // The database check finds a recorded chunk where it should be.
    store::check_database(&app.db.pool, &storage, &opened)
        .await
        .unwrap();

    // The sweep deletes an unused chunk by its HMAC name.
    let unused = random_bytes(32, 90 * 1024);
    let hash = Hash::of(&unused);
    let response = app
        .send(
            Method::PUT,
            &format!("/v1/chunks/{hash}"),
            Some(&app.token()),
            None,
            unused,
        )
        .await;
    assert_eq!(response.status, StatusCode::CREATED);
    let before = walk(&dir).len();
    chunks::sweep(&app.db.pool, &opened.objects, Duration::ZERO)
        .await
        .unwrap();
    assert_eq!(walk(&dir).len(), before - 1, "the unused chunk is gone");
    assert!(read(&app, node).await == data, "the used ones stay");
}

#[tokio::test]
async fn the_key_check_explains_what_is_wrong() {
    let temp = TempDir::new();
    let local = temp.local("objects");
    let key_file = temp.key("storage-key");
    let first = open(&Storage::encrypted(local.clone(), &key_file)).await;
    first
        .objects
        .put(
            &chunk_path(Uuid::new_v4(), &Hash::of(b"x")),
            b"x".to_vec().into(),
        )
        .await
        .unwrap();

    // Another server's key.
    let other = temp.key("other-key");
    keys::create(&other, &StorageKey::generate().unwrap()).unwrap();
    let err = store::open(&Storage::encrypted(local.clone(), &other), Purpose::Serve)
        .await
        .err()
        .unwrap();
    let message = check_error(&err);
    assert!(
        message.starts_with(&format!(
            "The storage key doesn't open what is stored in the local folder {}. Is \
             STORAGE_ENCRYPTION_KEY_FILE ({}) the file this server used?",
            temp.0.join("objects").display(),
            other.display()
        )),
        "{message}"
    );

    // The key file is gone, but the store holds encrypted files: no new key is made.
    let gone = temp.key("gone");
    for purpose in [Purpose::Serve, Purpose::Check] {
        let err = store::open(&Storage::encrypted(local.clone(), &gone), purpose)
            .await
            .err()
            .unwrap();
        let message = check_error(&err);
        assert!(
            message.contains(&format!(
                "STORAGE_ENCRYPTION_KEY_FILE ({}) is missing, but the local folder",
                gone.display()
            )) && message.contains("Restore the key file from its backup"),
            "{message}"
        );
        assert!(!gone.exists(), "no key was made");
    }
    let err = store::open(&Storage::encrypted(local.clone(), &gone), Purpose::Source)
        .await
        .err()
        .unwrap();
    assert!(check_error(&err).contains("otterflo-storage key create"));

    // A key file that isn't one.
    let broken = temp.key("broken");
    std::fs::write(&broken, "otterflo-storage-key 1\nnames AAAA\n").unwrap();
    let err = store::open(&Storage::encrypted(local.clone(), &broken), Purpose::Serve)
        .await
        .err()
        .unwrap();
    let message = check_error(&err);
    assert!(
        message.contains("isn't a storage key file: line 2: not 32 bytes"),
        "{message}"
    );

    // An older copy of the key file, from before a rotation.
    let backup = temp.key("backup");
    std::fs::copy(&key_file, &backup).unwrap();
    let mut key = keys::load(&key_file).unwrap();
    key.rotate().unwrap();
    keys::replace(&key_file, &key).unwrap();
    open(&Storage::encrypted(local.clone(), &key_file)).await;
    assert!(temp.0.join("objects/otterflo-key-check/2").is_file());
    let err = store::open(&Storage::encrypted(local.clone(), &backup), Purpose::Serve)
        .await
        .err()
        .unwrap();
    let message = check_error(&err);
    assert!(
        message.contains("holds files sealed with storage key version 2, which")
            && message.contains("is it an older copy?"),
        "{message}"
    );

    // A new store: `check` uses a throwaway key and writes nothing that stays.
    let fresh = temp.local("fresh");
    let opened = store::open(&Storage::encrypted(fresh, &gone), Purpose::Check)
        .await
        .unwrap();
    assert!(
        opened.notes[0].contains("throwaway key"),
        "{:?}",
        opened.notes
    );
    assert!(!gone.exists());
    assert!(walk(&temp.0.join("fresh")).is_empty());
}

#[tokio::test]
async fn the_database_check_finds_the_other_kind_of_store() {
    let temp = TempDir::new();
    let local = temp.local("objects");
    // Plain chunks, recorded in the database.
    let plain = open(&Storage::plain(local.clone())).await;
    let app = TestApp::with(Options {
        objects: Some(plain.objects.clone()),
        ..Options::default()
    })
    .await;
    let root = app.root("Marketing").await;
    upload(&app, root, "plan.pdf", 41, 300_000).await;
    store::check_database(&app.db.pool, &Storage::plain(local.clone()), &plain)
        .await
        .unwrap();

    // The same folder with encryption on: stop.
    let encrypted = Storage::encrypted(local.clone(), temp.key("storage-key"));
    let opened = open(&encrypted).await;
    let err = store::check_database(&app.db.pool, &encrypted, &opened)
        .await
        .unwrap_err();
    assert!(
        err.to_string()
            .contains("holds chunks stored without encryption, but STORAGE_ENCRYPTION is on"),
        "{err}"
    );

    // Encrypted chunks in a store opened without encryption: stop too.
    let other = temp.local("encrypted");
    let sealed_storage = Storage::encrypted(other.clone(), temp.key("second-key"));
    let sealed = open(&sealed_storage).await;
    let mut app = app;
    switch_store(&mut app, sealed.objects.clone());
    upload(&app, root, "notes.pdf", 42, 300_000).await;
    sqlx::query("DELETE FROM storage.version_chunks")
        .execute(&app.db.pool)
        .await
        .unwrap();
    // Only the encrypted file's chunks stay recorded.
    let keep: Vec<(Uuid, Vec<u8>)> =
        sqlx::query_as("SELECT workspace_id, hash FROM storage.chunks")
            .fetch_all(&app.db.pool)
            .await
            .unwrap();
    for (workspace, hash) in keep {
        let hash = Hash::from_slice(&hash).unwrap();
        if sealed
            .objects
            .head(&chunk_path(workspace, &hash))
            .await
            .is_err()
        {
            sqlx::query("DELETE FROM storage.chunks WHERE workspace_id = $1 AND hash = $2")
                .bind(workspace)
                .bind(hash.as_bytes().as_slice())
                .execute(&app.db.pool)
                .await
                .unwrap();
        }
    }
    let plain_view = Storage::plain(other);
    let opened = open(&plain_view).await;
    let err = store::check_database(&app.db.pool, &plain_view, &opened)
        .await
        .unwrap_err();
    assert!(
        err.to_string()
            .contains("holds encrypted chunks, but STORAGE_ENCRYPTION is off"),
        "{err}"
    );
}

/// Runs `otterflo-storage <args>` with only `vars` set; returns its output.
fn command(args: &[&str], vars: &[(&str, &str)]) -> (bool, String, String) {
    let output = Command::new(env!("CARGO_BIN_EXE_otterflo-storage"))
        .args(args)
        .env_clear()
        .envs(vars.iter().copied())
        .env("RUST_LOG", "warn")
        .output()
        .expect("run otterflo-storage");
    (
        output.status.success(),
        String::from_utf8_lossy(&output.stdout).into_owned(),
        String::from_utf8_lossy(&output.stderr).into_owned(),
    )
}

#[tokio::test]
async fn rotation_rekey_and_drop() {
    let temp = TempDir::new();
    let key_file = temp.key("storage-key");
    let dir = temp.0.join("objects");
    let key_path = key_file.display().to_string();
    let dir_path = dir.display().to_string();

    // `key create` and `key export`.
    let only_key = [("STORAGE_ENCRYPTION_KEY_FILE", key_path.as_str())];
    let (ok, out, _) = command(&["key", "create"], &only_key);
    assert!(ok, "{out}");
    assert!(out.contains("Made the storage key at"), "{out}");
    let (ok, _, err) = command(&["key", "create"], &only_key);
    assert!(!ok && err.contains("already exists"), "{err}");
    let (ok, exported, reminder) = command(&["key", "export"], &only_key);
    assert!(ok);
    assert_eq!(exported, std::fs::read_to_string(&key_file).unwrap());
    assert!(reminder.contains("password manager"), "{reminder}");

    // Files sealed with version 1.
    let storage = Storage::encrypted(temp.local("objects"), &key_file);
    let first = open(&storage).await;
    let mut app = TestApp::with(Options {
        objects: Some(first.objects.clone()),
        ..Options::default()
    })
    .await;
    let root = app.root("Finance").await;
    let (old_node, old_data) = upload(&app, root, "budget.xlsx", 51, 2 * 1024 * 1024 + 5).await;
    let old_hashes = chunk_hashes(&app, old_node).await;
    let db_url = app.db.url();
    let service = [
        ("STORAGE_BACKEND", "local"),
        ("STORAGE_LOCAL_DIR", dir_path.as_str()),
        ("STORAGE_ENCRYPTION", "on"),
        ("STORAGE_ENCRYPTION_KEY_FILE", key_path.as_str()),
        ("DATABASE_URL", db_url.as_str()),
    ];

    // `key rotate`; the running store reads the file again when it meets version 2.
    let (ok, out, _) = command(&["key", "rotate"], &only_key);
    assert!(ok && out.contains("Added version 2"), "{out}");
    let second = open(&storage).await;
    switch_store(&mut app, second.objects.clone());
    let (new_node, new_data) = upload(&app, root, "forecast.xlsx", 52, 700_000).await;
    let new_hashes = chunk_hashes(&app, new_node).await;
    let sealed = second.encrypted.as_ref().unwrap();
    for hash in &old_hashes {
        assert_eq!(
            sealed
                .stored_version(&chunk_path(app.workspace_id, hash))
                .await
                .unwrap(),
            1
        );
    }
    for hash in &new_hashes {
        assert_eq!(
            sealed
                .stored_version(&chunk_path(app.workspace_id, hash))
                .await
                .unwrap(),
            2
        );
    }
    switch_store(&mut app, first.objects.clone());
    assert!(
        read(&app, new_node).await == new_data,
        "a store started before the rotation reads version 2 after reading the file again"
    );

    // Version 1 can't be dropped while chunks use it.
    let (ok, _, err) = command(&["key", "drop", "1"], &service);
    assert!(!ok, "dropped too early");
    assert!(
        err.contains(&format!(
            "{} of {} chunks still use version 1",
            old_hashes.len(),
            old_hashes.len() + new_hashes.len()
        )) && err.contains("rekey --from 1"),
        "{err}"
    );
    let (ok, _, err) = command(&["key", "drop", "2"], &service);
    assert!(!ok && err.contains("current storage key version"), "{err}");

    // `rekey`: a dry run counts, then the old chunks are rewritten with version 2.
    let (ok, out, _) = command(&["rekey", "--from", "1", "--dry-run"], &service);
    assert!(ok, "{out}");
    assert!(
        out.contains(&format!(
            "Dry run: {} of {} chunks",
            old_hashes.len(),
            old_hashes.len() + new_hashes.len()
        )),
        "{out}"
    );
    let (ok, out, err) = command(&["rekey", "--from", "1"], &service);
    assert!(ok, "{out}\n{err}");
    assert!(
        out.contains(&format!("Rewrote {} of", old_hashes.len())),
        "{out}"
    );
    let report = rekey::uses(&app.db.pool, sealed, 1, 4).await.unwrap();
    assert_eq!((report.of_version, report.failed), (0, 0));
    let (ok, _, err) = command(&["rekey", "--from", "2"], &service);
    assert!(!ok && err.contains("rotate"), "{err}");

    // `key drop 1`: gone from the file and the store; everything still reads.
    let (ok, out, err) = command(&["key", "drop", "1"], &service);
    assert!(ok, "{out}\n{err}");
    assert!(out.contains("dropped it from"), "{out}");
    let key = keys::load(&key_file).unwrap();
    assert_eq!(key.newest_first(), vec![2]);
    assert!(!dir.join("otterflo-key-check/1").exists());
    let third = open(&storage).await;
    switch_store(&mut app, third.objects.clone());
    assert!(read(&app, old_node).await == old_data);
    assert!(read(&app, new_node).await == new_data);
    assert!(
        read_range(&app, old_node, 1_500_000, 1_600_000).await == old_data[1_500_000..=1_600_000]
    );
}

/// The fixed key every encrypted versitygw test uses, so their key check objects agree.
fn shared_test_key(temp: &TempDir) -> PathBuf {
    let path = temp.key("versitygw-test-key");
    let key = StorageKey::with_first_version(
        [0x5a; 32],
        Utc.with_ymd_and_hms(2026, 11, 28, 0, 0, 0).unwrap(),
    );
    keys::create(&path, &key).unwrap();
    path
}

fn versitygw() -> StorageSettings {
    let endpoint = std::env::var("OTTERFLO_TEST_S3_ENDPOINT")
        .ok()
        .or_else(|| {
            std::env::var("S3_ENDPOINT")
                .ok()
                .filter(|e| e.starts_with("http://"))
        })
        .unwrap_or_else(|| "http://localhost:4371".into());
    let vars: HashMap<&str, String> = [
        ("STORAGE_BACKEND", "s3".to_string()),
        ("S3_ENDPOINT", endpoint),
        ("S3_BUCKET", "otterflo-dev".into()),
        ("S3_REGION", "us-east-1".into()),
        ("S3_ACCESS_KEY_ID", "otterflo".into()),
        ("S3_SECRET_ACCESS_KEY", "local-only-objects-secret".into()),
    ]
    .into_iter()
    .collect();
    StorageSettings::from_lookup(|name| vars.get(name).cloned()).unwrap()
}

/// Deletes everything under `ws/<workspace>/` in the raw store when the test ends.
struct Cleanup {
    raw: Objects,
    workspace: Uuid,
}

impl Drop for Cleanup {
    fn drop(&mut self) {
        let raw = self.raw.clone();
        let prefix = Path::from(format!("ws/{}", self.workspace));
        let _ = std::thread::spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            runtime.block_on(async move {
                let paths = raw.list(Some(&prefix)).map(|meta| meta.map(|m| m.location));
                let mut deleted = raw.delete_stream(paths.boxed());
                while deleted.next().await.is_some() {}
            });
        })
        .join();
    }
}

fn options(workspace: Uuid) -> migrate::Options {
    migrate::Options {
        jobs: 4,
        sample: 100,
        dry_run: false,
        workspaces: vec![workspace],
    }
}

/// Every chunk the app's workspace records reads the same from `objects` as `data` says.
async fn same_chunks(objects: &Objects, workspace: Uuid, hashes: &[Hash]) {
    for hash in hashes {
        let data = otterflo_storage::objects::get_chunk(objects, workspace, hash, None)
            .await
            .unwrap();
        assert_eq!(Hash::of(&data), *hash);
    }
}

#[tokio::test]
async fn migrates_between_plain_and_encrypted_local_folders() {
    let temp = TempDir::new();
    let plain_a = Storage::plain(temp.local("a"));
    let a = open(&plain_a).await;
    let app = TestApp::with(Options {
        objects: Some(a.objects.clone()),
        ..Options::default()
    })
    .await;
    let root = app.root("Design").await;
    let (node, _) = upload(&app, root, "logo.psd", 61, 3 * 1024 * 1024).await;
    let (other, _) = upload(&app, root, "mark.psd", 62, 400_000).await;
    let mut hashes = chunk_hashes(&app, node).await;
    hashes.extend(chunk_hashes(&app, other).await);
    let ws = app.workspace_id;
    let pool = &app.db.pool;

    // Plain to encrypted: a new key is made for the target; names and bytes change.
    let encrypted_b = Storage::encrypted(temp.local("b"), temp.key("b-key"));
    let report = migrate::run(&plain_a, &encrypted_b, &options(ws), None, |_| {})
        .await
        .unwrap();
    assert!(report.ok(), "{report:?}");
    assert_eq!(
        (report.chunks, report.copied, report.verified),
        (
            hashes.len() as u64,
            hashes.len() as u64,
            hashes.len() as u64
        )
    );
    assert!(temp.key("b-key").is_file());
    let b_files = walk(&temp.0.join("b"));
    for hash in &hashes {
        assert!(
            !b_files.iter().any(|f| f.contains(&hash.to_hex())),
            "{b_files:?}"
        );
    }
    // Again: everything is there, at the same plaintext size.
    let again = migrate::run(&plain_a, &encrypted_b, &options(ws), None, |_| {})
        .await
        .unwrap();
    assert_eq!(
        (again.copied, again.skipped),
        (0, hashes.len() as u64),
        "{again:?}"
    );

    // Encrypted to plain: listed from the storage schema, decrypted, checked by hash.
    let err = migrate::run(
        &encrypted_b,
        &Storage::plain(temp.local("c")),
        &options(ws),
        None,
        |_| {},
    )
    .await
    .unwrap_err();
    assert!(err.to_string().contains("set DATABASE_URL"), "{err}");
    let plain_c = Storage::plain(temp.local("c"));
    let report = migrate::run(&encrypted_b, &plain_c, &options(ws), Some(pool), |_| {})
        .await
        .unwrap();
    assert!(report.ok(), "{report:?}");
    assert_eq!((report.copied, report.other), (hashes.len() as u64, 0));
    let mut a_files: Vec<_> = walk(&temp.0.join("a"))
        .into_iter()
        .filter(|f| f.starts_with("ws/"))
        .collect();
    let mut c_files: Vec<_> = walk(&temp.0.join("c"))
        .into_iter()
        .filter(|f| f.starts_with("ws/"))
        .collect();
    a_files.sort();
    c_files.sort();
    assert_eq!(a_files, c_files, "the same plain chunks, at their hashes");
    for file in &a_files {
        assert_eq!(
            std::fs::read(temp.0.join("a").join(file)).unwrap(),
            std::fs::read(temp.0.join("c").join(file)).unwrap()
        );
    }

    // Encrypted to encrypted, with another key: decrypted, then sealed again.
    let encrypted_d = Storage::encrypted(temp.local("d"), temp.key("d-key"));
    let report = migrate::run(&encrypted_b, &encrypted_d, &options(ws), Some(pool), |_| {})
        .await
        .unwrap();
    assert!(report.ok(), "{report:?}");
    let d = open(&encrypted_d).await;
    same_chunks(&d.objects, ws, &hashes).await;
    let wrong = EncryptedStore::new(
        d.raw.clone(),
        Arc::new(keys::load(&temp.key("b-key")).unwrap()),
    );
    assert!(
        wrong.get(&chunk_path(ws, &hashes[0])).await.is_err(),
        "b's key opens nothing of d's"
    );

    // A damaged encrypted chunk is left out and reported.
    let b = open(&encrypted_b).await;
    let stored = b
        .encrypted
        .as_ref()
        .unwrap()
        .stored_path(&chunk_path(ws, &hashes[0]));
    let file = temp.0.join("b").join(stored.as_ref());
    let mut bytes = std::fs::read(&file).unwrap();
    bytes[100] ^= 1;
    std::fs::write(&file, bytes).unwrap();
    let report = migrate::run(
        &encrypted_b,
        &Storage::plain(temp.local("e")),
        &options(ws),
        Some(pool),
        |_| {},
    )
    .await
    .unwrap();
    assert_eq!(
        (report.copied, report.failed),
        (hashes.len() as u64 - 1, 1),
        "{report:?}"
    );
    assert!(report.failures[0].contains("didn't open"), "{report:?}");
}

#[tokio::test]
async fn migrates_between_plain_and_encrypted_on_versitygw() {
    let temp = TempDir::new();
    let key = shared_test_key(&temp);
    let bucket = Storage::encrypted(versitygw(), &key);
    let opened = match store::open(&bucket, Purpose::Serve).await {
        Ok(opened) => opened,
        Err(err) => panic!(
            "these tests need versitygw: run `make infra` or set OTTERFLO_TEST_S3_ENDPOINT\n{err:#}"
        ),
    };

    // The service on encrypted versitygw.
    let app = TestApp::with(Options {
        objects: Some(opened.objects.clone()),
        ..Options::default()
    })
    .await;
    let _cleanup = Cleanup {
        raw: opened.raw.clone(),
        workspace: app.workspace_id,
    };
    let root = app.root("Sales").await;
    let (node, data) = upload(&app, root, "deck.key", 71, 2 * 1024 * 1024 + 99).await;
    assert!(read(&app, node).await == data);
    assert!(read_range(&app, node, 70_000, 140_000).await == data[70_000..=140_000]);
    let hashes = chunk_hashes(&app, node).await;
    for hash in &hashes {
        let raw = opened.raw.head(&chunk_path(app.workspace_id, hash)).await;
        assert!(raw.is_err(), "no object in the bucket is named by its hash");
    }
    let ws = app.workspace_id;

    // Encrypted versitygw to a plain local folder, and back into a fresh workspace prefix of
    // the bucket from that folder.
    let local = Storage::plain(temp.local("plain"));
    let report = migrate::run(&bucket, &local, &options(ws), Some(&app.db.pool), |_| {})
        .await
        .unwrap();
    assert!(report.ok(), "{report:?}");
    assert_eq!(report.copied, hashes.len() as u64);
    let plain = open(&local).await;
    same_chunks(&plain.objects, ws, &hashes).await;

    // Plain local to encrypted versitygw, under another workspace.
    let moved = Uuid::new_v4();
    let _moved_cleanup = Cleanup {
        raw: opened.raw.clone(),
        workspace: moved,
    };
    for hash in &hashes {
        let bytes = otterflo_storage::objects::get_chunk(&plain.objects, ws, hash, None)
            .await
            .unwrap();
        otterflo_storage::objects::put_chunk(&plain.objects, moved, hash, bytes)
            .await
            .unwrap();
    }
    let report = migrate::run(&local, &bucket, &options(moved), None, |_| {})
        .await
        .unwrap();
    assert!(report.ok(), "{report:?}");
    assert_eq!(
        (report.copied, report.verified),
        (hashes.len() as u64, hashes.len() as u64)
    );
    same_chunks(&opened.objects, moved, &hashes).await;
    let again = migrate::run(&local, &bucket, &options(moved), None, |_| {})
        .await
        .unwrap();
    assert_eq!(again.skipped, hashes.len() as u64, "{again:?}");
    // The key check object stays for the next test with the shared key.
    assert!(opened.raw.head(&key_check_path(1)).await.is_ok());
}

#[tokio::test]
async fn the_encrypted_probe_catches_what_the_plain_one_does() {
    use common::fake_s3::FakeS3;
    use otterflo_storage::probe::{CheckError, Step};
    use std::sync::atomic::Ordering;

    for (ignore_ranges, step, expected) in [
        (true, Step::RangeRead, "ignored the range request"),
        (false, Step::Read, "returned other bytes than were written"),
    ] {
        let temp = TempDir::new();
        let (fake, endpoint) = FakeS3::start().await;
        let vars: HashMap<&str, String> = [
            ("S3_ENDPOINT", endpoint),
            ("S3_BUCKET", "acme-files".to_string()),
            ("S3_ACCESS_KEY_ID", "key-id".into()),
            ("S3_SECRET_ACCESS_KEY", "key-secret".into()),
        ]
        .into_iter()
        .collect();
        let settings = StorageSettings::from_lookup(|name| vars.get(name).cloned()).unwrap();
        let storage = Storage::encrypted(settings, temp.key("storage-key"));
        if ignore_ranges {
            fake.ignore_ranges.store(true, Ordering::SeqCst);
        } else {
            fake.corrupt_reads.store(true, Ordering::SeqCst);
        }
        let err = store::open(&storage, Purpose::Check).await.err().unwrap();
        let check = err
            .downcast_ref::<CheckError>()
            .unwrap_or_else(|| panic!("not a check failure: {err:#}"));
        assert_eq!(check.step, step, "{}", check.message);
        assert!(check.message.contains(expected), "{}", check.message);
        assert!(
            fake.keys()
                .iter()
                .all(|key| !key.contains("otterflo-probe")),
            "the probe is deleted: {:?}",
            fake.keys()
        );
    }
}

#[test]
fn a_10_mb_file_stores_this_many_bytes() {
    // 10,000,000 bytes of random data, chunked as the clients chunk it.
    let data = random_bytes(81, 10_000_000);
    let content = otterflo_chunk::scan(&data[..]).unwrap();
    let chunks = content.manifest_chunks();
    let stored: u64 = chunks
        .iter()
        .map(|chunk| format::sealed_len(chunk.size))
        .sum();
    let segments: u64 = chunks
        .iter()
        .map(|chunk| format::segments(chunk.size))
        .sum();
    println!(
        "10,000,000 bytes: {} chunks, {segments} segments, {stored} bytes stored ({} more, {:.4}%)",
        chunks.len(),
        stored - 10_000_000,
        (stored - 10_000_000) as f64 / 100_000.0
    );
    assert_eq!(
        stored,
        10_000_000 + 16 * chunks.len() as u64 + 16 * segments
    );
    // 8 chunks of 157 segments in all: 2,640 bytes more (0.026%).
    assert_eq!((chunks.len(), segments, stored), (8, 157, 10_002_640));
}
