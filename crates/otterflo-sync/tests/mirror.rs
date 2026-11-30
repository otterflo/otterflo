//! The mirror (the demo and the CLI's start) against the dev stack: two folders, as two
//! computers, kept in step with one workspace, and the watcher and feed doing it unattended.

#[macro_use]
mod common;

use std::path::Path;
use std::sync::Arc;

use common::{Account, eventually, random_bytes, temp_dir};
use otterflo_sync::{Mirror, MirrorReport};

fn mirror(account: &Account, root: &Path, device: &str) -> Arc<Mirror> {
    let engine = account.engine(&Mirror::state_dir_for(root), device);
    Arc::new(Mirror::new(engine, root).unwrap())
}

async fn pass(mirror: &Mirror) -> MirrorReport {
    let report = mirror.sync_once().await.unwrap();
    assert!(report.errors.is_empty(), "{:?}", report.errors);
    report
}

fn read(root: &Path, path: &str) -> Option<Vec<u8>> {
    std::fs::read(root.join(path)).ok()
}

fn put(root: &Path, path: &str, data: &[u8]) {
    let path = root.join(path);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, data).unwrap();
}

#[tokio::test]
async fn mirrors_a_workspace_both_ways() {
    let account = account_or_skip!("mirror");
    let storage = account.storage().await;
    let dir = temp_dir("mirror");
    let (root_a, root_b) = (dir.join("a"), dir.join("b"));
    let a = mirror(&account, &root_a, "Device A");
    let b = mirror(&account, &root_b, "Device B");

    // The team folders come down, and what is in them.
    storage
        .upload(&account.marketing, "welcome.md", b"Welcome")
        .await;
    let first = pass(&a).await;
    assert!(
        first
            .created_local_folders
            .contains(&"/Marketing".to_string())
    );
    assert!(root_a.join("Finance").is_dir());
    assert_eq!(read(&root_a, "Marketing/welcome.md").unwrap(), b"Welcome");
    assert!(pass(&a).await.is_quiet(), "a second pass has nothing to do");

    // New files and folders go up; the "Never synced" list stays here.
    let big = random_bytes(7, 3 * 1024 * 1024 + 5);
    put(&root_a, "Marketing/plan.md", b"# Plan");
    put(&root_a, "Marketing/Drafts/idea.md", b"An idea");
    put(&root_a, "Marketing/video.bin", &big);
    put(&root_a, "Marketing/.DS_Store", b"junk");
    put(&root_a, "Marketing/plan.md.swp", b"swap");
    put(&root_a, "Marketing/.claude/settings.local.json", b"{}");
    put(
        &root_a,
        "Marketing/.claude/settings.json",
        b"{\"shared\":true}",
    );
    put(&root_a, "Local only/notes.md", b"no team folder");
    let up = pass(&a).await;
    assert!(
        up.created_remote_folders
            .contains(&"/Marketing/Drafts".to_string())
    );
    assert!(
        up.uploaded
            .contains(&"/Marketing/Drafts/idea.md".to_string())
    );
    assert!(
        up.skipped.iter().any(|s| s.starts_with("/Local only")),
        "{:?}",
        up.skipped
    );
    for path in [
        "/Marketing/plan.md",
        "/Marketing/video.bin",
        "/Marketing/.claude/settings.json",
    ] {
        assert!(storage.resolve(path).await.is_some(), "{path} uploaded");
    }
    for path in [
        "/Marketing/.DS_Store",
        "/Marketing/plan.md.swp",
        "/Marketing/.claude/settings.local.json",
        "/Local only",
    ] {
        assert!(storage.resolve(path).await.is_none(), "{path} stays local");
    }
    assert!(pass(&a).await.is_quiet());

    // The other computer gets it all, except what never syncs.
    pass(&b).await;
    assert_eq!(read(&root_b, "Marketing/plan.md").unwrap(), b"# Plan");
    assert_eq!(
        read(&root_b, "Marketing/Drafts/idea.md").unwrap(),
        b"An idea"
    );
    assert_eq!(read(&root_b, "Marketing/video.bin").unwrap(), big);
    assert_eq!(
        read(&root_b, "Marketing/.claude/settings.json").unwrap(),
        b"{\"shared\":true}"
    );
    assert!(read(&root_b, "Marketing/.DS_Store").is_none());
    assert!(read(&root_b, "Marketing/.claude/settings.local.json").is_none());

    // An edit on B reaches A.
    put(&root_b, "Marketing/plan.md", b"# Plan, edited on B");
    let edited = pass(&b).await;
    assert_eq!(edited.uploaded, ["/Marketing/plan.md"]);
    let down = pass(&a).await;
    assert_eq!(down.downloaded, ["/Marketing/plan.md"]);
    assert_eq!(
        read(&root_a, "Marketing/plan.md").unwrap(),
        b"# Plan, edited on B"
    );

    // Renames and moves in Otterflo move the local files.
    let welcome = storage.resolve("/Marketing/welcome.md").await.unwrap();
    storage
        .rename(welcome["id"].as_str().unwrap(), "hello.md")
        .await;
    let drafts = storage.resolve("/Marketing/Drafts").await.unwrap();
    storage
        .rename(drafts["id"].as_str().unwrap(), "Ideas")
        .await;
    let moved = pass(&a).await;
    assert!(moved.moved_local.contains(&(
        "/Marketing/welcome.md".to_string(),
        "/Marketing/hello.md".to_string()
    )));
    assert_eq!(read(&root_a, "Marketing/hello.md").unwrap(), b"Welcome");
    assert_eq!(
        read(&root_a, "Marketing/Ideas/idea.md").unwrap(),
        b"An idea"
    );
    assert!(!root_a.join("Marketing/Drafts").exists());
    assert!(pass(&a).await.is_quiet());

    // A delete here deletes in Otterflo, and on B.
    std::fs::remove_file(root_a.join("Marketing/hello.md")).unwrap();
    let deleted = pass(&a).await;
    assert_eq!(deleted.deleted_remote, ["/Marketing/hello.md"]);
    assert!(storage.resolve("/Marketing/hello.md").await.is_none());
    let gone = pass(&b).await;
    assert!(
        gone.deleted_local
            .contains(&"/Marketing/welcome.md".to_string()),
        "{gone:?}"
    );
    assert!(!root_b.join("Marketing/welcome.md").exists());
    assert_eq!(
        read(&root_b, "Marketing/Ideas/idea.md").unwrap(),
        b"An idea"
    );

    // A delete in Otterflo deletes here.
    let video = storage.resolve("/Marketing/video.bin").await.unwrap();
    storage.delete(video["id"].as_str().unwrap()).await;
    let removed = pass(&a).await;
    assert_eq!(removed.deleted_local, ["/Marketing/video.bin"]);

    // Both edit one file: A's reaches Otterflo first; B keeps both.
    put(&root_a, "Marketing/Ideas/idea.md", b"A's take");
    put(&root_b, "Marketing/Ideas/idea.md", b"B's take!");
    pass(&a).await;
    let both = pass(&b).await;
    assert_eq!(both.conflicts.len(), 1, "{both:?}");
    assert_eq!(
        read(&root_b, "Marketing/Ideas/idea.md").unwrap(),
        b"A's take"
    );
    assert_eq!(
        read(&root_b, "Marketing/Ideas/idea (Device B).md").unwrap(),
        b"B's take!"
    );
    assert!(pass(&b).await.is_quiet());
    pass(&a).await;
    assert_eq!(
        read(&root_a, "Marketing/Ideas/idea (Device B).md").unwrap(),
        b"B's take!"
    );

    // Both make a new file with one name: the same content is one file, different content
    // keeps both.
    put(&root_a, "Finance/q4.md", b"same");
    put(&root_b, "Finance/q4.md", b"same");
    put(&root_a, "Finance/budget.md", b"A's budget");
    put(&root_b, "Finance/budget.md", b"B's budget");
    pass(&a).await;
    let merged = pass(&b).await;
    assert_eq!(merged.conflicts.len(), 1, "{merged:?}");
    assert_eq!(read(&root_b, "Finance/budget.md").unwrap(), b"A's budget");
    assert_eq!(
        read(&root_b, "Finance/budget (Device B).md").unwrap(),
        b"B's budget"
    );
    assert_eq!(read(&root_b, "Finance/q4.md").unwrap(), b"same");
    assert!(storage.resolve("/Finance/q4 (Device B).md").await.is_none());
    assert!(pass(&b).await.is_quiet());
}

#[tokio::test]
async fn the_mirror_survives_a_restart() {
    let account = account_or_skip!("mirror-restart");
    let storage = account.storage().await;
    let root = temp_dir("mirror-restart");
    {
        let a = mirror(&account, &root, "Device A");
        put(&root, "Marketing/kept.md", b"kept");
        pass(&a).await;
        pass(&a).await;
    }
    // While it is off: a change in Otterflo, and one here.
    storage
        .upload(&account.marketing, "while-off.md", b"from Otterflo")
        .await;
    put(&root, "Marketing/offline.md", b"written offline");
    let a = mirror(&account, &root, "Device A");
    let report = pass(&a).await;
    assert_eq!(report.downloaded, ["/Marketing/while-off.md"]);
    assert_eq!(report.uploaded, ["/Marketing/offline.md"]);
    assert!(storage.resolve("/Marketing/offline.md").await.is_some());
    assert_eq!(read(&root, "Marketing/kept.md").unwrap(), b"kept");
    assert!(pass(&a).await.is_quiet());
}

#[tokio::test]
async fn the_mirror_watches_both_sides() {
    let account = account_or_skip!("mirror-watch");
    let storage = account.storage().await;
    let root = temp_dir("mirror-watch");
    let a = mirror(&account, &root, "Device A");
    pass(&a).await;

    let (stop, stopped) = tokio::sync::watch::channel(false);
    let running = tokio::spawn(a.clone().run(stopped));

    // A file written here goes up without asking.
    put(&root, "Marketing/watched.md", b"seen by the watcher");
    let up = eventually(20, || async {
        storage.resolve("/Marketing/watched.md").await.is_some()
    })
    .await;
    assert!(up, "the watcher uploads a new file");

    // A file made in Otterflo comes down, cued by the change feed.
    storage
        .upload(&account.marketing, "from-otterflo.md", b"cued by the feed")
        .await;
    let down = eventually(20, || async {
        read(&root, "Marketing/from-otterflo.md").is_some()
    })
    .await;
    assert!(down, "the feed brings down a new file");

    stop.send(true).unwrap();
    running.await.unwrap().unwrap();
}
