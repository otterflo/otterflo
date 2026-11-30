//! OPT-IN, and never in `make test`: the storage check and `migrate` against real AWS S3,
//! Cloudflare R2 and Backblaze B2 buckets. They need test buckets and keys, and the founder's OK
//! (real requests, a few KiB each run).
//!
//! Each provider's settings live in a file in the `migrate --to` format (`STORAGE_BACKEND`,
//! `S3_BUCKET`, keys …; docs/self-hosting/storage.md), named by `OTTERFLO_LIVE_S3`,
//! `OTTERFLO_LIVE_R2` or `OTTERFLO_LIVE_B2`. A provider without its variable is skipped:
//!
//! ```sh
//! OTTERFLO_LIVE_B2=~/b2-test.env cargo test -p otterflo-storage --test live_backends -- --ignored
//! ```
//!
//! Each run writes under a new workspace's prefix and deletes it at the end.

use futures::StreamExt;
use object_store::ObjectStoreExt;
use object_store::path::Path;
use otterflo_chunk::Hash;
use otterflo_storage::backend::{self, Tuning};
use otterflo_storage::objects::{self, Objects};
use otterflo_storage::store::Storage;
use otterflo_storage::{migrate, probe};
use uuid::Uuid;

async fn delete_prefix(objects: &Objects, workspace: Uuid) {
    let prefix = Path::from(format!("ws/{workspace}"));
    let paths = objects
        .list(Some(&prefix))
        .map(|meta| meta.map(|m| m.location));
    let mut deleted = objects.delete_stream(paths.boxed());
    while let Some(result) = deleted.next().await {
        result.expect("delete the test's chunks");
    }
}

async fn live(variable: &str) {
    let Some(file) = std::env::var_os(variable) else {
        eprintln!("skipped: {variable} is not set");
        return;
    };
    let storage = migrate::settings_file(file).expect("read the settings file");
    let settings = storage.backend.clone();
    probe::check_settings(&settings)
        .await
        .unwrap_or_else(|err| panic!("{err:#}"));

    let workspace = Uuid::new_v4();
    let dir = std::env::temp_dir().join(format!("otterflo-live-{workspace}"));
    let from = backend::StorageSettings::Local {
        dir: dir.join("from"),
    };
    let local = backend::build(&from, Tuning::Serve).unwrap();
    let mut hashes = Vec::new();
    for i in 0..3u8 {
        let data = vec![i; 4096 + i as usize];
        let hash = Hash::of(&data);
        objects::put_chunk(&local, workspace, &hash, data.into())
            .await
            .unwrap();
        hashes.push(hash);
    }
    let options = migrate::Options {
        workspaces: vec![workspace],
        ..migrate::Options::default()
    };
    let remote = backend::build(&settings, Tuning::Serve).unwrap();
    let up = migrate::run(
        &Storage::plain(from.clone()),
        &storage,
        &options,
        None,
        |_| {},
    )
    .await;
    let back_to = backend::StorageSettings::Local {
        dir: dir.join("to"),
    };
    let down = match &up {
        Ok(_) => Some(
            migrate::run(
                &storage,
                &Storage::plain(back_to.clone()),
                &options,
                None,
                |_| {},
            )
            .await,
        ),
        Err(_) => None,
    };
    delete_prefix(&remote, workspace).await;
    let up = up.unwrap();
    assert!(up.ok(), "{up:?}");
    assert_eq!((up.copied, up.verified), (3, 3));
    let down = down.unwrap().unwrap();
    assert!(down.ok(), "{down:?}");
    assert_eq!(down.copied, 3);
    let copy = backend::build(&back_to, Tuning::Serve).unwrap();
    for hash in &hashes {
        let data = objects::get_chunk(&copy, workspace, hash, Some(10..20))
            .await
            .unwrap();
        assert_eq!(data.len(), 10);
    }
    let _ = std::fs::remove_dir_all(dir);
    assert!(
        remote
            .head(&objects::chunk_path(workspace, &hashes[0]))
            .await
            .is_err()
    );
}

#[tokio::test]
#[ignore = "live: real AWS S3; needs OTTERFLO_LIVE_S3 and the founder's OK"]
async fn aws_s3() {
    live("OTTERFLO_LIVE_S3").await;
}

#[tokio::test]
#[ignore = "live: real Cloudflare R2; needs OTTERFLO_LIVE_R2 and the founder's OK"]
async fn cloudflare_r2() {
    live("OTTERFLO_LIVE_R2").await;
}

#[tokio::test]
#[ignore = "live: real Backblaze B2; needs OTTERFLO_LIVE_B2 and the founder's OK"]
async fn backblaze_b2() {
    live("OTTERFLO_LIVE_B2").await;
}
