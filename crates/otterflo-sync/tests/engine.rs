//! The engine against the dev stack's storage service: downloads, uploads, renames, moves and
//! deletes, conflicts, the "Never synced" list, the cursor across a restart, the change feed,
//! agent labels, and the UniFFI object. See `common` for the setup.

#[macro_use]
mod common;

use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use common::{eventually, random_bytes, temp_dir};
use otterflo_sync::{
    ApiCredentials, ChangeListener, Credentials, CredentialsError, DriveEngine, FeedStatus,
    ItemChanges, ItemKind, ItemVersion, ProgressListener, ROOT_ITEM_ID, StorageToken, SyncError,
    TokenRequest, start_feed,
};

fn version(content: impl ToString) -> ItemVersion {
    ItemVersion {
        content: content.to_string(),
        metadata: "1".into(),
    }
}

fn contents(path: &std::path::Path) -> ItemChanges {
    ItemChanges {
        contents_path: Some(path.to_string_lossy().into_owned()),
        ..ItemChanges::default()
    }
}

fn write(dir: &std::path::Path, name: &str, data: &[u8]) -> std::path::PathBuf {
    let path = dir.join(name);
    std::fs::write(&path, data).unwrap();
    path
}

#[derive(Default)]
struct Progress {
    last: AtomicU64,
    total: AtomicU64,
    stop: bool,
}

impl ProgressListener for Progress {
    fn progress(&self, completed: u64, total: u64) -> bool {
        self.last.store(completed, Ordering::SeqCst);
        self.total.store(total, Ordering::SeqCst);
        !self.stop
    }
}

#[tokio::test]
async fn downloads_go_through_manifests_and_the_chunk_cache() {
    let account = account_or_skip!("downloads");
    let storage = account.storage().await;
    let small = b"# Launch plan\n".to_vec();
    let big = random_bytes(1, 3 * 1024 * 1024 + 17);
    let plan = storage.upload(&account.marketing, "plan.md", &small).await;
    let data = storage.upload(&account.marketing, "data.bin", &big).await;
    let plan_id = plan["id"].as_str().unwrap();
    let data_id = data["id"].as_str().unwrap();

    let dir = temp_dir("downloads");
    let engine = account.engine(&dir, "Test Mac");

    // The root holds the team folders, which can't be renamed or deleted from a drive.
    let roots = engine.enumerate_items(ROOT_ITEM_ID, None).await.unwrap();
    let names: Vec<&str> = roots.items.iter().map(|i| i.name.as_str()).collect();
    assert!(
        names.contains(&"Marketing") && names.contains(&"Finance"),
        "{names:?}"
    );
    let marketing = roots.items.iter().find(|i| i.name == "Marketing").unwrap();
    assert!(marketing.is_team_folder);
    assert_eq!(marketing.parent_id, ROOT_ITEM_ID);
    assert!(!marketing.capabilities.rename && !marketing.capabilities.delete);
    assert!(marketing.capabilities.add_children);

    let page = engine
        .enumerate_items(&account.marketing, None)
        .await
        .unwrap();
    let names: Vec<&str> = page.items.iter().map(|i| i.name.as_str()).collect();
    assert_eq!(names, ["data.bin", "plan.md"]);
    assert_eq!(page.next_page, None);
    let item = engine.item(plan_id).await.unwrap();
    assert_eq!(item.path, "/Marketing/plan.md");
    assert_eq!(item.server_version, Some(1));
    assert_eq!(item.version.content, "1");
    assert_eq!(item.updated_by.as_deref(), Some("Priya Shah"));

    // Inline content.
    let fetched = engine.fetch_contents(plan_id, None, None).await.unwrap();
    assert_eq!(std::fs::read(&fetched.path).unwrap(), small);
    assert_eq!(fetched.item.size, small.len() as u64);

    // Chunked content, with progress.
    let progress = Arc::new(Progress::default());
    let fetched = engine
        .fetch_contents(data_id, None, Some(progress.as_ref()))
        .await
        .unwrap();
    assert_eq!(std::fs::read(&fetched.path).unwrap(), big);
    assert_eq!(progress.last.load(Ordering::SeqCst), big.len() as u64);
    assert_eq!(progress.total.load(Ordering::SeqCst), big.len() as u64);
    let cached = engine.status().unwrap().cache_bytes;
    assert_eq!(cached, big.len() as u64, "every chunk is cached once");

    // A new version that only grows: the chunks it shares come from the cache.
    let mut grown = big.clone();
    grown.extend(random_bytes(2, 512 * 1024));
    assert_eq!(storage.save(data_id, 1, &grown).await, 200);
    let fetched = engine.fetch_contents(data_id, None, None).await.unwrap();
    assert_eq!(std::fs::read(&fetched.path).unwrap(), grown);
    assert_eq!(fetched.item.server_version, Some(2));
    let added = engine.status().unwrap().cache_bytes - cached;
    assert!(
        added < grown.len() as u64 / 2,
        "only the changed tail downloads ({added} bytes)"
    );

    // An older version on request.
    let old = engine.fetch_contents(data_id, Some(1), None).await.unwrap();
    assert_eq!(std::fs::read(&old.path).unwrap(), big);
    assert_eq!(old.item.server_version, Some(1));

    // A cancelled download stops.
    let cancel = Progress {
        stop: true,
        ..Progress::default()
    };
    assert_eq!(
        engine
            .fetch_contents(data_id, None, Some(&cancel))
            .await
            .unwrap_err(),
        SyncError::Cancelled
    );
    assert!(matches!(
        engine
            .fetch_contents("00000000-0000-4000-8000-000000000000", None, None)
            .await,
        Err(SyncError::NotFound { .. })
    ));
}

#[tokio::test]
async fn uploads_new_and_changed_files() {
    let account = account_or_skip!("uploads");
    let storage = account.storage().await;
    let dir = temp_dir("uploads");
    let engine = account.engine(&dir.join("state"), "Test Mac");

    // A small file goes inline.
    let small = write(&dir, "notes.md", b"First notes\n");
    let created = engine
        .create_item(
            &account.marketing,
            "notes.md",
            ItemKind::File,
            Some(&small),
            None,
            None,
        )
        .await
        .unwrap();
    assert!(created.conflict.is_none());
    assert_eq!(created.item.path, "/Marketing/notes.md");
    assert_eq!(created.item.server_version, Some(1));
    assert_eq!(created.item.media_type.as_deref(), Some("text/markdown"));
    assert_eq!(storage.read(&created.item.id).await, b"First notes\n");

    // A big file goes in chunks: missing check, upload, commit.
    let big = random_bytes(3, 5 * 1024 * 1024 + 99);
    let big_path = write(&dir, "video.bin", &big);
    let progress = Progress::default();
    let video = engine
        .create_item(
            &account.marketing,
            "video.bin",
            ItemKind::File,
            Some(&big_path),
            None,
            Some(&progress),
        )
        .await
        .unwrap()
        .item;
    assert_eq!(progress.last.load(Ordering::SeqCst), big.len() as u64);
    assert_eq!(storage.read(&video.id).await, big);
    assert_eq!(video.size, big.len() as u64);

    // A changed file commits against its base version.
    let mut changed = big.clone();
    changed[2 * 1024 * 1024] ^= 0xff;
    let changed_path = write(&dir, "video-2.bin", &changed);
    let outcome = engine
        .modify_item(&video.id, &version(1), &contents(&changed_path), None, None)
        .await
        .unwrap();
    assert!(outcome.conflict.is_none() && !outcome.should_fetch_content);
    assert_eq!(outcome.item.server_version, Some(2));
    assert_eq!(storage.read(&video.id).await, changed);

    // The same content again adds no version.
    let again = engine
        .modify_item(&video.id, &version(2), &contents(&changed_path), None, None)
        .await
        .unwrap();
    assert_eq!(again.item.server_version, Some(2));
    assert_eq!(storage.versions(&video.id).await.len(), 2);

    // Small edits of the small file.
    let edited = write(&dir, "notes-2.md", b"Second notes\n");
    let outcome = engine
        .modify_item(
            &created.item.id,
            &version(1),
            &contents(&edited),
            None,
            None,
        )
        .await
        .unwrap();
    assert_eq!(outcome.item.server_version, Some(2));
    assert_eq!(storage.read(&created.item.id).await, b"Second notes\n");

    // Folders, files in them, and an empty file.
    let folder = engine
        .create_item(
            &account.marketing,
            "Plans",
            ItemKind::Folder,
            None,
            None,
            None,
        )
        .await
        .unwrap()
        .item;
    assert_eq!(folder.kind, ItemKind::Folder);
    assert!(folder.capabilities.add_children);
    let empty = engine
        .create_item(&folder.id, "empty.txt", ItemKind::File, None, None, None)
        .await
        .unwrap()
        .item;
    assert_eq!(empty.path, "/Marketing/Plans/empty.txt");
    assert_eq!(empty.size, 0);
    // Creating a folder that is already there uses it.
    let same = engine
        .create_item(
            &account.marketing,
            "plans",
            ItemKind::Folder,
            None,
            None,
            None,
        )
        .await
        .unwrap()
        .item;
    assert_eq!(same.id, folder.id);

    // A cancelled upload stops.
    let cancel = Progress {
        stop: true,
        ..Progress::default()
    };
    let result = engine
        .create_item(
            &folder.id,
            "big.bin",
            ItemKind::File,
            Some(&big_path),
            None,
            Some(&cancel),
        )
        .await;
    assert_eq!(result.unwrap_err(), SyncError::Cancelled);
    assert!(storage.resolve("/Marketing/Plans/big.bin").await.is_none());
}

#[tokio::test]
async fn renames_moves_and_deletes_go_through_the_node_endpoints() {
    let account = account_or_skip!("renames");
    let storage = account.storage().await;
    let dir = temp_dir("renames");
    let engine = account.engine(&dir.join("state"), "Test Mac");
    let anchor = engine.current_anchor().await.unwrap();

    let folder = engine
        .create_item(
            &account.marketing,
            "Plans",
            ItemKind::Folder,
            None,
            None,
            None,
        )
        .await
        .unwrap()
        .item;
    let file_path = write(&dir, "a.md", b"draft");
    let file = engine
        .create_item(
            &account.marketing,
            "a.md",
            ItemKind::File,
            Some(&file_path),
            None,
            None,
        )
        .await
        .unwrap()
        .item;

    // Rename.
    let renamed = engine
        .modify_item(
            &file.id,
            &file.version,
            &ItemChanges {
                name: Some("b.md".into()),
                ..ItemChanges::default()
            },
            None,
            None,
        )
        .await
        .unwrap()
        .item;
    assert_eq!(renamed.path, "/Marketing/b.md");
    assert_ne!(renamed.version.metadata, file.version.metadata);
    assert_eq!(renamed.version.content, file.version.content);
    assert!(storage.resolve("/Marketing/a.md").await.is_none());

    // Move within the team folder.
    let moved = engine
        .modify_item(
            &file.id,
            &renamed.version,
            &ItemChanges {
                parent_id: Some(folder.id.clone()),
                ..ItemChanges::default()
            },
            None,
            None,
        )
        .await
        .unwrap()
        .item;
    assert_eq!(moved.path, "/Marketing/Plans/b.md");
    assert_eq!(moved.parent_id, folder.id);

    // Move into another team folder: the engine gets a move ticket.
    let across = engine
        .modify_item(
            &file.id,
            &moved.version,
            &ItemChanges {
                parent_id: Some(account.finance.clone()),
                name: Some("budget.md".into()),
                ..ItemChanges::default()
            },
            None,
            None,
        )
        .await
        .unwrap()
        .item;
    assert_eq!(across.path, "/Finance/budget.md");
    assert_eq!(storage.read(&file.id).await, b"draft");

    // Team folders and the root stay put.
    let marketing = engine.item(&account.marketing).await.unwrap();
    let refused = engine
        .modify_item(
            &account.marketing,
            &marketing.version,
            &ItemChanges {
                name: Some("Sales".into()),
                ..ItemChanges::default()
            },
            None,
            None,
        )
        .await;
    assert!(
        matches!(refused, Err(SyncError::NotPermitted { .. })),
        "{refused:?}"
    );
    assert!(matches!(
        engine
            .delete_item(&account.marketing, &marketing.version)
            .await,
        Err(SyncError::NotPermitted { .. })
    ));
    assert!(matches!(
        engine
            .create_item(ROOT_ITEM_ID, "Sales", ItemKind::Folder, None, None, None)
            .await,
        Err(SyncError::NotPermitted { .. })
    ));
    // A name taken in the folder.
    engine
        .create_item(
            &account.finance,
            "taken.md",
            ItemKind::File,
            None,
            None,
            None,
        )
        .await
        .unwrap();
    let clash = engine
        .modify_item(
            &file.id,
            &across.version,
            &ItemChanges {
                name: Some("Taken.md".into()),
                ..ItemChanges::default()
            },
            None,
            None,
        )
        .await;
    assert!(
        matches!(clash, Err(SyncError::NameTaken { .. })),
        "{clash:?}"
    );

    // A delete based on an old version is refused: someone changed the file since.
    assert_eq!(storage.save(&file.id, 1, b"changed in Otterflo").await, 200);
    assert!(matches!(
        engine.delete_item(&file.id, &across.version).await,
        Err(SyncError::DeletionRejected { .. })
    ));
    assert!(storage.resolve("/Finance/budget.md").await.is_some());
    // Based on the latest, it goes.
    engine.delete_item(&file.id, &version(2)).await.unwrap();
    assert!(storage.resolve("/Finance/budget.md").await.is_none());
    // Already gone counts as deleted.
    engine.delete_item(&file.id, &version(2)).await.unwrap();

    // A folder and what is in it.
    engine
        .create_item(&folder.id, "inside.md", ItemKind::File, None, None, None)
        .await
        .unwrap();
    engine
        .delete_item(&folder.id, &folder.version)
        .await
        .unwrap();
    assert!(storage.resolve("/Marketing/Plans").await.is_none());

    // The change list since before all this has the deletes.
    let changes = engine.enumerate_changes(&anchor).await.unwrap();
    assert!(changes.deleted.contains(&file.id));
    assert!(changes.deleted.contains(&folder.id));
    assert!(
        changes
            .updated
            .iter()
            .any(|i| i.path == "/Finance/taken.md")
    );
    assert!(!changes.updated.iter().any(|i| i.id == file.id));
}

#[tokio::test]
async fn two_writers_keep_both() {
    let account = account_or_skip!("conflicts");
    let storage = account.storage().await;
    let dir = temp_dir("conflicts");
    let a = account.engine(&dir.join("a"), "Device A");
    let b = account.engine(&dir.join("b"), "Device B");

    let first = write(&dir, "v1.md", b"v1 from A");
    let shared = a
        .create_item(
            &account.marketing,
            "shared.md",
            ItemKind::File,
            Some(&first),
            None,
            None,
        )
        .await
        .unwrap()
        .item;
    // B has version 1 too.
    let b_item = b.item(&shared.id).await.unwrap();
    assert_eq!(b_item.server_version, Some(1));
    b.fetch_contents(&shared.id, None, None).await.unwrap();

    // A saves first.
    let a_edit = write(&dir, "a.md", b"A's edit");
    let a_saved = a
        .modify_item(&shared.id, &version(1), &contents(&a_edit), None, None)
        .await
        .unwrap();
    assert_eq!(a_saved.item.server_version, Some(2));

    // B saves on version 1: Otterflo's version stays the item, B's goes next to it.
    let b_edit = write(&dir, "b.md", b"B's edit, longer");
    let outcome = b
        .modify_item(&shared.id, &b_item.version, &contents(&b_edit), None, None)
        .await
        .unwrap();
    assert!(outcome.should_fetch_content);
    assert_eq!(outcome.item.id, shared.id);
    assert_eq!(outcome.item.server_version, Some(2));
    let conflict = outcome.conflict.expect("a conflict");
    assert_eq!(conflict.item_id, shared.id);
    assert_eq!(conflict.item_path, "/Marketing/shared.md");
    assert_eq!(conflict.copy_path, "/Marketing/shared (Device B).md");
    assert_eq!(conflict.server_version, 2);
    assert_eq!(storage.read(&shared.id).await, b"A's edit");
    assert_eq!(storage.read(&conflict.copy_id).await, b"B's edit, longer");
    assert_eq!(b.conflicts().unwrap(), vec![conflict.clone()]);
    let fetched = b.fetch_contents(&shared.id, None, None).await.unwrap();
    assert_eq!(std::fs::read(fetched.path).unwrap(), b"A's edit");

    // Again from version 1: the copy's name is taken, so the next one is numbered.
    let b_again = write(&dir, "b2.md", b"B again");
    let outcome = b
        .modify_item(&shared.id, &version(1), &contents(&b_again), None, None)
        .await
        .unwrap();
    assert_eq!(
        outcome.conflict.unwrap().copy_path,
        "/Marketing/shared (Device B 2).md"
    );
    b.dismiss_conflict(conflict.id).unwrap();
    assert_eq!(b.conflicts().unwrap().len(), 1);

    // Both create the same name: the same content is one file, different content keeps both.
    let x = write(&dir, "x.md", b"same");
    let y = write(&dir, "y.md", b"different");
    let made = a
        .create_item(
            &account.marketing,
            "new.md",
            ItemKind::File,
            Some(&x),
            None,
            None,
        )
        .await
        .unwrap()
        .item;
    let adopted = b
        .create_item(
            &account.marketing,
            "new.md",
            ItemKind::File,
            Some(&x),
            None,
            None,
        )
        .await
        .unwrap();
    assert!(adopted.conflict.is_none());
    assert_eq!(adopted.item.id, made.id);
    let kept = b
        .create_item(
            &account.marketing,
            "NEW.md",
            ItemKind::File,
            Some(&y),
            None,
            None,
        )
        .await
        .unwrap();
    let conflict = kept.conflict.expect("a conflict on create");
    assert_eq!(kept.item.name, "NEW (Device B).md");
    assert_eq!(conflict.item_id, made.id);
    assert_eq!(storage.read(&kept.item.id).await, b"different");
}

#[tokio::test]
async fn the_never_synced_list_stays_local() {
    let account = account_or_skip!("never-synced");
    let storage = account.storage().await;
    let dir = temp_dir("never-synced");
    let engine = account.engine(&dir.join("state"), "Test Mac");
    let junk = write(&dir, "junk", b"x");

    for name in [
        ".DS_Store",
        "._notes.md",
        "notes.md.swp",
        "notes.md~",
        ".#notes.md",
        "Icon\r",
    ] {
        let result = engine
            .create_item(
                &account.marketing,
                name,
                ItemKind::File,
                Some(&junk),
                None,
                None,
            )
            .await;
        assert_eq!(
            result.unwrap_err(),
            SyncError::NeverSynced { name: name.into() },
            "{name:?}"
        );
    }
    assert!(matches!(
        engine
            .create_item(
                &account.marketing,
                ".Trashes",
                ItemKind::Folder,
                None,
                None,
                None
            )
            .await,
        Err(SyncError::NeverSynced { .. })
    ));
    let claude = engine
        .create_item(
            &account.marketing,
            ".claude",
            ItemKind::Folder,
            None,
            None,
            None,
        )
        .await
        .unwrap()
        .item;
    assert!(matches!(
        engine
            .create_item(
                &claude.id,
                "settings.local.json",
                ItemKind::File,
                Some(&junk),
                None,
                None
            )
            .await,
        Err(SyncError::NeverSynced { .. })
    ));
    engine
        .create_item(
            &claude.id,
            "settings.json",
            ItemKind::File,
            Some(&junk),
            None,
            None,
        )
        .await
        .unwrap();
    let notes = engine
        .create_item(
            &account.marketing,
            "notes.md",
            ItemKind::File,
            Some(&junk),
            None,
            None,
        )
        .await
        .unwrap()
        .item;
    let renamed = engine
        .modify_item(
            &notes.id,
            &notes.version,
            &ItemChanges {
                name: Some(".DS_Store".into()),
                ..ItemChanges::default()
            },
            None,
            None,
        )
        .await;
    assert!(matches!(renamed, Err(SyncError::NeverSynced { .. })));
    assert!(storage.resolve("/Marketing/.DS_Store").await.is_none());
    assert!(
        storage
            .resolve("/Marketing/.claude/settings.local.json")
            .await
            .is_none()
    );
    assert!(
        storage
            .resolve("/Marketing/.claude/settings.json")
            .await
            .is_some()
    );
    // What File Provider asks before creating an item.
    assert!(engine.never_syncs(&claude.id, "settings.local.json"));
    assert!(!engine.never_syncs(&claude.id, "settings.json"));
    assert!(!engine.never_syncs(&account.marketing, "settings.local.json"));
    assert!(engine.never_syncs("an unseen folder", "._x"));

    // Such files put in Otterflo some other way never show in the drive.
    let anchor = engine.current_anchor().await.unwrap();
    let stray = storage.upload(&account.marketing, ".DS_Store", b"x").await;
    storage
        .upload(&claude.id, "settings.local.json", b"{}")
        .await;
    let listed = engine
        .enumerate_items(&account.marketing, None)
        .await
        .unwrap();
    let names: Vec<&str> = listed.items.iter().map(|i| i.name.as_str()).collect();
    assert_eq!(names, [".claude", "notes.md"]);
    let inside = engine.enumerate_items(&claude.id, None).await.unwrap();
    assert_eq!(inside.items.len(), 1);
    let changes = engine.enumerate_changes(&anchor).await.unwrap();
    assert!(changes.updated.is_empty(), "{:?}", changes.updated);
    assert!(matches!(
        engine.item(stray["id"].as_str().unwrap()).await,
        Err(SyncError::NotFound { .. })
    ));
    let working_set = engine.enumerate_working_set(None).await.unwrap();
    assert!(
        !working_set
            .items
            .iter()
            .any(|i| i.name == ".DS_Store" || i.name == "settings.local.json")
    );
}

#[tokio::test]
async fn the_cursor_survives_a_restart() {
    let account = account_or_skip!("cursor");
    let storage = account.storage().await;
    let dir = temp_dir("cursor");
    let state = dir.join("state");

    let anchor = {
        let engine = account.engine(&state, "Test Mac");
        let working_set = engine.enumerate_working_set(None).await.unwrap();
        assert!(working_set.items.iter().any(|i| i.path == "/Marketing"));
        engine.current_anchor().await.unwrap()
    };

    // Changes while the engine is closed.
    let away = storage
        .upload(&account.marketing, "while-away.md", b"hello")
        .await;
    let away_id = away["id"].as_str().unwrap();

    let engine = account.engine(&state, "Test Mac");
    assert_eq!(engine.current_anchor().await.unwrap(), anchor);
    let changes = engine.enumerate_changes(&anchor).await.unwrap();
    assert!(
        changes
            .updated
            .iter()
            .any(|i| i.id == away_id && i.path == "/Marketing/while-away.md")
    );
    assert_ne!(changes.anchor, anchor);
    // Nothing new since the new anchor.
    let none = engine.enumerate_changes(&changes.anchor).await.unwrap();
    assert!(none.updated.is_empty() && none.deleted.is_empty());
    drop(engine);

    // The moved cursor was saved too.
    let engine = account.engine(&state, "Test Mac");
    assert_eq!(engine.current_anchor().await.unwrap(), changes.anchor);
    assert_eq!(
        engine.status().unwrap().cursor.as_deref(),
        changes.anchor.strip_prefix("t1:")
    );
    assert!(engine.status().unwrap().items > 0);

    // Anchors the server can't use.
    assert_eq!(
        engine.enumerate_changes("not an anchor").await.unwrap_err(),
        SyncError::AnchorExpired
    );
    assert_eq!(
        engine
            .enumerate_changes("t1:999999999999")
            .await
            .unwrap_err(),
        SyncError::AnchorExpired
    );
}

#[derive(Default)]
struct Listener {
    signals: AtomicUsize,
    statuses: Mutex<Vec<FeedStatus>>,
}

impl ChangeListener for Listener {
    fn changes_available(&self) {
        self.signals.fetch_add(1, Ordering::SeqCst);
    }

    fn feed_status(&self, status: FeedStatus) {
        self.statuses.lock().unwrap().push(status);
    }
}

#[tokio::test]
async fn the_feed_signals_changes() {
    let account = account_or_skip!("feed");
    let storage = account.storage().await;
    let dir = temp_dir("feed");
    let engine = account.engine(&dir.join("state"), "Test Mac");
    engine.current_anchor().await.unwrap();

    let listener = Arc::new(Listener::default());
    let feed = start_feed(engine.clone(), listener.clone());
    let live = eventually(10, || async {
        listener
            .statuses
            .lock()
            .unwrap()
            .contains(&FeedStatus::Live)
    })
    .await;
    assert!(
        live,
        "the feed connects: {:?}",
        listener.statuses.lock().unwrap()
    );

    // Let the signal on connecting pass, then change something.
    tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    let before = listener.signals.load(Ordering::SeqCst);
    storage.upload(&account.marketing, "live.md", b"hi").await;
    let signaled = eventually(10, || async {
        listener.signals.load(Ordering::SeqCst) > before
    })
    .await;
    assert!(signaled, "a change is signaled");

    feed.stopped().await;
    assert_eq!(
        listener.statuses.lock().unwrap().last(),
        Some(&FeedStatus::Stopped)
    );
}

/// Credentials that remember what they were asked for.
struct Recording {
    inner: ApiCredentials,
    requests: Mutex<Vec<TokenRequest>>,
}

#[async_trait::async_trait]
impl Credentials for Recording {
    async fn storage_token(&self, request: TokenRequest) -> Result<StorageToken, CredentialsError> {
        self.requests.lock().unwrap().push(request.clone());
        self.inner.storage_token(request).await
    }

    async fn move_ticket(
        &self,
        node_id: String,
        parent_id: String,
    ) -> Result<String, CredentialsError> {
        self.inner.move_ticket(node_id, parent_id).await
    }
}

#[tokio::test]
async fn claude_codes_edits_ask_for_a_labeled_token() {
    let account = account_or_skip!("labels");
    let storage = account.storage().await;
    let dir = temp_dir("labels");
    let recording = Arc::new(Recording {
        inner: ApiCredentials::new(&account.api, &account.workspace_id, &account.api_key),
        requests: Mutex::new(Vec::new()),
    });
    let engine = account.engine_with(&dir.join("state"), "Priya's Mac", recording.clone());
    let first = write(&dir, "plan.md", b"by hand");
    let plan = engine
        .create_item(
            &account.marketing,
            "plan.md",
            ItemKind::File,
            Some(&first),
            None,
            None,
        )
        .await
        .unwrap()
        .item;
    {
        let requests = recording.requests.lock().unwrap();
        assert!(!requests.is_empty());
        assert!(
            requests
                .iter()
                .all(|r| r.agent.is_none() && r.device.as_deref() == Some("Priya's Mac"))
        );
    }

    // The app's hook marks the file; the next commit asks for Claude Code's label.
    otterflo_sync::record_agent_edit(&dir.join("state"), "/Marketing/plan.md", "claude-code")
        .unwrap();
    let second = write(&dir, "plan-2.md", b"by Claude Code");
    engine
        .modify_item(&plan.id, &plan.version, &contents(&second), None, None)
        .await
        .unwrap();
    let labeled = TokenRequest {
        agent: Some("claude-code".into()),
        device: Some("Priya's Mac".into()),
    };
    assert!(recording.requests.lock().unwrap().contains(&labeled));
    // The mark is used up: the next change is the person's.
    let count = recording.requests.lock().unwrap().len();
    let third = write(&dir, "plan-3.md", b"by hand again");
    engine
        .modify_item(&plan.id, &version(2), &contents(&third), None, None)
        .await
        .unwrap();
    assert_eq!(
        recording.requests.lock().unwrap().len(),
        count,
        "the person's token is reused"
    );

    // End to end with a desktop session, the only kind the API labels tokens for: the
    // versions say who made each change, and on which Mac.
    let Some(desktop) = account.desktop_token("Priya's Mac").await else {
        eprintln!("note: labels not checked end to end: the API has no desktop sign-in yet");
        return;
    };
    let mac = account.engine_with(
        &dir.join("desktop"),
        "Priya's Mac",
        Arc::new(ApiCredentials::new(
            &account.api,
            &account.workspace_id,
            &desktop,
        )),
    );
    let typed = write(&dir, "desk-1.md", b"typed on the Mac");
    let desk = mac
        .create_item(
            &account.marketing,
            "desk.md",
            ItemKind::File,
            Some(&typed),
            None,
            None,
        )
        .await
        .unwrap()
        .item;
    mac.note_agent_edit("/Marketing/desk.md", "claude-code")
        .unwrap();
    let by_agent = write(&dir, "desk-2.md", b"written by Claude Code");
    mac.modify_item(&desk.id, &desk.version, &contents(&by_agent), None, None)
        .await
        .unwrap();
    let versions = storage.versions(&desk.id).await;
    assert_eq!(versions[0]["createdBy"]["agent"]["id"], "claude-code");
    assert_eq!(versions[0]["createdBy"]["device"], "Priya's Mac");
    assert!(versions[1]["createdBy"]["agent"].is_null());
    assert_eq!(versions[1]["createdBy"]["device"], "Priya's Mac");
    let item = mac.item(&desk.id).await.unwrap();
    assert_eq!(item.updated_by_agent.as_deref(), Some("Claude Code"));
    assert_eq!(item.updated_on_device.as_deref(), Some("Priya's Mac"));
}

#[test]
fn the_uniffi_object_works_from_any_executor() {
    let setup = tokio::runtime::Runtime::new().unwrap();
    let Some(account) = setup.block_on(common::account("uniffi")) else {
        return;
    };
    drop(setup);
    let dir = temp_dir("uniffi");
    // No Tokio runtime here, as in Swift: the object brings its own.
    let engine = DriveEngine::new(
        account.config(&dir.join("state"), "Test Mac"),
        account.credentials(),
    )
    .unwrap();
    assert_eq!(engine.root_item().id, otterflo_sync::ROOT_ITEM_ID);
    let roots =
        futures::executor::block_on(engine.enumerate_items(ROOT_ITEM_ID.into(), None)).unwrap();
    assert!(roots.items.iter().any(|i| i.name == "Marketing"));
    let file = write(&dir, "hello.md", b"hello from Swift");
    let made = futures::executor::block_on(engine.create_item(
        account.marketing.clone(),
        "hello.md".into(),
        ItemKind::File,
        Some(file.to_string_lossy().into_owned()),
        None,
        None,
    ))
    .unwrap();
    let fetched =
        futures::executor::block_on(engine.fetch_contents(made.item.id.clone(), None, None))
            .unwrap();
    assert_eq!(std::fs::read(fetched.path).unwrap(), b"hello from Swift");
    let anchor = futures::executor::block_on(engine.current_anchor()).unwrap();
    assert!(anchor.starts_with("t1:"));
    let listener = Arc::new(Listener::default());
    engine.start_feed(listener.clone());
    engine.stop_feed();
    assert!(engine.status().unwrap().items > 0);
}
