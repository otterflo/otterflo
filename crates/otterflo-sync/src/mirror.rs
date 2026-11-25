//! A two-way mirror of a drive into a plain folder, without File Provider: the test harness
//! for the engine and the seed of the `otterflo` CLI.
//!
//! The folder holds the team folders, as a drive does: `<folder>/Marketing/plan.md` is
//! `/Marketing/plan.md` in Otterflo. The engine's state (and the chunk cache) go in
//! `<folder>/.otterflo-sync`, which never syncs.
//!
//! Each pass ([`Mirror::sync_once`]) brings the engine's tree up to date, then compares three
//! things per item: Otterflo's version, the version this folder last synced (the state's
//! `versions` table, with each file's size and modification time) and what is on disk now.
//!
//! - Changed only in Otterflo: downloaded (or moved, renamed, deleted here).
//! - Changed only here: uploaded (or deleted in Otterflo). A rename here is a delete and a
//!   create, so the file starts a new history.
//! - Changed on both sides: "Keep both", as in the drive: Otterflo's version stays at the path
//!   and this folder's goes next to it as `<name> (<device>).<ext>`, in both places.
//! - New on both sides at one path: the same content is one file, different content is kept
//!   both ways.
//!
//! Files on the "Never synced" list stay where they are. Team folders are made in Otterflo,
//! so a new folder at the top of the mirror stays local, with a note in the report.
//! [`Mirror::run`] keeps the mirror going: a pass when files change here (`notify`), when the
//! change feed says something changed in Otterflo, and every 30 seconds.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, UNIX_EPOCH};

use notify::{RecursiveMode, Watcher};
use tokio::sync::{mpsc, watch};

use crate::engine::Engine;
use crate::error::{Result, SyncError};
use crate::feed::{ChangeListener, FeedStatus, start_feed};
use crate::model::{ItemChanges, ItemKind, ItemVersion, SyncConflict};
use crate::never_synced::{is_never_synced, is_never_synced_name};
use crate::state::{Held, paths_of};

/// The mirror's own folder, at the top of the mirrored folder.
pub const WORK_DIR: &str = ".otterflo-sync";

/// What a pass did, by storage path.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MirrorReport {
    pub downloaded: Vec<String>,
    pub uploaded: Vec<String>,
    pub created_local_folders: Vec<String>,
    pub created_remote_folders: Vec<String>,
    pub moved_local: Vec<(String, String)>,
    pub deleted_local: Vec<String>,
    pub deleted_remote: Vec<String>,
    pub conflicts: Vec<SyncConflict>,
    /// Left alone, with why.
    pub skipped: Vec<String>,
    /// Failed this pass; tried again next pass.
    pub errors: Vec<String>,
}

impl MirrorReport {
    /// Whether the pass changed nothing.
    pub fn is_quiet(&self) -> bool {
        self.downloaded.is_empty()
            && self.uploaded.is_empty()
            && self.created_local_folders.is_empty()
            && self.created_remote_folders.is_empty()
            && self.moved_local.is_empty()
            && self.deleted_local.is_empty()
            && self.deleted_remote.is_empty()
            && self.conflicts.is_empty()
            && self.errors.is_empty()
    }
}

#[derive(Debug, Clone)]
struct Remote {
    id: String,
    parent_id: Option<String>,
    path: String,
    kind: ItemKind,
    version: Option<u64>,
    hash: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Local {
    kind: ItemKind,
    size: u64,
    mtime_ns: i64,
}

pub struct Mirror {
    engine: Arc<Engine>,
    root: PathBuf,
    /// Serializes passes.
    pass: tokio::sync::Mutex<()>,
}

impl Mirror {
    /// Mirrors the engine's drive into `root` (created if missing).
    pub fn new(engine: Arc<Engine>, root: &Path) -> Result<Self> {
        std::fs::create_dir_all(root.join(WORK_DIR).join("tmp"))?;
        Ok(Self {
            engine,
            root: root.to_path_buf(),
            pass: tokio::sync::Mutex::new(()),
        })
    }

    /// The state folder to give the engine for a mirror of `root`.
    pub fn state_dir_for(root: &Path) -> PathBuf {
        root.join(WORK_DIR)
    }

    pub fn engine(&self) -> &Arc<Engine> {
        &self.engine
    }

    fn local(&self, path: &str) -> PathBuf {
        self.root.join(path.trim_start_matches('/'))
    }

    fn stat(&self, path: &str) -> Option<Local> {
        stat(&self.local(path))
    }

    /// One pass: Otterflo's changes, then this folder's.
    pub async fn sync_once(&self) -> Result<MirrorReport> {
        let _pass = self.pass.lock().await;
        self.engine.refresh().await?;
        let mut report = MirrorReport::default();
        let state = self.engine.state();
        let items = state.all_items()?;
        let paths = paths_of(&items);
        let mut remote: HashMap<String, Remote> = items
            .iter()
            .filter_map(|item| {
                let path = paths.get(&item.id)?;
                (!is_never_synced(path)).then(|| {
                    (
                        item.id.clone(),
                        Remote {
                            id: item.id.clone(),
                            parent_id: item.parent_id.clone(),
                            path: path.clone(),
                            kind: item.kind,
                            version: item.version,
                            hash: item.content_hash.clone(),
                        },
                    )
                })
            })
            .collect();
        let mut held: HashMap<String, Held> = state
            .mirrored()?
            .into_iter()
            .map(|row| (row.item_id.clone(), row))
            .collect();

        self.apply_moves_and_edits(&remote, &mut held, &mut report)
            .await?;
        self.apply_deletes(&mut remote, &mut held, &mut report)
            .await?;
        self.bring_down_new(&remote, &mut held, &mut report).await?;
        self.send_up_new(&remote, &mut held, &mut report).await?;
        Ok(report)
    }

    /// Items both sides know: Otterflo's moves and renames, then content changes either way.
    async fn apply_moves_and_edits(
        &self,
        remote: &HashMap<String, Remote>,
        held: &mut HashMap<String, Held>,
        report: &mut MirrorReport,
    ) -> Result<()> {
        let mut ids: Vec<(usize, String)> = held
            .values()
            .map(|row| {
                (
                    depth(row.local_path.as_deref().unwrap_or("")),
                    row.item_id.clone(),
                )
            })
            .collect();
        ids.sort();
        for (_, id) in ids {
            let (Some(item), Some(row)) = (remote.get(&id), held.get(&id).cloned()) else {
                continue;
            };
            let held_path = row.local_path.clone().unwrap_or_default();
            if item.path != held_path {
                let from = self.local(&held_path);
                let to = self.local(&item.path);
                if from.symlink_metadata().is_ok() && to.symlink_metadata().is_err() {
                    if let Some(parent) = to.parent() {
                        std::fs::create_dir_all(parent)?;
                    }
                    std::fs::rename(&from, &to)?;
                    report
                        .moved_local
                        .push((held_path.clone(), item.path.clone()));
                    self.rebase(held, &held_path, &item.path)?;
                } else if from.symlink_metadata().is_err() {
                    let mut row = row.clone();
                    row.local_path = Some(item.path.clone());
                    self.keep(held, row)?;
                } else {
                    report.skipped.push(format!(
                        "{}: can't move to {}, something is there",
                        held_path, item.path
                    ));
                    self.forget(held, &id)?;
                    continue;
                }
            }
            if item.kind != ItemKind::File {
                continue;
            }
            let Some(row) = held.get(&id).cloned() else {
                continue;
            };
            let path = row.local_path.clone().unwrap_or_default();
            let Some(local) = self.stat(&path) else {
                continue;
            };
            if local.kind != ItemKind::File {
                continue;
            }
            let changed_here = changed(&row, &local);
            let changed_there = item.version != row.version;
            let result = match (changed_here, changed_there) {
                (false, false) => Ok(()),
                (false, true) => self
                    .download(item, &path, held)
                    .await
                    .map(|()| report.downloaded.push(path.clone())),
                (true, _) => {
                    self.upload_edit(item, &row, &path, local, held, report)
                        .await
                }
            };
            if let Err(err) = result {
                report.errors.push(format!("{path}: {err}"));
            }
        }
        Ok(())
    }

    /// Items gone from one side, deepest first.
    async fn apply_deletes(
        &self,
        remote: &mut HashMap<String, Remote>,
        held: &mut HashMap<String, Held>,
        report: &mut MirrorReport,
    ) -> Result<()> {
        let mut ids: Vec<(usize, String)> = held
            .values()
            .map(|row| {
                (
                    depth(row.local_path.as_deref().unwrap_or("")),
                    row.item_id.clone(),
                )
            })
            .collect();
        ids.sort_by(|a, b| b.cmp(a));
        for (_, id) in ids {
            let Some(row) = held.get(&id).cloned() else {
                continue;
            };
            let path = row.local_path.clone().unwrap_or_default();
            let local = self.stat(&path);
            // Items made during this pass (conflict copies) aren't in the snapshot; the
            // engine's state has them.
            let item = remote
                .get(&id)
                .cloned()
                .or_else(|| self.remote_from_state(&id));
            match (item, local) {
                (None, None) => self.forget(held, &id)?,
                (None, Some(local)) => {
                    // Deleted in Otterflo.
                    if row.kind == ItemKind::File {
                        if local.kind == ItemKind::File && !changed(&row, &local) {
                            std::fs::remove_file(self.local(&path))?;
                            report.deleted_local.push(path.clone());
                        }
                        // Changed here: kept, and uploaded again as a new file.
                    } else if std::fs::remove_dir(self.local(&path)).is_ok() {
                        report.deleted_local.push(path.clone());
                    }
                    self.forget(held, &id)?;
                }
                (Some(item), None) => {
                    // Deleted here.
                    let team_folder = item.parent_id.is_none();
                    let changed_there = item.kind == ItemKind::File && item.version != row.version;
                    let unseen_children = item.kind == ItemKind::Folder
                        && remote
                            .values()
                            .any(|r| r.parent_id.as_deref() == Some(id.as_str()));
                    if team_folder || changed_there || unseen_children {
                        // Otterflo has something this folder hasn't seen: bring it back.
                        self.forget(held, &id)?;
                        continue;
                    }
                    let base = ItemVersion {
                        content: row.version.unwrap_or(0).to_string(),
                        metadata: String::new(),
                    };
                    match self.engine.delete_item(&id, &base).await {
                        Ok(()) => {
                            report.deleted_remote.push(path.clone());
                            remote.remove(&id);
                            self.forget(held, &id)?;
                        }
                        Err(
                            SyncError::DeletionRejected { .. } | SyncError::NotPermitted { .. },
                        ) => {
                            self.forget(held, &id)?;
                        }
                        Err(err) => report.errors.push(format!("{path}: {err}")),
                    }
                }
                (Some(_), Some(_)) => {}
            }
        }
        Ok(())
    }

    /// Items in Otterflo this folder doesn't have yet, shallowest first.
    async fn bring_down_new(
        &self,
        remote: &HashMap<String, Remote>,
        held: &mut HashMap<String, Held>,
        report: &mut MirrorReport,
    ) -> Result<()> {
        let mut new: Vec<&Remote> = remote
            .values()
            .filter(|r| !held.contains_key(&r.id))
            .collect();
        new.sort_by(|a, b| (depth(&a.path), &a.path).cmp(&(depth(&b.path), &b.path)));
        for item in new {
            let result = match (item.kind, self.stat(&item.path)) {
                (ItemKind::Folder, None) => {
                    std::fs::create_dir_all(self.local(&item.path))?;
                    report.created_local_folders.push(item.path.clone());
                    self.keep(held, folder_row(&item.id, &item.path))
                }
                (ItemKind::Folder, Some(local)) if local.kind == ItemKind::Folder => {
                    self.keep(held, folder_row(&item.id, &item.path))
                }
                (ItemKind::File, None) => self
                    .download(item, &item.path, held)
                    .await
                    .map(|()| report.downloaded.push(item.path.clone())),
                (ItemKind::File, Some(local)) if local.kind == ItemKind::File => {
                    // New on both sides: one file if the content is the same.
                    let file = self.local(&item.path);
                    let hash = tokio::task::spawn_blocking(move || {
                        otterflo_chunk::scan(std::io::BufReader::new(std::fs::File::open(file)?))
                    })
                    .await??
                    .hash
                    .to_hex();
                    if item.hash.as_deref() == Some(hash.as_str()) {
                        self.keep(
                            held,
                            Held {
                                item_id: item.id.clone(),
                                kind: ItemKind::File,
                                version: item.version,
                                content_hash: Some(hash),
                                size: Some(local.size),
                                local_path: Some(item.path.clone()),
                                local_mtime_ns: Some(local.mtime_ns),
                            },
                        )
                    } else {
                        // Different: uploading the local file keeps both.
                        Ok(())
                    }
                }
                (_, Some(_)) => {
                    report.skipped.push(format!(
                        "{}: a file in one place and a folder in the other",
                        item.path
                    ));
                    Ok(())
                }
            };
            if let Err(err) = result {
                report.errors.push(format!("{}: {err}", item.path));
            }
        }
        Ok(())
    }

    /// Files and folders here that Otterflo doesn't have yet, shallowest first.
    async fn send_up_new(
        &self,
        remote: &HashMap<String, Remote>,
        held: &mut HashMap<String, Held>,
        report: &mut MirrorReport,
    ) -> Result<()> {
        let mut by_path: HashMap<String, Held> = held
            .values()
            .filter_map(|row| Some((row.local_path.as_deref()?.to_lowercase(), row.clone())))
            .collect();
        let mut local: Vec<(String, Local)> = scan(&self.root, &mut report.skipped)?
            .into_iter()
            .filter(|(path, _)| !by_path.contains_key(&path.to_lowercase()))
            .collect();
        local.sort_by(|a, b| (depth(&a.0), &a.0).cmp(&(depth(&b.0), &b.0)));
        let mut done: HashSet<String> = HashSet::new();
        for (path, entry) in local {
            if done.contains(&path.to_lowercase()) {
                continue;
            }
            let (parent_path, name) = split(&path);
            if parent_path == "/" {
                report.skipped.push(format!(
                    "{path}: team folders are made in Otterflo, so this stays here"
                ));
                continue;
            }
            let Some(parent) = by_path
                .get(&parent_path.to_lowercase())
                .filter(|row| row.kind == ItemKind::Folder)
                .map(|row| row.item_id.clone())
            else {
                continue;
            };
            let result = if entry.kind == ItemKind::Folder {
                match self
                    .engine
                    .create_item(&parent, name, ItemKind::Folder, None, None, None)
                    .await
                {
                    Ok(outcome) => {
                        report.created_remote_folders.push(path.clone());
                        let row = folder_row(&outcome.item.id, &path);
                        by_path.insert(path.to_lowercase(), row.clone());
                        self.keep(held, row)
                    }
                    Err(err) => Err(err),
                }
            } else {
                self.upload_new(
                    &parent,
                    &path,
                    name,
                    entry,
                    remote,
                    held,
                    &mut by_path,
                    report,
                )
                .await
                .map(|copy| {
                    if let Some(copy) = copy {
                        done.insert(copy.to_lowercase());
                    }
                })
            };
            match result {
                Ok(()) => {}
                Err(SyncError::NeverSynced { .. }) => {}
                Err(err) => report.errors.push(format!("{path}: {err}")),
            }
        }
        Ok(())
    }

    /// Uploads a new local file. Returns the path of the conflict copy, if one was made.
    #[allow(clippy::too_many_arguments)]
    async fn upload_new(
        &self,
        parent: &str,
        path: &str,
        name: &str,
        before: Local,
        remote: &HashMap<String, Remote>,
        held: &mut HashMap<String, Held>,
        by_path: &mut HashMap<String, Held>,
        report: &mut MirrorReport,
    ) -> Result<Option<String>> {
        let file = self.local(path);
        let outcome = self
            .engine
            .create_item(parent, name, ItemKind::File, Some(&file), None, None)
            .await?;
        let Some(conflict) = outcome.conflict else {
            let row = file_row(&outcome.item.id, path, &outcome.item, before);
            by_path.insert(path.to_lowercase(), row.clone());
            self.keep(held, row)?;
            report.uploaded.push(path.to_string());
            return Ok(None);
        };
        // This content became the copy: move the file to the copy's name, then bring down
        // Otterflo's file at the path.
        let copy_path = outcome.item.path.clone();
        std::fs::rename(&file, self.local(&copy_path))?;
        let after = self.stat(&copy_path).unwrap_or(before);
        let row = file_row(&outcome.item.id, &copy_path, &outcome.item, after);
        by_path.insert(copy_path.to_lowercase(), row.clone());
        self.keep(held, row)?;
        report.uploaded.push(copy_path.clone());
        if let Some(existing) = remote
            .get(&conflict.item_id)
            .cloned()
            .or_else(|| self.remote_from_state(&conflict.item_id))
        {
            self.download(&existing, path, held).await?;
            if let Some(row) = held.get(&existing.id) {
                by_path.insert(path.to_lowercase(), row.clone());
            }
            report.downloaded.push(path.to_string());
        }
        report.conflicts.push(conflict);
        Ok(Some(copy_path))
    }

    /// A file changed here: commit it against the version this folder had.
    async fn upload_edit(
        &self,
        item: &Remote,
        row: &Held,
        path: &str,
        before: Local,
        held: &mut HashMap<String, Held>,
        report: &mut MirrorReport,
    ) -> Result<()> {
        let file = self.local(path);
        let base = ItemVersion {
            content: row.version.unwrap_or(0).to_string(),
            metadata: String::new(),
        };
        let changes = ItemChanges {
            contents_path: Some(file.to_string_lossy().into_owned()),
            ..ItemChanges::default()
        };
        let outcome = self
            .engine
            .modify_item(&item.id, &base, &changes, None, None)
            .await?;
        let Some(conflict) = outcome.conflict else {
            self.keep(held, file_row(&item.id, path, &outcome.item, before))?;
            report.uploaded.push(path.to_string());
            return Ok(());
        };
        // Keep both: this content is the copy now; Otterflo's version comes down to the path.
        let copy_path = conflict.copy_path.clone();
        std::fs::rename(&file, self.local(&copy_path))?;
        let after = self.stat(&copy_path).unwrap_or(before);
        if let Some(copy) = self.remote_from_state(&conflict.copy_id) {
            self.keep(
                held,
                Held {
                    item_id: copy.id.clone(),
                    kind: ItemKind::File,
                    version: copy.version,
                    content_hash: copy.hash.clone(),
                    size: Some(after.size),
                    local_path: Some(copy_path.clone()),
                    local_mtime_ns: Some(after.mtime_ns),
                },
            )?;
        }
        let fresh = self
            .remote_from_state(&item.id)
            .unwrap_or_else(|| item.clone());
        self.download(&fresh, path, held).await?;
        report.downloaded.push(path.to_string());
        report.conflicts.push(conflict);
        Ok(())
    }

    fn remote_from_state(&self, id: &str) -> Option<Remote> {
        let state = self.engine.state();
        let item = state.item(id).ok()??;
        let path = state.path_of(id).ok()??;
        Some(Remote {
            id: item.id,
            parent_id: item.parent_id,
            path,
            kind: item.kind,
            version: item.version,
            hash: item.content_hash,
        })
    }

    /// Downloads Otterflo's version of `item` to `path` here, replacing what is there.
    async fn download(
        &self,
        item: &Remote,
        path: &str,
        held: &mut HashMap<String, Held>,
    ) -> Result<()> {
        let temp = self
            .root
            .join(WORK_DIR)
            .join("tmp")
            .join(uuid::Uuid::new_v4().simple().to_string());
        let manifest = match self
            .engine
            .download_to(&item.id, item.version, &temp, None)
            .await
        {
            Ok(manifest) => manifest,
            Err(err) => {
                let _ = std::fs::remove_file(&temp);
                return Err(err);
            }
        };
        let dest = self.local(path);
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::rename(&temp, &dest)?;
        let local = stat(&dest).ok_or_else(|| SyncError::local("a download vanished"))?;
        self.keep(
            held,
            Held {
                item_id: item.id.clone(),
                kind: ItemKind::File,
                version: Some(manifest.version),
                content_hash: Some(manifest.content_hash.to_hex()),
                size: Some(local.size),
                local_path: Some(path.to_string()),
                local_mtime_ns: Some(local.mtime_ns),
            },
        )
    }

    /// After a folder moved here: its record and those of everything in it get the new path.
    fn rebase(&self, held: &mut HashMap<String, Held>, from: &str, to: &str) -> Result<()> {
        let prefix = format!("{from}/");
        let moved: Vec<Held> = held
            .values()
            .filter(|row| {
                row.local_path
                    .as_deref()
                    .is_some_and(|p| p == from || p.starts_with(&prefix))
            })
            .cloned()
            .collect();
        for mut row in moved {
            let old = row.local_path.clone().unwrap_or_default();
            row.local_path = Some(format!("{to}{}", &old[from.len()..]));
            self.keep(held, row)?;
        }
        Ok(())
    }

    fn keep(&self, held: &mut HashMap<String, Held>, row: Held) -> Result<()> {
        self.engine.state().set_held(&row)?;
        held.insert(row.item_id.clone(), row);
        Ok(())
    }

    fn forget(&self, held: &mut HashMap<String, Held>, id: &str) -> Result<()> {
        self.engine.state().forget_held(id)?;
        held.remove(id);
        Ok(())
    }

    /// Keeps the mirror going until `stop` turns true: a pass at the start, when files change
    /// here, when Otterflo says something changed, and every 30 seconds.
    pub async fn run(self: Arc<Self>, mut stop: watch::Receiver<bool>) -> Result<()> {
        let (tx, mut rx) = mpsc::unbounded_channel::<()>();
        let work = self.root.join(WORK_DIR);
        let watch_tx = tx.clone();
        let mut watcher =
            notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
                if let Ok(event) = event
                    && event.paths.iter().any(|path| !path.starts_with(&work))
                {
                    let _ = watch_tx.send(());
                }
            })
            .map_err(|err| SyncError::local(format!("watching the folder: {err}")))?;
        watcher
            .watch(&self.root, RecursiveMode::Recursive)
            .map_err(|err| SyncError::local(format!("watching the folder: {err}")))?;
        let feed = start_feed(self.engine.clone(), Arc::new(Signal(tx)));
        let mut tick = tokio::time::interval(Duration::from_secs(30));
        tick.tick().await;
        self.logged_pass().await;
        loop {
            tokio::select! {
                _ = stop.changed() => break,
                _ = tick.tick() => {}
                Some(()) = rx.recv() => {
                    // Wait for a quiet moment, so a burst of writes is one pass.
                    while let Ok(Some(())) =
                        tokio::time::timeout(Duration::from_millis(400), rx.recv()).await
                    {}
                }
            }
            self.logged_pass().await;
        }
        feed.stopped().await;
        drop(watcher);
        Ok(())
    }

    async fn logged_pass(&self) {
        match self.sync_once().await {
            Ok(report) if report.is_quiet() => tracing::debug!("in sync"),
            Ok(report) => tracing::info!(?report, "synced"),
            Err(err) => tracing::warn!(%err, "a sync pass failed; trying again later"),
        }
    }
}

struct Signal(mpsc::UnboundedSender<()>);

impl ChangeListener for Signal {
    fn changes_available(&self) {
        let _ = self.0.send(());
    }

    fn feed_status(&self, status: FeedStatus) {
        tracing::debug!(?status, "change feed");
    }
}

fn folder_row(id: &str, path: &str) -> Held {
    Held {
        item_id: id.to_string(),
        kind: ItemKind::Folder,
        version: None,
        content_hash: None,
        size: None,
        local_path: Some(path.to_string()),
        local_mtime_ns: None,
    }
}

fn file_row(id: &str, path: &str, item: &crate::model::SyncItem, local: Local) -> Held {
    Held {
        item_id: id.to_string(),
        kind: ItemKind::File,
        version: item.server_version,
        content_hash: item.content_hash.clone(),
        size: Some(local.size),
        local_path: Some(path.to_string()),
        local_mtime_ns: Some(local.mtime_ns),
    }
}

fn changed(row: &Held, local: &Local) -> bool {
    row.size != Some(local.size) || row.local_mtime_ns != Some(local.mtime_ns)
}

fn depth(path: &str) -> usize {
    path.split('/').filter(|part| !part.is_empty()).count()
}

/// `("/Marketing", "plan.md")` for `/Marketing/plan.md`.
fn split(path: &str) -> (&str, &str) {
    match path.rfind('/') {
        Some(0) => ("/", &path[1..]),
        Some(at) => (&path[..at], &path[at + 1..]),
        None => ("/", path),
    }
}

fn stat(path: &Path) -> Option<Local> {
    let meta = path.symlink_metadata().ok()?;
    let kind = if meta.is_dir() {
        ItemKind::Folder
    } else if meta.is_file() {
        ItemKind::File
    } else {
        return None;
    };
    let mtime_ns = meta
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos() as i64)
        .unwrap_or(0);
    Some(Local {
        kind,
        size: if kind == ItemKind::File {
            meta.len()
        } else {
            0
        },
        mtime_ns,
    })
}

/// Every file and folder under `root` as storage paths, leaving out the mirror's own folder,
/// symbolic links and anything on the "Never synced" list.
fn scan(root: &Path, skipped: &mut Vec<String>) -> Result<HashMap<String, Local>> {
    let mut found = HashMap::new();
    let mut pending = vec![(root.to_path_buf(), String::new())];
    while let Some((dir, prefix)) = pending.pop() {
        let entries = match std::fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => continue,
            Err(err) => return Err(err.into()),
        };
        for entry in entries {
            let entry = entry?;
            let Ok(name) = entry.file_name().into_string() else {
                skipped.push(format!("{prefix}/{:?}: not UTF-8", entry.file_name()));
                continue;
            };
            if prefix.is_empty() && name == WORK_DIR {
                continue;
            }
            let path = format!("{prefix}/{name}");
            if is_never_synced_name(&name) || is_never_synced(&path) {
                continue;
            }
            let Some(local) = stat(&entry.path()) else {
                skipped.push(format!("{path}: not a file or folder (a link?)"));
                continue;
            };
            if local.kind == ItemKind::Folder {
                pending.push((entry.path(), path.clone()));
            }
            found.insert(path, local);
        }
    }
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths() {
        assert_eq!(split("/Marketing/plan.md"), ("/Marketing", "plan.md"));
        assert_eq!(split("/Marketing"), ("/", "Marketing"));
        assert_eq!(depth("/a/b/c"), 3);
        assert_eq!(depth("/"), 0);
    }

    #[test]
    fn scanning_leaves_out_what_never_syncs() {
        let root = crate::test_dir().join(format!(
            "otterflo-sync-scan-{}",
            uuid::Uuid::new_v4().simple()
        ));
        for dir in ["Marketing/.claude", "Marketing/.Trashes", WORK_DIR] {
            std::fs::create_dir_all(root.join(dir)).unwrap();
        }
        for file in [
            "Marketing/plan.md",
            "Marketing/.DS_Store",
            "Marketing/._plan.md",
            "Marketing/plan.md.swp",
            "Marketing/.claude/settings.json",
            "Marketing/.claude/settings.local.json",
            "Marketing/.Trashes/old.md",
            ".otterflo-sync/state.sqlite3",
        ] {
            std::fs::write(root.join(file), b"x").unwrap();
        }
        let mut skipped = Vec::new();
        let found = scan(&root, &mut skipped).unwrap();
        let mut paths: Vec<&str> = found.keys().map(String::as_str).collect();
        paths.sort();
        assert_eq!(
            paths,
            [
                "/Marketing",
                "/Marketing/.claude",
                "/Marketing/.claude/settings.json",
                "/Marketing/plan.md"
            ]
        );
        assert!(skipped.is_empty());
        std::fs::remove_dir_all(root).unwrap();
    }
}
