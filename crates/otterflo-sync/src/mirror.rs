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
//!
//! A workspace folder in the desktop app (`contracts/desktop.md`, "Workspace folder") is a
//! mirror with [`FolderRules`] ([`Mirror::with_rules`]): repo folders, git checkouts, generated
//! folders and what `.gitignore` files cover never sync, either way. Without rules, a mirror
//! works as it always has. [`Mirror::run_with`] tells a [`MirrorListener`] what it is doing.
//!
//! A team folder this person can only view (their token has no `write` on it) is read only in a
//! workspace folder too (`contracts/agents-anywhere.md`, "Read only on the computer"): its files
//! are `0444` and its folders `0555`, and the usual modes come back with `write`. A change made
//! there anyway is put back from Otterflo, the changed file kept beside it as `<name> (changed on
//! <device>).<ext>`, which never uploads; a new file stays here, listed in
//! [`MirrorReport::read_only`]. Repo folders and git checkouts stay the person's own, writable.
//!
//! Leaving a team folder out ([`FolderRules::leave_out`]) uploads first: the folder keeps syncing
//! until a pass ends with nothing in it here waiting to upload, and only then is it left out
//! ([`MirrorReport::left_out`]). A change that can't upload yet (offline, an error) keeps it
//! syncing, so no change is ever stranded on this Mac.
//!
//! What is Otterflo's own keeps the drive's locks in a workspace folder (`contracts/desktop.md`,
//! "Marks and locks on the drive"; `mirror/owned.rs`): a design's `design.json` and `index.html`
//! are `0444` and `uchg`, unlocked only while the mirror writes them, and put back from Otterflo
//! when changed or deleted here; a team's `tasks` or `projects` folder renamed or deleted here is
//! put back.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, UNIX_EPOCH};

use notify::{RecursiveMode, Watcher};
use tokio::sync::{mpsc, watch};

use crate::engine::Engine;
use crate::error::{Result, SyncError};
use crate::feed::{ChangeListener, FeedStatus, start_feed};
use crate::folder_rules::{Checker, FolderRules, Look, skipped_by_name};
use crate::marks;
use crate::model::{ItemChanges, ItemKind, ItemVersion, SyncConflict};
use crate::never_synced::{FAVORITES_FOLDER, is_never_synced, is_never_synced_name};
use crate::shared::{SHARED_FOLDER_ID, SHARED_FOLDER_NAME};
use crate::state::{Held, paths_of};

mod modes;
mod owned;

/// The mirror's own folder, at the top of the mirrored folder.
pub const WORK_DIR: &str = ".otterflo-sync";

/// Unlocks the designs' own files a workspace folder's mirror locked under `root`, for a folder
/// the app stops keeping: they are the person's files again (`contracts/desktop.md`, "Marks and
/// locks on the drive"). Stop the mirror first.
pub fn release_locks(root: &Path) {
    owned::release(root);
}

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
    /// Team folders being left out ([`FolderRules::leaving`]) that this pass finished: nothing
    /// in them here waited to upload, so they are left out now.
    pub left_out: Vec<String>,
    /// What stays here because its team folder is read only for this person, with why: a new
    /// file, or a changed one kept beside Otterflo's ("Can't sync: Finance is read only for you").
    pub read_only: Vec<String>,
    /// The team folders read only for this person in this pass (`/Finance`).
    pub read_only_teams: Vec<String>,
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
            && self.left_out.is_empty()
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

/// What a running mirror ([`Mirror::run_with`]) tells the app. Every method has a default that
/// does nothing; they are called on the mirror's own task, so keep them quick.
pub trait MirrorListener: Send + Sync {
    /// Files or folders changed here (storage paths, `/Marketing/plan.md`), as the folder's
    /// watcher saw them, before the pass that syncs them.
    fn changed_here(&self, _paths: &[String]) {}
    /// The change feed's status.
    fn feed_status(&self, _status: FeedStatus) {}
    /// A pass starts.
    fn pass_started(&self) {}
    /// A pass ended: what it did, or why it failed.
    fn pass_ended(&self, _result: &Result<MirrorReport>) {}
}

/// A listener that does nothing: [`Mirror::run`].
struct Quiet;

impl MirrorListener for Quiet {}

pub struct Mirror {
    engine: Arc<Engine>,
    root: PathBuf,
    /// Serializes passes.
    pass: tokio::sync::Mutex<()>,
    /// A workspace folder's rules, or none for a plain mirror.
    rules: std::sync::Mutex<Option<FolderRules>>,
    /// While [`Mirror::run_with`] runs: asks it for a pass ([`Mirror::sync_soon`]).
    nudge: std::sync::Mutex<Option<mpsc::UnboundedSender<()>>>,
    /// The team folders this mirror made read only, by their path in lower case, so they open
    /// fully when `write` comes back.
    closed: std::sync::Mutex<HashSet<String>>,
    /// A design's own files this mirror locked, by their path, so one that stops being
    /// Otterflo's is the person's again (`mirror/owned.rs`).
    locked: std::sync::Mutex<HashSet<String>>,
}

impl Mirror {
    /// Mirrors the engine's drive into `root` (created if missing).
    pub fn new(engine: Arc<Engine>, root: &Path) -> Result<Self> {
        std::fs::create_dir_all(root.join(WORK_DIR).join("tmp"))?;
        Ok(Self {
            engine,
            root: root.to_path_buf(),
            pass: tokio::sync::Mutex::new(()),
            rules: std::sync::Mutex::new(None),
            nudge: std::sync::Mutex::new(None),
            closed: std::sync::Mutex::new(HashSet::new()),
            locked: std::sync::Mutex::new(HashSet::new()),
        })
    }

    /// A workspace folder: a mirror with [`FolderRules`] (`contracts/desktop.md`, "What never
    /// syncs in a workspace folder").
    pub fn with_rules(engine: Arc<Engine>, root: &Path, rules: FolderRules) -> Result<Self> {
        let mirror = Self::new(engine, root)?;
        mirror.set_rules(Some(rules));
        Ok(mirror)
    }

    /// Changes the rules (the repo mounts or the team folders left out changed). They apply
    /// from the next pass.
    pub fn set_rules(&self, rules: Option<FolderRules>) {
        *self
            .rules
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = rules;
    }

    pub fn rules(&self) -> Option<FolderRules> {
        self.rules
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    /// Changes the rules in place (a workspace folder's; a plain mirror gets rules from here on)
    /// and returns them as they are now. Changes made this way and the mirror's own (a team
    /// folder that finished leaving) never undo each other. They apply from the next pass.
    pub fn update_rules(&self, change: impl FnOnce(&mut FolderRules)) -> FolderRules {
        let mut rules = self
            .rules
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let rules = rules.get_or_insert_with(FolderRules::default);
        change(rules);
        rules.clone()
    }

    /// Asks a running mirror ([`Mirror::run_with`]) for a pass now, as a change here would.
    /// Does nothing when it isn't running.
    pub fn sync_soon(&self) {
        if let Some(nudge) = self
            .nudge
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .as_ref()
        {
            let _ = nudge.send(());
        }
    }

    /// The mirrored folder.
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// The state folder to give the engine for a mirror of `root`.
    pub fn state_dir_for(root: &Path) -> PathBuf {
        root.join(WORK_DIR)
    }

    pub fn engine(&self) -> &Arc<Engine> {
        &self.engine
    }

    /// Where a storage path is in this folder: its team folder by the name the Mac shows
    /// ([`crate::names::local_top_path`]: `Favorites (team)` for a team named `Favorites`).
    fn local(&self, path: &str) -> PathBuf {
        if self.in_shared_view(path) {
            return self.root.join(path.trim_start_matches('/'));
        }
        self.root
            .join(crate::names::local_top_path(path).trim_start_matches('/'))
    }

    /// Whether a storage path is in Shared with you (`/Shared with you/<as>/…`), Otterflo's own
    /// folder at the top, which keeps its name here, rather than in a team folder of that name
    /// from before the name was kept (that one is `Shared with you (team)`). Without such a team
    /// it is always the view, also once nothing is shared any more, so what was in it can go.
    fn in_shared_view(&self, path: &str) -> bool {
        let top = path.trim_start_matches('/').split('/').next().unwrap_or("");
        top.eq_ignore_ascii_case(SHARED_FOLDER_NAME) && !self.has_team_named_shared()
    }

    /// Whether a team folder (not the view) is named `Shared with you`.
    fn has_team_named_shared(&self) -> bool {
        self.engine
            .state()
            .children(None, 0, 10_000)
            .is_ok_and(|roots| {
                roots.iter().any(|root| {
                    root.id != SHARED_FOLDER_ID
                        && root.name.eq_ignore_ascii_case(SHARED_FOLDER_NAME)
                })
            })
    }

    fn stat(&self, path: &str) -> Option<Local> {
        stat(&self.local(path))
    }

    /// One pass: Otterflo's changes, then this folder's.
    pub async fn sync_once(&self) -> Result<MirrorReport> {
        let _pass = self.pass.lock().await;
        // A workspace folder that was moved, deleted or unmounted must not read as every file
        // deleted here: without its own folder, no pass runs.
        if self.rules().is_some() && !self.root.join(WORK_DIR).is_dir() {
            return Err(SyncError::local(format!(
                "{} isn't there any more, so nothing syncs",
                self.root.display()
            )));
        }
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

        let rules = self.rules();
        let checker = match &rules {
            Some(rules) => Some(
                self.apply_folder_rules(rules, &mut remote, &mut held, &mut report)
                    .await?,
            ),
            None => None,
        };

        // A workspace folder's team folders without `write` (a plain mirror keeps the usual modes).
        let read_only = match &rules {
            Some(_) => self.read_only_teams(&remote),
            None => HashMap::new(),
        };
        report.read_only_teams = read_only.values().map(|team| format!("/{team}")).collect();
        report.read_only_teams.sort();
        // What is Otterflo's own in a workspace folder (`mirror/owned.rs`): the team's tasks and
        // projects folders go back where they were before anything else reads this folder.
        let owned = match &rules {
            Some(_) => owned::Owned::of(&remote),
            None => owned::Owned::default(),
        };
        let missing_fixed = self.put_back_fixed(&owned, &held);
        self.apply_moves_and_edits(&remote, &mut held, &mut report, &read_only, &owned)
            .await?;
        self.apply_deletes(&mut remote, &mut held, &mut report, &owned, &missing_fixed)
            .await?;
        self.bring_down_new(&remote, &mut held, &mut report).await?;
        self.send_up_new(
            &remote,
            &mut held,
            &mut report,
            checker.as_ref(),
            &read_only,
        )
        .await?;
        if let (Some(rules), Some(checker)) = (&rules, &checker) {
            self.finish_leaving(rules, checker, &mut held, &mut report)?;
        }
        if let (Some(rules), Some(checker)) = (&rules, &checker) {
            // Team folders left out stop syncing, so they are the person's again.
            let mut closed = self
                .closed
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let mut want = |path: &str, read_only: bool| {
                let lower = path.to_lowercase();
                if read_only {
                    closed.insert(lower);
                    modes::Want::ReadOnly
                } else if closed.remove(&lower) {
                    modes::Want::Reopen
                } else {
                    modes::Want::Writable
                }
            };
            let mut teams: Vec<(String, modes::Want)> = rules
                .left_out
                .iter()
                .map(|team| (team.clone(), want(team, false)))
                .collect();
            // One that finished leaving in this pass is the person's again too (the app may move
            // it to the Trash).
            for item in remote.values() {
                // Each item in Shared with you takes its own modes, after the folder's.
                if item.parent_id.is_none() && item.kind == ItemKind::Folder
                    || item.parent_id.as_deref() == Some(SHARED_FOLDER_ID)
                {
                    let lower = item.path.to_lowercase();
                    let read_only = read_only.contains_key(&lower)
                        && !report
                            .left_out
                            .iter()
                            .any(|team| team.to_lowercase() == lower);
                    teams.push((item.path.clone(), want(&item.path, read_only)));
                }
            }
            drop(closed);
            let skip = |path: &str, is_folder: bool| {
                is_never_synced(path) || checker.skip(path, is_folder).is_some()
            };
            modes::apply_at(&teams, &skip, &|team| self.local(team));
            self.keep_owned(&owned, &held);
        }
        Ok(report)
    }

    /// The team's `tasks` and `projects` folders this folder had synced that aren't at their
    /// path here any more: one renamed or moved inside this folder goes back (found by its
    /// inode). Returns the paths of those still missing: deleted or moved out, they come back
    /// from Otterflo, and nothing in them is deleted there.
    fn put_back_fixed(&self, owned: &owned::Owned, held: &HashMap<String, Held>) -> Vec<String> {
        let inodes: HashMap<String, (u64, u64)> = self
            .engine
            .state()
            .meta(owned::FIXED_INODES)
            .ok()
            .flatten()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        let mut missing = Vec::new();
        for (id, path) in &owned.fixed {
            // Never synced here, or moved in Otterflo (the pass follows that).
            if held.get(id).and_then(|row| row.local_path.as_deref()) != Some(path.as_str()) {
                continue;
            }
            let to = self.local(path);
            if to.symlink_metadata().is_ok() {
                continue;
            }
            let found = inodes
                .get(&path.to_lowercase())
                .and_then(|inode| owned::find_folder(&self.root, *inode));
            if let Some(from) = found
                && to.parent().is_some_and(Path::is_dir)
            {
                modes::open_for_writes(&self.root, &from);
                modes::open_for_writes(&self.root, &to);
                match std::fs::rename(&from, &to) {
                    Ok(()) => {
                        tracing::info!(from = %from.display(), to = %path, "put a team's folder back");
                        continue;
                    }
                    Err(error) => {
                        tracing::warn!(%path, %error, "couldn't put a team's folder back")
                    }
                }
            }
            missing.push(path.clone());
        }
        missing
    }

    /// The end of a workspace folder's pass: a design's own files locked (again), the ones that
    /// stopped being Otterflo's unlocked, and the fixed folders' inodes kept for the next pass.
    fn keep_owned(&self, owned: &owned::Owned, held: &HashMap<String, Held>) {
        // By path in lower case.
        let mut now: HashMap<String, String> = HashMap::new();
        for id in &owned.files {
            let Some(row) = held.get(id) else {
                continue;
            };
            let Some(path) = row.local_path.as_deref() else {
                continue;
            };
            let file = self.local(path);
            // Only Otterflo's version is locked: a pass that couldn't put one back leaves it.
            match stat(&file) {
                Some(local) if local.kind == ItemKind::File && !changed(row, &local) => {}
                _ => continue,
            }
            if !crate::lock::is_locked(&file)
                && let Err(error) = crate::lock::lock(&file)
            {
                tracing::debug!(%path, %error, "couldn't lock");
                continue;
            }
            now.insert(path.to_lowercase(), path.to_string());
        }
        let mut locked = self
            .locked
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        // Locked before and not Otterflo's now (renamed, its folder no longer a design, left out),
        // also from before the app started: the person's again.
        let before: Vec<String> = locked
            .iter()
            .cloned()
            .chain(held.values().filter_map(|row| {
                let path = row.local_path.as_deref()?;
                (row.kind == ItemKind::File && marks::is_design_file_name(split(path).1))
                    .then(|| path.to_string())
            }))
            .filter(|path| !now.contains_key(&path.to_lowercase()))
            .collect();
        for path in before {
            owned::unlock_own(&self.local(&path));
        }
        *locked = now.into_values().collect();
        drop(locked);

        let inodes: HashMap<String, (u64, u64)> = owned
            .fixed
            .values()
            .filter_map(|path| Some((path.to_lowercase(), owned::inode(&self.local(path))?)))
            .collect();
        let state = self.engine.state();
        let text = serde_json::to_string(&inodes).unwrap_or_default();
        if state.meta(owned::FIXED_INODES).ok().flatten().as_deref() != Some(text.as_str())
            && let Err(error) = state.set_meta(owned::FIXED_INODES, &text)
        {
            tracing::debug!(%error, "couldn't keep the fixed folders' inodes");
        }
    }

    /// The team folders this person can't change, by their path in lower case, with their name;
    /// and the items shared with them to view (`/shared with you/<as>`), which are read only the
    /// same way. "Shared with you" itself isn't: what is in it decides.
    fn read_only_teams(&self, remote: &HashMap<String, Remote>) -> HashMap<String, String> {
        let items = self.engine.shared_items();
        remote
            .values()
            .filter(|item| {
                if item.parent_id.as_deref() == Some(SHARED_FOLDER_ID) {
                    return !items.of_path(&item.path).is_some_and(|shared| shared.write);
                }
                item.parent_id.is_none()
                    && item.id != SHARED_FOLDER_ID
                    && item.kind == ItemKind::Folder
                    && !self.engine.writes_root(&item.id)
            })
            .map(|item| {
                (
                    item.path.to_lowercase(),
                    item.path.trim_start_matches('/').to_string(),
                )
            })
            .collect()
    }

    /// A file changed here in a read-only team folder: kept beside it as `<name> (changed on
    /// <device>).<ext>`, which never uploads, and Otterflo's version put back at the path.
    async fn keep_aside(
        &self,
        item: &Remote,
        path: &str,
        team: &str,
        held: &mut HashMap<String, Held>,
        report: &mut MirrorReport,
    ) -> Result<()> {
        let file = self.local(path);
        let copy = modes::aside_path(path, self.engine.device_label(), |candidate| {
            self.local(candidate).symlink_metadata().is_ok()
        });
        modes::open_for_writes(&self.root, &file);
        std::fs::rename(&file, self.local(&copy))?;
        self.download(item, path, held).await?;
        report.downloaded.push(path.to_string());
        let name = |path: &str| path.rsplit('/').next().unwrap_or_default().to_string();
        report.read_only.push(format!(
            "{copy}: {team} is read only for you, so your change to {} stayed on this Mac as {}.",
            name(path),
            name(&copy)
        ));
        Ok(())
    }

    /// Team folders being left out whose changes here have all uploaded are left out now: no
    /// error in them this pass, and nothing in them waiting to upload once the pass is done
    /// (a file or folder Otterflo doesn't have, a file changed since it synced, or one gone
    /// here that Otterflo still has). What this folder had synced in them is forgotten, so their
    /// files stay as they are on both sides.
    fn finish_leaving(
        &self,
        rules: &FolderRules,
        checker: &Checker<'_, FolderLook>,
        held: &mut HashMap<String, Held>,
        report: &mut MirrorReport,
    ) -> Result<()> {
        // What a pass leaves alone on purpose (a file here where Otterflo has a folder) never
        // uploads, so it doesn't hold the folder back.
        let skipped: Vec<String> = report
            .skipped
            .iter()
            .filter_map(|line| line.split(": ").next())
            .map(str::to_lowercase)
            .collect();
        for team in &rules.leaving {
            let failed = report
                .errors
                .iter()
                .any(|line| inside(line.split(": ").next().unwrap_or_default(), team));
            // A folder that can't be read through counts as waiting: it is tried next pass.
            let waiting = self.waiting_in(team, checker, held, &skipped).unwrap_or(1);
            if failed || waiting > 0 {
                continue;
            }
            let finished = self.update_rules(|now| {
                now.finish_leaving(team);
            });
            if !finished.is_left_out(team) {
                // Added back during the pass.
                continue;
            }
            let ids: Vec<String> = held
                .values()
                .filter(|row| {
                    row.local_path
                        .as_deref()
                        .is_some_and(|path| inside(path, team))
                })
                .map(|row| row.item_id.clone())
                .collect();
            for id in ids {
                self.forget(held, &id)?;
            }
            report.left_out.push(team.clone());
        }
        Ok(())
    }

    /// How many things in `team` here wait to upload. See [`Mirror::finish_leaving`].
    fn waiting_in(
        &self,
        team: &str,
        checker: &Checker<'_, FolderLook>,
        held: &HashMap<String, Held>,
        skipped: &[String],
    ) -> Result<usize> {
        let team = team.trim_end_matches('/');
        let by_path: HashMap<String, &Held> = held
            .values()
            .filter_map(|row| Some((row.local_path.as_deref()?.to_lowercase(), row)))
            .collect();
        let mut ignored = Vec::new();
        let skip = |path: &str, is_folder: bool| {
            checker.skip(&format!("{team}{path}"), is_folder).is_some()
        };
        let found = scan_with(&self.local(team), &mut ignored, &skip, false)?;
        let left_alone = |path: &str| {
            let lower = path.to_lowercase();
            skipped
                .iter()
                .any(|s| lower == *s || lower.starts_with(&format!("{s}/")))
        };
        let mut waiting = 0;
        for (path, local) in &found {
            let path = format!("{team}{path}");
            if left_alone(&path) {
                continue;
            }
            match by_path.get(&path.to_lowercase()) {
                None => waiting += 1,
                Some(row) if row.kind == ItemKind::File && changed(row, local) => waiting += 1,
                Some(_) => {}
            }
        }
        let found: HashSet<String> = found
            .keys()
            .map(|path| format!("{team}{path}").to_lowercase())
            .collect();
        waiting += by_path
            .iter()
            .filter(|(path, _)| {
                inside(path, team)
                    && !path.eq_ignore_ascii_case(team)
                    && !found.contains(path.as_str())
                    && !left_alone(path)
            })
            .count();
        Ok(waiting)
    }

    /// A workspace folder's rules, before the rest of the pass: `.gitignore` files new in
    /// Otterflo come down first, so they apply to what comes with them; then what never syncs
    /// leaves the pass. A held item that is covered now stops syncing and stays as it is on both
    /// sides; one moved in Otterflo into a place that never syncs leaves this folder, as if
    /// deleted there, unless it changed here. Returns the rules for scanning this folder.
    async fn apply_folder_rules<'r>(
        &self,
        rules: &'r FolderRules,
        remote: &mut HashMap<String, Remote>,
        held: &mut HashMap<String, Held>,
        report: &mut MirrorReport,
    ) -> Result<Checker<'r, FolderLook>> {
        let known: HashSet<String> = remote.values().map(|r| r.path.to_lowercase()).collect();
        let mut gitignores: Vec<Remote> = {
            let checker = Checker::new(rules, FolderLook::new(&self.root, known.clone()));
            remote
                .values()
                .filter(|r| {
                    r.kind == ItemKind::File
                        && split(&r.path).1 == GITIGNORE
                        && !held.contains_key(&r.id)
                        && self.stat(&r.path).is_none()
                        && checker.skip(&r.path, false).is_none()
                })
                .cloned()
                .collect()
        };
        gitignores.sort_by(|a, b| (depth(&a.path), &a.path).cmp(&(depth(&b.path), &b.path)));
        for item in gitignores {
            match self.download(&item, &item.path, held).await {
                Ok(()) => report.downloaded.push(item.path.clone()),
                Err(err) => report.errors.push(format!("{}: {err}", item.path)),
            }
        }

        let checker = Checker::new(rules, FolderLook::new(&self.root, known));
        remote.retain(|_, r| checker.skip(&r.path, r.kind == ItemKind::Folder).is_none());

        let mut rows: Vec<Held> = held.values().cloned().collect();
        rows.sort_by_key(|row| std::cmp::Reverse(depth(row.local_path.as_deref().unwrap_or(""))));
        for row in rows {
            let path = row.local_path.clone().unwrap_or_default();
            if checker.skip(&path, row.kind == ItemKind::Folder).is_some() {
                self.forget(held, &row.item_id)?;
                continue;
            }
            if remote.contains_key(&row.item_id) {
                continue;
            }
            let Some(now) = self.remote_from_state(&row.item_id) else {
                continue;
            };
            if now.path == path
                || checker
                    .skip(&now.path, now.kind == ItemKind::Folder)
                    .is_none()
            {
                continue;
            }
            modes::open_for_writes(&self.root, &self.local(&path));
            match (row.kind, self.stat(&path)) {
                (ItemKind::File, Some(local))
                    if local.kind == ItemKind::File && !changed(&row, &local) =>
                {
                    std::fs::remove_file(self.local(&path))?;
                    report.deleted_local.push(path.clone());
                }
                (ItemKind::Folder, Some(_)) if std::fs::remove_dir(self.local(&path)).is_ok() => {
                    report.deleted_local.push(path.clone());
                }
                _ => {}
            }
            self.forget(held, &row.item_id)?;
        }
        Ok(checker)
    }

    /// Items both sides know: Otterflo's moves and renames, then content changes either way. A
    /// design's own file changed here is put back from Otterflo: it never uploads.
    async fn apply_moves_and_edits(
        &self,
        remote: &HashMap<String, Remote>,
        held: &mut HashMap<String, Held>,
        report: &mut MirrorReport,
        read_only: &HashMap<String, String>,
        owned: &owned::Owned,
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
                // A rename that only changes letter case (`tasks` to `Tasks`): on a disk that
                // ignores case, `to` is `from` itself, and the rename still goes ahead.
                if from.symlink_metadata().is_ok()
                    && (to.symlink_metadata().is_err() || same_entry(&from, &to))
                {
                    modes::open_for_writes(&self.root, &from);
                    modes::open_for_writes(&self.root, &to);
                    if let Some(parent) = to.parent() {
                        std::fs::create_dir_all(parent)?;
                    }
                    rename_entry(&from, &to)?;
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
                (true, _) if owned.files.contains(&id) => {
                    tracing::info!(%path, "Otterflo writes this file: putting its version back");
                    self.download(item, &path, held)
                        .await
                        .map(|()| report.downloaded.push(path.clone()))
                }
                (true, _) => match modes::team_of(read_only, &path) {
                    Some(team) => self.keep_aside(item, &path, team, held, report).await,
                    None => {
                        self.upload_edit(item, &row, &path, local, held, report)
                            .await
                    }
                },
            };
            if let Err(err) = result {
                report.errors.push(format!("{path}: {err}"));
            }
        }
        Ok(())
    }

    /// Items gone from one side, deepest first. What is Otterflo's own and gone here comes back
    /// instead: a design's own file while its design is still here, and a team's `tasks` or
    /// `projects` folder with everything in it (`missing_fixed`).
    async fn apply_deletes(
        &self,
        remote: &mut HashMap<String, Remote>,
        held: &mut HashMap<String, Held>,
        report: &mut MirrorReport,
        owned: &owned::Owned,
        missing_fixed: &[String],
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
                    modes::open_for_writes(&self.root, &self.local(&path));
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
                    let own_file = owned.files.contains(&id)
                        && self
                            .stat(split(&path).0)
                            .is_some_and(|parent| parent.kind == ItemKind::Folder);
                    let fixed = owned::Owned::within(missing_fixed, &path);
                    if team_folder || changed_there || unseen_children || own_file || fixed {
                        // Otterflo has something this folder hasn't seen: bring it back.
                        self.forget(held, &id)?;
                        continue;
                    }
                    if owned.files.contains(&id) {
                        // Its whole design went: the engine refuses to delete a design's own file
                        // alone, and the design's delete (next, deepest first) takes it along.
                        remote.remove(&id);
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
                    modes::open_for_writes(&self.root, &self.local(&item.path));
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

    /// Files and folders here that Otterflo doesn't have yet, shallowest first. With a workspace
    /// folder's rules, what they cover is left out, and so are files at the top.
    async fn send_up_new(
        &self,
        remote: &HashMap<String, Remote>,
        held: &mut HashMap<String, Held>,
        report: &mut MirrorReport,
        checker: Option<&Checker<'_, FolderLook>>,
        read_only: &HashMap<String, String>,
    ) -> Result<()> {
        let mut by_path: HashMap<String, Held> = held
            .values()
            .filter_map(|row| Some((row.local_path.as_deref()?.to_lowercase(), row.clone())))
            .collect();
        // The app's Favorites folder (links to starred files, on this Mac only), unless Otterflo
        // has a team folder of that name.
        let favorites = format!("/{FAVORITES_FOLDER}");
        let team_favorites = by_path.contains_key(&favorites.to_lowercase());
        let skip = |path: &str, is_folder: bool| match checker {
            Some(checker) => {
                (!is_folder && split(path).0 == "/")
                    || path.eq_ignore_ascii_case("/.otterflo")
                    || (!team_favorites && path.eq_ignore_ascii_case(&favorites))
                    || checker.skip(path, is_folder).is_some()
            }
            None => false,
        };
        let found = scan_with(
            &self.root,
            &mut report.skipped,
            &skip,
            self.engine.has_shared_items(),
        )?;
        let mut local: Vec<(String, Local)> = found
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
            if parent_path.eq_ignore_ascii_case(&format!("/{SHARED_FOLDER_NAME}")) {
                report.skipped.push(format!(
                    "{path}: only what others share with you goes in {SHARED_FOLDER_NAME}, so this stays here"
                ));
                continue;
            }
            if let Some(team) = modes::team_of(read_only, &path) {
                // Once per new folder, not for each thing in it, and once per kept file.
                let lower = path.to_lowercase();
                let listed = report.read_only.iter().any(|line| {
                    let listed = line.split(": ").next().unwrap_or_default().to_lowercase();
                    lower == listed || lower.starts_with(&format!("{listed}/"))
                });
                if !listed {
                    report
                        .read_only
                        .push(format!("{path}: {team} is read only for you"));
                }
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
        modes::open_for_writes(&self.root, &dest);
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
    pub async fn run(self: Arc<Self>, stop: watch::Receiver<bool>) -> Result<()> {
        self.run_with(stop, Arc::new(Quiet)).await
    }

    /// [`Mirror::run`], telling `listener` what changed here and when passes start and end.
    pub async fn run_with(
        self: Arc<Self>,
        mut stop: watch::Receiver<bool>,
        listener: Arc<dyn MirrorListener>,
    ) -> Result<()> {
        let (tx, mut rx) = mpsc::unbounded_channel::<()>();
        *self
            .nudge
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(tx.clone());
        let work = self.root.join(WORK_DIR);
        let root = self.root.clone();
        let watch_tx = tx.clone();
        let watch_listener = listener.clone();
        let mirror = self.clone();
        let mut watcher =
            notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
                if let Ok(event) = event
                    && event.paths.iter().any(|path| !path.starts_with(&work))
                {
                    let outside: Vec<&PathBuf> = event
                        .paths
                        .iter()
                        .filter(|path| !path.starts_with(&work))
                        .collect();
                    // A workspace folder skips changes no pass would sync (a build in a repo).
                    let rules = mirror.rules();
                    let unnamed = outside
                        .iter()
                        .any(|path| storage_path(&root, path).is_none());
                    let paths: Vec<String> = outside
                        .iter()
                        .filter_map(|path| storage_path(&root, path))
                        .filter(|path| {
                            rules
                                .as_ref()
                                .is_none_or(|rules| !skipped_by_name(rules, path))
                        })
                        .collect();
                    if !paths.is_empty() {
                        watch_listener.changed_here(&paths);
                    }
                    if rules.is_none() || unnamed || !paths.is_empty() {
                        let _ = watch_tx.send(());
                    }
                }
            })
            .map_err(|err| SyncError::local(format!("watching the folder: {err}")))?;
        watcher
            .watch(&self.root, RecursiveMode::Recursive)
            .map_err(|err| SyncError::local(format!("watching the folder: {err}")))?;
        let feed = start_feed(self.engine.clone(), Arc::new(Signal(tx, listener.clone())));
        let mut tick = tokio::time::interval(Duration::from_secs(30));
        tick.tick().await;
        self.logged_pass(listener.as_ref()).await;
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
            self.logged_pass(listener.as_ref()).await;
        }
        feed.stopped().await;
        drop(watcher);
        *self
            .nudge
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
        Ok(())
    }

    async fn logged_pass(&self, listener: &dyn MirrorListener) {
        listener.pass_started();
        let result = self.sync_once().await;
        match &result {
            Ok(report) if report.is_quiet() => tracing::debug!("in sync"),
            Ok(report) => tracing::info!(?report, "synced"),
            Err(err) => tracing::warn!(%err, "a sync pass failed; trying again later"),
        }
        listener.pass_ended(&result);
    }
}

struct Signal(mpsc::UnboundedSender<()>, Arc<dyn MirrorListener>);

impl ChangeListener for Signal {
    fn changes_available(&self) {
        let _ = self.0.send(());
    }

    fn feed_status(&self, status: FeedStatus) {
        tracing::debug!(?status, "change feed");
        self.1.feed_status(status);
    }
}

/// `.gitignore`, the one name the folder rules read.
const GITIGNORE: &str = ".gitignore";

/// What the folder rules see: this folder, plus the paths Otterflo has that aren't here yet.
pub(crate) struct FolderLook {
    root: PathBuf,
    /// Otterflo's paths, in lower case.
    known: HashSet<String>,
}

impl FolderLook {
    fn new(root: &Path, known: HashSet<String>) -> Self {
        Self {
            root: root.to_path_buf(),
            known,
        }
    }
}

impl Look for FolderLook {
    fn exists(&self, path: &str) -> bool {
        self.known.contains(&path.to_lowercase())
            || self
                .root
                .join(path.trim_start_matches('/'))
                .symlink_metadata()
                .is_ok()
    }

    fn gitignore(&self, folder: &str) -> Option<String> {
        let file = self
            .root
            .join(folder.trim_start_matches('/'))
            .join(GITIGNORE);
        let meta = file.metadata().ok()?;
        if !meta.is_file() || meta.len() > 1024 * 1024 {
            return None;
        }
        std::fs::read_to_string(file).ok()
    }
}

/// `/Marketing/plan.md` for `<root>/Marketing/plan.md`; none outside the root or not UTF-8.
/// Whether `from` and `to` differ only in letter case and open the same entry: a disk that
/// ignores case (APFS, as most Macs have it) sees one name where Otterflo renamed it.
fn same_entry(from: &Path, to: &Path) -> bool {
    let (Some(a), Some(b)) = (from.to_str(), to.to_str()) else {
        return false;
    };
    if a == b || a.to_lowercase() != b.to_lowercase() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        match (from.symlink_metadata(), to.symlink_metadata()) {
            (Ok(x), Ok(y)) => x.dev() == y.dev() && x.ino() == y.ino(),
            _ => false,
        }
    }
    #[cfg(not(unix))]
    {
        false
    }
}

/// Renames `from` to `to`. A rename only in letter case on a disk that ignores case goes in two
/// steps, through a hidden name beside it, so the new spelling is what the folder shows; a
/// second step that fails puts the old name back.
fn rename_entry(from: &Path, to: &Path) -> std::io::Result<()> {
    if !same_entry(from, to) {
        return std::fs::rename(from, to);
    }
    let name = to
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let temp = from.with_file_name(format!(".{name}.otterflo-case-{}", std::process::id()));
    std::fs::rename(from, &temp)?;
    std::fs::rename(&temp, to).inspect_err(|_| {
        let _ = std::fs::rename(&temp, from);
    })
}

fn storage_path(root: &Path, path: &Path) -> Option<String> {
    let inside = path.strip_prefix(root).ok()?;
    let parts: Vec<&str> = inside
        .components()
        .map(|part| part.as_os_str().to_str())
        .collect::<Option<_>>()?;
    if parts.is_empty() {
        return None;
    }
    crate::names::storage_top_path(&format!("/{}", parts.join("/")))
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

/// Whether `path` is `folder` or inside it, without regard to case.
fn inside(path: &str, folder: &str) -> bool {
    let path = path.to_lowercase();
    let folder = folder.trim_end_matches('/').to_lowercase();
    !folder.is_empty()
        && (path == folder
            || path
                .strip_prefix(folder.as_str())
                .is_some_and(|rest| rest.starts_with('/')))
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
#[cfg(test)]
fn scan(root: &Path, skipped: &mut Vec<String>) -> Result<HashMap<String, Local>> {
    scan_with(root, skipped, &|_, _| false, false)
}

/// [`scan`], also leaving out what `skip` says (a folder's whole contents with it). With
/// `shared_view`, a `Shared with you` at the top is Otterflo's own Shared with you (`/Shared with
/// you/…`, [`Mirror::in_shared_view`]), which syncs.
fn scan_with(
    root: &Path,
    skipped: &mut Vec<String>,
    skip: &dyn Fn(&str, bool) -> bool,
    shared_view: bool,
) -> Result<HashMap<String, Local>> {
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
            // At the top, a team folder by its storage name (`Favorites (team)` is the team
            // `Favorites`); Otterflo's own folders there (`Favorites`) are never synced.
            let path = if prefix.is_empty()
                && shared_view
                && name.eq_ignore_ascii_case(SHARED_FOLDER_NAME)
            {
                format!("/{name}")
            } else if prefix.is_empty() {
                match crate::names::storage_top_name(&name) {
                    Some(top) => format!("/{top}"),
                    None => continue,
                }
            } else {
                format!("{prefix}/{name}")
            };
            if is_never_synced_name(&name) || is_never_synced(&path) {
                continue;
            }
            let Some(local) = stat(&entry.path()) else {
                skipped.push(format!("{path}: not a file or folder (a link?)"));
                continue;
            };
            if skip(&path, local.kind == ItemKind::Folder) {
                continue;
            }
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
    fn a_team_named_like_otterflos_own_folders_is_its_suffixed_folder_here() {
        let root = crate::test_dir().join(format!(
            "otterflo-sync-kept-{}",
            uuid::Uuid::new_v4().simple()
        ));
        // The team "Favorites" shows as "Favorites (team)"; "Favorites" itself is Otterflo's
        // links folder, which never syncs.
        for dir in ["Favorites (team)/notes", "Favorites", "Marketing"] {
            std::fs::create_dir_all(root.join(dir)).unwrap();
        }
        std::fs::write(root.join("Favorites (team)/notes/plan.md"), b"x").unwrap();
        std::fs::write(root.join("Favorites/link.md"), b"x").unwrap();
        let mut skipped = Vec::new();
        let found = scan(&root, &mut skipped).unwrap();
        let mut paths: Vec<&str> = found.keys().map(String::as_str).collect();
        paths.sort();
        assert_eq!(
            paths,
            [
                "/Favorites",
                "/Favorites/notes",
                "/Favorites/notes/plan.md",
                "/Marketing"
            ]
        );
        assert_eq!(
            storage_path(&root, &root.join("Favorites (team)/notes/plan.md")).as_deref(),
            Some("/Favorites/notes/plan.md")
        );
        assert_eq!(storage_path(&root, &root.join("Favorites/link.md")), None);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_rename_only_in_letter_case_takes_on_any_disk() {
        let root = crate::test_dir().join(format!(
            "otterflo-sync-case-{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(root.join("Marketing/tasks")).unwrap();
        std::fs::write(root.join("Marketing/tasks/MKT-1 Plan.md"), b"x").unwrap();
        let (from, to) = (root.join("Marketing/tasks"), root.join("Marketing/Tasks"));
        rename_entry(&from, &to).unwrap();
        let names: Vec<String> = std::fs::read_dir(root.join("Marketing"))
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, ["Tasks"]);
        assert!(root.join("Marketing/Tasks/MKT-1 Plan.md").is_file());
        // Two different names are never the same entry.
        assert!(!same_entry(
            &root.join("Marketing/Tasks"),
            &root.join("Marketing/Todo")
        ));
        std::fs::remove_dir_all(root).unwrap();
    }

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
