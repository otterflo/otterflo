//! The engine against the dev stack's storage service: downloads, uploads, renames, moves and
//! deletes, conflicts, the "Never synced" list, the cursor across a restart, the change feed,
//! agent labels, and the UniFFI object. See `common` for the setup.

#[macro_use]
mod common;

use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use common::{eventually, random_bytes, temp_dir};
use otterflo_sync::{
    ApiCredentials, ChangeListener, ConflictChoice, Credentials, CredentialsError, DriveEngine,
    FeedStatus, ItemChanges, ItemKind, ItemVersion, ProgressListener, ROOT_ITEM_ID, StorageToken,
    SyncError, TokenRequest, start_feed,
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
    assert_eq!(item.updated_by.as_deref(), Some("Alex Morgan"));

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

    // A canceled download stops.
    let cancel = Progress {
        stop: true,
        ..Progress::default()
    };
    assert_eq!(
        engine
            .fetch_contents(data_id, None, Some(&cancel))
            .await
            .unwrap_err(),
        SyncError::Canceled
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

    // A canceled upload stops.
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
    assert_eq!(result.unwrap_err(), SyncError::Canceled);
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

/// `contracts/desktop.md`, "Marks and locks on the drive": a design's own files and the team's
/// tasks folder carry their mark and lock, and a change that reaches the engine anyway is put
/// back or refused. A design goes as a whole.
#[tokio::test]
async fn otterflos_own_items_are_put_back() {
    use otterflo_sync::{FolderMark, ItemLock};
    let account = account_or_skip!("own-items");
    let storage = account.storage().await;
    let dir = temp_dir("own-items");
    let design = storage
        .create_folder(&account.marketing, "Social posts")
        .await;
    let design_id = design["id"].as_str().unwrap().to_string();
    storage.upload(&design_id, "design.json", b"{}").await;
    storage
        .upload(&design_id, "index.html", b"<html></html>")
        .await;
    if storage.resolve("/Marketing/tasks").await.is_none() {
        storage.create_folder(&account.marketing, "tasks").await;
    }
    let engine = account.engine(&dir.join("state"), "Test Mac");
    engine.enumerate_working_set(None).await.unwrap();
    let id_at = |path: &'static str| {
        let storage = &storage;
        async move {
            storage.resolve(path).await.unwrap()["id"]
                .as_str()
                .unwrap()
                .to_string()
        }
    };

    let folder = engine.item(&design_id).await.unwrap();
    assert_eq!(folder.mark, Some(FolderMark::Design));
    let manifest = engine
        .item(&id_at("/Marketing/Social posts/design.json").await)
        .await
        .unwrap();
    assert_eq!(manifest.lock, Some(ItemLock::OtterflosFile));
    assert!(!manifest.capabilities.write && !manifest.capabilities.delete);
    let tasks = engine.item(&id_at("/Marketing/tasks").await).await.unwrap();
    assert_eq!(tasks.mark, Some(FolderMark::Tasks));
    assert_eq!(tasks.lock, Some(ItemLock::FixedFolder));

    // A rename or new content is put back: the item as it is, its content fetched again.
    let edit = write(&dir, "design.json", b"{\"broken\":");
    let outcome = engine
        .modify_item(
            &manifest.id,
            &manifest.version,
            &ItemChanges {
                name: Some("old.json".into()),
                contents_path: Some(edit.to_string_lossy().into_owned()),
                ..ItemChanges::default()
            },
            None,
            None,
        )
        .await
        .unwrap();
    assert_eq!(outcome.item.name, "design.json");
    assert!(outcome.should_fetch_content);
    assert_eq!(
        storage.read(&manifest.id).await,
        b"{}",
        "nothing reached Otterflo"
    );
    let renamed = engine
        .modify_item(
            &tasks.id,
            &tasks.version,
            &ItemChanges {
                name: Some("todo".into()),
                ..ItemChanges::default()
            },
            None,
            None,
        )
        .await
        .unwrap();
    assert_eq!(renamed.item.name, "tasks");
    assert!(storage.resolve("/Marketing/tasks").await.is_some());

    // Deleting one alone is refused; the design goes as a whole.
    assert!(matches!(
        engine.delete_item(&manifest.id, &manifest.version).await,
        Err(SyncError::DeletionRejected { .. })
    ));
    assert!(matches!(
        engine.delete_item(&tasks.id, &tasks.version).await,
        Err(SyncError::DeletionRejected { .. })
    ));
    engine
        .delete_item(&folder.id, &folder.version)
        .await
        .unwrap();
    assert!(storage.resolve("/Marketing/Social posts").await.is_none());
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
async fn conflicts_end_when_their_copy_goes() {
    let account = account_or_skip!("conflict-endings");
    let storage = account.storage().await;
    let dir = temp_dir("conflict-endings");
    let a = account.engine(&dir.join("a"), "Device A");
    let state_b = dir.join("b");
    let b = account.engine(&state_b, "Device B");
    let original = write(&dir, "v1.md", b"v1");
    let file = a
        .create_item(
            &account.marketing,
            "faq.md",
            ItemKind::File,
            Some(&original),
            None,
            None,
        )
        .await
        .unwrap()
        .item;
    let mut round = 0;
    // A saves over Otterflo's latest; B saves on version 1: a conflict, with B's content as
    // the copy.
    let mut conflict = |b_content: Vec<u8>| {
        round += 1;
        let (a, b, dir, id) = (a.clone(), b.clone(), dir.clone(), file.id.clone());
        async move {
            let latest = a.item(&id).await.unwrap();
            let a_edit = write(
                &dir,
                &format!("a{round}.md"),
                format!("A, round {round}").as_bytes(),
            );
            a.modify_item(&id, &latest.version, &contents(&a_edit), None, None)
                .await
                .unwrap();
            let b_edit = write(&dir, &format!("b{round}.bin"), &b_content);
            b.modify_item(&id, &version(1), &contents(&b_edit), None, None)
                .await
                .unwrap()
                .conflict
                .expect("a conflict")
        }
    };

    // The web app's "Use Otterflo's": it deletes the copy. Once the engine sees that, the
    // conflict is over, for the extension and for the app reading the state.
    let first = conflict(b"B, round 1".to_vec()).await;
    let anchor = b.current_anchor().await.unwrap();
    assert_eq!(b.conflicts().unwrap(), vec![first.clone()]);
    storage.delete(&first.copy_id).await;
    b.enumerate_changes(&anchor).await.unwrap();
    assert!(b.conflicts().unwrap().is_empty());
    assert!(otterflo_sync::read_conflicts(&state_b).unwrap().is_empty());

    // Deleting the copy in Finder ends it too.
    let second = conflict(b"B, round 2".to_vec()).await;
    let copy = b.item(&second.copy_id).await.unwrap();
    b.delete_item(&second.copy_id, &copy.version).await.unwrap();
    assert!(b.conflicts().unwrap().is_empty());

    // The engine's "Use this Mac's": the copy's content becomes the next version, chunks and
    // all, without downloading it; then the copy goes.
    let big = random_bytes(11, 3 * 1024 * 1024 + 3);
    let third = conflict(big.clone()).await;
    let before = storage.versions(&file.id).await.len();
    b.resolve_conflict(third.id, ConflictChoice::UseThisMac)
        .await
        .unwrap();
    assert_eq!(storage.read(&file.id).await, big);
    assert_eq!(storage.versions(&file.id).await.len(), before + 1);
    assert!(storage.resolve(&third.copy_path).await.is_none());
    assert!(b.conflicts().unwrap().is_empty());

    // "Use Otterflo's": the copy goes, the file stays as it is.
    let fourth = conflict(b"B, round 4".to_vec()).await;
    b.resolve_conflict(fourth.id, ConflictChoice::UseOtterflo)
        .await
        .unwrap();
    assert_eq!(storage.read(&file.id).await, b"A, round 4");
    assert!(storage.resolve(&fourth.copy_path).await.is_none());
    assert!(b.conflicts().unwrap().is_empty());

    // "Keep both": both stay, and the conflict isn't listed any more.
    let fifth = conflict(b"B, round 5".to_vec()).await;
    b.resolve_conflict(fifth.id, ConflictChoice::KeepBoth)
        .await
        .unwrap();
    assert_eq!(storage.read(&fifth.copy_id).await, b"B, round 5");
    assert!(b.conflicts().unwrap().is_empty());
    assert!(matches!(
        b.resolve_conflict(fifth.id, ConflictChoice::UseThisMac)
            .await,
        Err(SyncError::NotFound { .. })
    ));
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

    // A new file whose name says it holds keys stays here. One in Otterflo already goes on
    // syncing under such a name, so a rename never takes it away from the others.
    let keys = engine
        .create_item(
            &account.marketing,
            ".env.local",
            ItemKind::File,
            Some(&junk),
            None,
            None,
        )
        .await;
    assert!(matches!(keys, Err(SyncError::NeverSynced { .. })));
    assert!(storage.resolve("/Marketing/.env.local").await.is_none());
    assert!(!engine.never_syncs(&account.marketing, ".env.local"));
    let named = engine
        .modify_item(
            &notes.id,
            &notes.version,
            &ItemChanges {
                name: Some(".env.local".into()),
                ..ItemChanges::default()
            },
            None,
            None,
        )
        .await
        .unwrap()
        .item;
    assert!(storage.resolve("/Marketing/.env.local").await.is_some());
    engine
        .modify_item(
            &named.id,
            &named.version,
            &ItemChanges {
                name: Some("notes.md".into()),
                ..ItemChanges::default()
            },
            None,
            None,
        )
        .await
        .unwrap();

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

#[tokio::test]
async fn a_folder_brought_back_comes_with_everything_in_it() {
    let account = account_or_skip!("brought-back");
    let storage = account.storage().await;
    let dir = temp_dir("brought-back");
    let id = |node: &serde_json::Value| node["id"].as_str().unwrap().to_string();
    let launch = id(&storage.create_folder(&account.marketing, "Launch").await);
    let assets = id(&storage.create_folder(&launch, "Assets").await);
    let logo = id(&storage.upload(&assets, "logo.svg", b"<svg/>").await);
    let plan = id(&storage.upload(&launch, "plan.md", b"First").await);
    assert_eq!(storage.save(&plan, 1, b"Second").await, 200);
    let old = id(&storage.upload(&launch, "old.md", b"Old").await);

    // Two drives have it. Only one is on while a file in it goes, then the folder.
    let on = account.engine(&dir.join("on"), "Test Mac");
    let off = account.engine(&dir.join("off"), "Another Mac");
    on.enumerate_working_set(None).await.unwrap();
    off.enumerate_working_set(None).await.unwrap();
    let anchor = off.current_anchor().await.unwrap();
    storage.delete(&old).await;
    storage.delete(&launch).await;
    let gone = on.enumerate_changes(&anchor).await.unwrap();
    for id in [&launch, &assets, &logo, &plan, &old] {
        assert!(gone.deleted.contains(id));
    }
    storage.undelete(&launch).await;

    // The change feed has one line for all of it: the listing since is what names each file.
    let all = |changes: &otterflo_sync::ChangeSet| {
        let mut paths: Vec<String> = changes.updated.iter().map(|i| i.path.clone()).collect();
        paths.sort();
        paths
    };
    let expected = [
        "/Marketing/Launch",
        "/Marketing/Launch/Assets",
        "/Marketing/Launch/Assets/logo.svg",
        "/Marketing/Launch/plan.md",
    ];
    let back = on.enumerate_changes(&gone.anchor).await.unwrap();
    assert_eq!(all(&back), expected);
    assert!(back.deleted.is_empty(), "{:?}", back.deleted);
    // The drive that was off all the time hears only what is true now.
    let caught_up = off.enumerate_changes(&anchor).await.unwrap();
    assert_eq!(all(&caught_up), expected);
    assert_eq!(caught_up.deleted, [old]);

    // Both have the newest version again, and older ones on request.
    for engine in [&on, &off] {
        let item = engine.item(&plan).await.unwrap();
        assert_eq!(item.server_version, Some(2));
        let newest = engine.fetch_contents(&plan, None, None).await.unwrap();
        assert_eq!(std::fs::read(&newest.path).unwrap(), b"Second");
        let first = engine.fetch_contents(&plan, Some(1), None).await.unwrap();
        assert_eq!(std::fs::read(&first.path).unwrap(), b"First");
        let anchor = engine.current_anchor().await.unwrap();
        let none = engine.enumerate_changes(&anchor).await.unwrap();
        assert!(none.updated.is_empty() && none.deleted.is_empty());
    }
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
    let dir = temp_dir("labels");
    let recording = Arc::new(Recording {
        inner: ApiCredentials::new(&account.api, &account.workspace_id, &account.api_key),
        requests: Mutex::new(Vec::new()),
    });
    let engine = account.engine_with(&dir.join("state"), "Alex's Mac", recording.clone());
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
                .all(|r| r.agent.is_none() && r.device.as_deref() == Some("Alex's Mac"))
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
        device: Some("Alex's Mac".into()),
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
}

/// The version history's authors, newest first: (agent id, device).
async fn authors(storage: &common::Storage, node: &str) -> Vec<(Option<String>, Option<String>)> {
    storage
        .versions(node)
        .await
        .iter()
        .map(|version| {
            let by = &version["createdBy"];
            (
                by["agent"]["id"].as_str().map(str::to_string),
                by["device"].as_str().map(str::to_string),
            )
        })
        .collect()
}

#[tokio::test]
async fn claude_codes_edits_are_labeled_in_a_real_drive() {
    let account = account_or_skip!("labels-in-a-drive");
    let Some(desktop) = account.desktop_token("Alex's Mac").await else {
        eprintln!("note: labels not checked end to end: the API has no desktop sign-in yet");
        return;
    };
    let storage = account.storage().await;
    // The App Group container as the app and the extension lay it out: the drive's engine
    // state in `Drives/<domain id>/engine`, the app's labels at the top.
    let container = temp_dir("labels-in-a-drive");
    let domain = format!("u-test.{}", account.workspace_id);
    let state_dir = container.join("Drives").join(&domain).join("engine");
    // What the File Provider extension does: the UniFFI object, with a desktop session's
    // tokens, and `agent: nil` on every call.
    let drive = DriveEngine::new(
        account.config(&state_dir, "Alex's Mac"),
        Arc::new(ApiCredentials::new(
            &account.api,
            &account.workspace_id,
            &desktop,
        )),
    )
    .unwrap();
    let dir = temp_dir("labels-in-a-drive-files");
    let save = |name: &str, text: &str| write(&dir, name, text.as_bytes());
    let made = drive
        .create_item(
            account.marketing.clone(),
            "desk.md".into(),
            ItemKind::File,
            Some(
                save("1.md", "typed on the Mac")
                    .to_string_lossy()
                    .into_owned(),
            ),
            None,
            None,
        )
        .await
        .unwrap()
        .item;
    let mut current = made.version.clone();
    let modify = |text: &'static str, name: &'static str, base: ItemVersion| {
        let drive = &drive;
        let id = made.id.clone();
        let path = save(name, text);
        async move {
            drive
                .modify_item(id, base, contents(&path), None, None)
                .await
                .unwrap()
                .item
                .version
        }
    };

    // 1. The app records the edit in the drive's own file (`recordAgentEdit` with the drive's
    //    engine folder): the next commit is Claude Code's, on this Mac.
    otterflo_sync::record_agent_edit(&state_dir, "/Marketing/desk.md", "claude-code").unwrap();
    current = modify("by Claude Code", "2.md", current).await;
    // The label is used up and cleared from the file: the next change is the person's.
    let left = std::fs::read_to_string(state_dir.join(otterflo_sync::LABELS_FILE)).unwrap();
    assert!(!left.contains("desk.md"), "{left}");
    current = modify("by hand", "3.md", current).await;

    // 2. The app's file at the top of the container, every drive's labels in one: this
    //    drive's entry labels the next commit, once, even while the file still lists it.
    tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    std::fs::write(
        container.join(otterflo_sync::LABELS_FILE),
        serde_json::json!([
            { "domainId": "u-test.another-drive", "path": "/Marketing/desk.md", "agent": "claude-code", "at": now },
            { "domainId": domain, "path": "/Marketing/desk.md", "agent": "claude-code", "at": now },
        ])
        .to_string(),
    )
    .unwrap();
    current = modify("by Claude Code again", "4.md", current).await;
    modify("by hand again", "5.md", current).await;

    let mac = Some("Alex's Mac".to_string());
    let claude = Some("claude-code".to_string());
    assert_eq!(
        authors(&storage, &made.id).await,
        [
            (None, mac.clone()),
            (claude.clone(), mac.clone()),
            (None, mac.clone()),
            (claude.clone(), mac.clone()),
            (None, mac.clone()),
        ]
    );
    let item = drive.item(made.id.clone()).await.unwrap();
    assert_eq!(item.updated_by_agent, None);
    assert_eq!(item.updated_on_device, mac);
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
