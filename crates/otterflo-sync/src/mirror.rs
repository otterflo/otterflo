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
//!
//! Names here can differ from Otterflo's (`local_names.rs`): on Windows, what it can't hold is
//! swapped for a look-alike ([`NameRules`]), and on a disk that ignores case, something that
//! differs from its neighbor here only in letter case gets ` (2)` ([`MirrorReport::renamed_here`]).
//! Every path here goes through [`Mirror::local_path`] and [`Mirror::storage_path_of`].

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
use crate::local_names::{LOCAL_NAMES_FILE, LocalNames, NameRules, TopFolders, numbered_name};
use crate::marks;
use crate::model::{ItemChanges, ItemKind, ItemVersion, SyncConflict};
use crate::never_synced::{
    FAVORITES_FOLDER, is_never_synced, is_never_synced_name, is_private_name,
};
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
    /// Things this pass named differently here than in Otterflo, because another one in that
    /// folder differs from it only in letter case and the disk ignores case: (storage path, path
    /// relative to the folder), such as `("/Marketing/plan.md", "Marketing/plan (2).md")`. Both
    /// files stay, and the renamed one still syncs with its own file in Otterflo. Tell the person:
    /// "plan.md is “plan (2).md” on this computer: another file in that folder differs only in
    /// capital letters."
    pub renamed_here: Vec<(String, String)>,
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
            && self.renamed_here.is_empty()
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
    /// Absolute, never a `\\?\` path: Rust adds that itself for long paths on Windows, and the
    /// watcher reports paths under the root as given.
    root: PathBuf,
    /// The root with links resolved, as some watchers report it (`/private/var` for `/var`).
    real_root: PathBuf,
    /// The rules for names here and the aliases of names that clash only in case.
    names: std::sync::Mutex<LocalNames>,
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
    /// Names follow this computer's rules ([`NameRules::for_this_os`]).
    pub fn new(engine: Arc<Engine>, root: &Path) -> Result<Self> {
        let root = std::path::absolute(without_verbatim(root))?;
        let work = root.join(WORK_DIR);
        std::fs::create_dir_all(work.join("tmp"))?;
        let names = LocalNames::load(
            &work.join(LOCAL_NAMES_FILE),
            NameRules::for_this_os(),
            disk_ignores_case(&work),
        )?;
        let real_root = std::fs::canonicalize(&root)
            .map(|real| without_verbatim(&real))
            .unwrap_or_else(|_| root.clone());
        let mirror = Self {
            engine,
            root,
            real_root,
            names: std::sync::Mutex::new(names),
            pass: tokio::sync::Mutex::new(()),
            rules: std::sync::Mutex::new(None),
            nudge: std::sync::Mutex::new(None),
            closed: std::sync::Mutex::new(HashSet::new()),
            locked: std::sync::Mutex::new(HashSet::new()),
        };
        mirror.refresh_top();
        Ok(mirror)
    }

    /// The same mirror with other rules for names: [`NameRules::Windows`] to try Windows' on
    /// any computer.
    pub fn with_name_rules(self, rules: NameRules) -> Self {
        self.names().set_rules(rules);
        self
    }

    pub fn name_rules(&self) -> NameRules {
        self.names().rules()
    }

    /// Whether this folder's disk ignores letter case (Windows, and most Macs), found once when
    /// the mirror starts. Only then do things that differ only in case get aliases.
    pub fn ignores_case(&self) -> bool {
        self.names().ignores_case()
    }

    fn names(&self) -> std::sync::MutexGuard<'_, LocalNames> {
        self.names
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Where a storage path (`/Marketing/a:b.md`) is in this folder: its name here by the rules
    /// (`Marketing\a꞉b.md` on Windows) and any alias (`plan (2).md`). For repo folders, links
    /// to files and labels of Claude Code's edits.
    pub fn local_path(&self, storage_path: &str) -> PathBuf {
        self.local(storage_path)
    }

    /// The storage path of a file or folder in this folder, [`Mirror::local_path`] read back.
    /// `None` outside the folder, for the folder itself, or for a name that isn't UTF-8.
    pub fn storage_path_of(&self, local: &Path) -> Option<String> {
        let inside = self.inside(local)?;
        let parts: Vec<&str> = inside
            .components()
            .map(|part| match part {
                std::path::Component::Normal(name) => name.to_str(),
                _ => None,
            })
            .collect::<Option<_>>()?;
        self.names().storage_path(&parts)
    }

    /// `local` relative to the folder, whichever way the root is spelled.
    fn inside(&self, local: &Path) -> Option<PathBuf> {
        let local = without_verbatim(local);
        local
            .strip_prefix(&self.root)
            .or_else(|_| local.strip_prefix(&self.real_root))
            .ok()
            .map(Path::to_path_buf)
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

    /// Where a storage path is in this folder ([`Mirror::local_path`]).
    fn local(&self, path: &str) -> PathBuf {
        let relative = self.names().local_relative(path);
        self.at(&relative)
    }

    /// The folder's root joined with a `/` separated relative path, one name at a time.
    fn at(&self, relative: &str) -> PathBuf {
        let mut local = self.root.clone();
        local.extend(relative.split('/').filter(|part| !part.is_empty()));
        local
    }

    /// Where the mirror creates or moves `path` here (a download, a new folder, a move, a "Keep
    /// both" copy). On a disk that ignores case, a different entry already answering to that name
    /// (`Plan.md` for `plan.md`), or another item's alias, is a clash: `path` gets the first
    /// `<name> (<n>).<ext>` that clashes with nothing here or in Otterflo's folder, kept as its
    /// alias and listed in [`MirrorReport::renamed_here`]. What is already here keeps its name, and
    /// nothing is overwritten. `moving` is the entry being moved there, which is no clash with
    /// itself (a rename only in case).
    fn place(
        &self,
        path: &str,
        moving: Option<&Path>,
        remote: &HashMap<String, Remote>,
        report: &mut MirrorReport,
    ) -> PathBuf {
        let target = self.local(path);
        let mut names = self.names();
        if !names.ignores_case() || names.alias_of(path).is_some() {
            return target;
        }
        let relative = names.local_relative(path);
        let other_alias = names
            .aliased_to(&relative)
            .is_some_and(|owner| owner != path);
        if !other_alias && !clashes_on_disk(&target, moving, &names) {
            return target;
        }
        let (parent, name) = match relative.rsplit_once('/') {
            Some((parent, name)) => (parent.to_string(), name.to_string()),
            None => (String::new(), relative.clone()),
        };
        // What Otterflo's other items in that folder are called here, so none of them is taken.
        let storage_parent = split(path).0;
        let siblings: HashSet<String> = remote
            .values()
            .filter(|item| item.path != path && split(&item.path).0 == storage_parent)
            .map(|item| names.fold(&names.local_relative(&item.path)))
            .collect();
        for n in 2.. {
            let numbered = numbered_name(&name, n, names.rules());
            let candidate = match parent.as_str() {
                "" => numbered,
                parent => format!("{parent}/{numbered}"),
            };
            let local = self.at(&candidate);
            if local.symlink_metadata().is_ok()
                || names.aliased_to(&candidate).is_some()
                || siblings.contains(&names.fold(&candidate))
            {
                continue;
            }
            names.set_alias(path, &candidate);
            self.save_names(&names);
            tracing::info!(%path, here = %candidate, "named differently here: another differs only in case");
            report.renamed_here.push((path.to_string(), candidate));
            return local;
        }
        target
    }

    fn save_names(&self, names: &LocalNames) {
        if let Err(error) = names.save(&self.root.join(WORK_DIR).join(LOCAL_NAMES_FILE)) {
            tracing::warn!(%error, "couldn't keep the names here");
        }
    }

    /// The end of a pass: aliases whose item is gone from Otterflo go (one deleted here was
    /// deleted there by the pass).
    fn drop_stale_aliases(&self) -> Result<()> {
        if self.names().aliases().is_empty() {
            return Ok(());
        }
        let items = self.engine.state().all_items()?;
        let paths: HashSet<String> = paths_of(&items).into_values().collect();
        let mut names = self.names();
        if names.retain(|path| paths.contains(path)) {
            self.save_names(&names);
        }
        Ok(())
    }

    /// Whether a team folder (not Shared with you) is named `Shared with you`, from before the
    /// name was kept ([`TopFolders::team_named_shared`]).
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

    /// Reads the top of this folder again from the engine's state ([`TopFolders`]): whether
    /// something is shared with this person, and whether a team folder still has the name
    /// `Shared with you`. After each refresh, so every path in a pass agrees.
    fn refresh_top(&self) {
        let top = TopFolders {
            shared_view: self.engine.has_shared_items(),
            team_named_shared: self.has_team_named_shared(),
        };
        self.names().set_top(top);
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
        self.refresh_top();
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
            // Modes work on the folder as it is here: team folders (and items shared with the
            // person) by their names here, and what the rules leave out read back to storage paths.
            let names = self.names().clone();
            let teams: Vec<(String, modes::Want)> = teams
                .into_iter()
                .map(|(team, want)| (format!("/{}", names.local_relative(&team)), want))
                .collect();
            let skip_here = |local: &str, is_folder: bool| {
                let parts: Vec<&str> = local.split('/').filter(|p| !p.is_empty()).collect();
                names
                    .storage_path(&parts)
                    .is_some_and(|path| skip(&path, is_folder))
            };
            modes::apply_at(&teams, &skip_here, &|team| self.at(team));
            self.keep_owned(&owned, &held);
        }
        self.drop_stale_aliases()?;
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
            "{copy}: {team} is read only for you, so your change to {} stayed on this computer as {}.",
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
        let names = self.names().clone();
        let by_path = ByPath::new(held.values(), &names);
        let mut ignored = Vec::new();
        let skip = |path: &str, is_folder: bool| checker.skip(path, is_folder).is_some();
        let found = scan_with(&self.root, team, &names, &mut ignored, &skip)?;
        let left_alone = |path: &str| {
            let lower = path.to_lowercase();
            skipped
                .iter()
                .any(|s| lower == *s || lower.starts_with(&format!("{s}/")))
        };
        let mut waiting = 0;
        for (path, local) in &found {
            if left_alone(path) {
                continue;
            }
            match by_path.get(path) {
                None => waiting += 1,
                Some(row) if row.kind == ItemKind::File && changed(row, local) => waiting += 1,
                Some(_) => {}
            }
        }
        let found: HashSet<String> = found.keys().map(|path| by_path.here(path)).collect();
        waiting += held
            .values()
            .filter_map(|row| row.local_path.as_deref())
            .filter(|path| {
                inside(path, team)
                    && !path.eq_ignore_ascii_case(team)
                    && !found.contains(&by_path.here(path))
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
            let checker = Checker::new(rules, self.folder_look(known.clone()));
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

        let checker = Checker::new(rules, self.folder_look(known));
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
                let to = self.place(&item.path, Some(&from), remote, report);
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
                    self.rebase_names(&held_path, &item.path);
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
                        self.upload_edit(item, &row, &path, local, held, remote, report)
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
            // In byte order, so of two that differ only in case, the first keeps its name.
            self.place(&item.path, None, remote, report);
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
        let names = self.names().clone();
        let mut by_path = ByPath::new(held.values(), &names);
        // The app's Favorites folder (links to starred files, on this computer only), unless
        // Otterflo has a team folder of that name.
        let favorites = format!("/{FAVORITES_FOLDER}");
        let team_favorites = held.values().any(|row| {
            row.local_path
                .as_deref()
                .is_some_and(|path| path.eq_ignore_ascii_case(&favorites))
        });
        let skip = |path: &str, is_folder: bool| match checker {
            Some(checker) => {
                (!is_folder && split(path).0 == "/")
                    || path.eq_ignore_ascii_case("/.otterflo")
                    || (!team_favorites && path.eq_ignore_ascii_case(&favorites))
                    || checker.skip(path, is_folder).is_some()
            }
            None => false,
        };
        let found = scan_with(&self.root, "", &names, &mut report.skipped, &skip)?;
        let mut local: Vec<(String, Local)> = found
            .into_iter()
            .filter(|(path, _)| by_path.get(path).is_none())
            .collect();
        local.sort_by(|a, b| (depth(&a.0), &a.0).cmp(&(depth(&b.0), &b.0)));
        let mut done: HashSet<String> = HashSet::new();
        for (path, entry) in local {
            if done.contains(&by_path.here(&path)) {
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
                .get(parent_path)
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
                        by_path.insert(&path, row.clone());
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
                        done.insert(by_path.here(&copy));
                    }
                })
            };
            match result {
                Ok(()) => {}
                Err(SyncError::NeverSynced { .. }) if is_private_name(name) => {
                    report.skipped.push(format!(
                        "{path}: its name says it holds keys, so it stays on this computer"
                    ));
                }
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
        by_path: &mut ByPath,
        report: &mut MirrorReport,
    ) -> Result<Option<String>> {
        let file = self.local(path);
        let outcome = self
            .engine
            .create_item(parent, name, ItemKind::File, Some(&file), None, None)
            .await?;
        let Some(conflict) = outcome.conflict else {
            let row = file_row(&outcome.item.id, path, &outcome.item, before);
            by_path.insert(path, row.clone());
            self.keep(held, row)?;
            report.uploaded.push(path.to_string());
            return Ok(None);
        };
        // This content became the copy: move the file to the copy's name, then bring down
        // Otterflo's file at the path.
        let copy_path = outcome.item.path.clone();
        std::fs::rename(&file, self.place(&copy_path, None, remote, report))?;
        let after = self.stat(&copy_path).unwrap_or(before);
        let row = file_row(&outcome.item.id, &copy_path, &outcome.item, after);
        by_path.insert(&copy_path, row.clone());
        self.keep(held, row)?;
        report.uploaded.push(copy_path.clone());
        if let Some(existing) = remote
            .get(&conflict.item_id)
            .cloned()
            .or_else(|| self.remote_from_state(&conflict.item_id))
        {
            self.download(&existing, path, held).await?;
            if let Some(row) = held.get(&existing.id) {
                by_path.insert(path, row.clone());
            }
            report.downloaded.push(path.to_string());
        }
        report.conflicts.push(conflict);
        Ok(Some(copy_path))
    }

    /// A file changed here: commit it against the version this folder had.
    #[allow(clippy::too_many_arguments)]
    async fn upload_edit(
        &self,
        item: &Remote,
        row: &Held,
        path: &str,
        before: Local,
        held: &mut HashMap<String, Held>,
        remote: &HashMap<String, Remote>,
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
        std::fs::rename(&file, self.place(&copy_path, None, remote, report))?;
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
        self.rebase_names(from, to);
        Ok(())
    }

    /// After something moved from `from` to `to`: the aliases in it move along, its own goes.
    fn rebase_names(&self, from: &str, to: &str) {
        let mut names = self.names();
        if names.rebase(from, to) {
            self.save_names(&names);
        }
    }

    fn folder_look(&self, known: HashSet<String>) -> FolderLook {
        FolderLook {
            root: self.root.clone(),
            names: self.names().clone(),
            known,
        }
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
        let watch_tx = tx.clone();
        let watch_listener = listener.clone();
        let mirror = self.clone();
        let mut watcher =
            notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
                let in_work = |path: &PathBuf| {
                    mirror
                        .inside(path)
                        .is_some_and(|inside| inside.starts_with(WORK_DIR))
                };
                if let Ok(event) = event
                    && event.paths.iter().any(|path| !in_work(path))
                {
                    let outside: Vec<&PathBuf> =
                        event.paths.iter().filter(|path| !in_work(path)).collect();
                    // A workspace folder skips changes no pass would sync (a build in a repo).
                    let rules = mirror.rules();
                    let unnamed = outside
                        .iter()
                        .any(|path| mirror.storage_path_of(path).is_none());
                    let paths: Vec<String> = outside
                        .iter()
                        .filter_map(|path| mirror.storage_path_of(path))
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
    /// The names here, to find a storage path in this folder.
    names: LocalNames,
    /// Otterflo's paths, in lower case.
    known: HashSet<String>,
}

impl FolderLook {
    fn local(&self, path: &str) -> PathBuf {
        let mut local = self.root.clone();
        local.extend(
            self.names
                .local_relative(path)
                .split('/')
                .filter(|part| !part.is_empty()),
        );
        local
    }
}

impl Look for FolderLook {
    fn exists(&self, path: &str) -> bool {
        self.known.contains(&path.to_lowercase()) || self.local(path).symlink_metadata().is_ok()
    }

    fn gitignore(&self, folder: &str) -> Option<String> {
        let file = self.local(folder).join(GITIGNORE);
        let meta = file.metadata().ok()?;
        if !meta.is_file() || meta.len() > 1024 * 1024 {
            return None;
        }
        std::fs::read_to_string(file).ok()
    }
}

/// Whether `from` and `to` differ only in letter case and open the same entry: a disk that
/// ignores case (APFS, as most Macs have it, and Windows) sees one name where Otterflo renamed it.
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
        // Windows spells both as the entry on disk.
        match (std::fs::canonicalize(from), std::fs::canonicalize(to)) {
            (Ok(x), Ok(y)) => x == y,
            _ => false,
        }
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

/// Held rows by their path: exactly first, then by where they are here, compared as the disk
/// compares names (a rename here only in case is the same item, while a file beside an aliased
/// one, `plan.md` beside `Plan (2).md`, is not).
struct ByPath {
    exact: HashMap<String, Held>,
    folded: HashMap<String, Held>,
    names: LocalNames,
}

impl ByPath {
    fn new<'h>(rows: impl Iterator<Item = &'h Held>, names: &LocalNames) -> Self {
        let mut by_path = Self {
            exact: HashMap::new(),
            folded: HashMap::new(),
            names: names.clone(),
        };
        for row in rows {
            if let Some(path) = row.local_path.clone() {
                by_path.insert(&path, row.clone());
            }
        }
        by_path
    }

    fn insert(&mut self, path: &str, row: Held) {
        self.folded.insert(self.here(path), row.clone());
        self.exact.insert(path.to_string(), row);
    }

    fn get(&self, path: &str) -> Option<&Held> {
        self.exact
            .get(path)
            .or_else(|| self.folded.get(&self.here(path)))
    }

    /// Where a storage path is here, as the disk compares names.
    fn here(&self, path: &str) -> String {
        self.names.fold(&self.names.local_relative(path))
    }
}

/// `C:\a` for `\\?\C:\a`, and `\\server\share` for `\\?\UNC\server\share`: the paths
/// Windows' canonical forms give, as the folder's root and the watcher spell them.
fn without_verbatim(path: &Path) -> PathBuf {
    let Some(text) = path.to_str() else {
        return path.to_path_buf();
    };
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{rest}"));
    }
    match text.strip_prefix(r"\\?\") {
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => PathBuf::from(rest),
        _ => path.to_path_buf(),
    }
}

/// Whether the disk holding `work` (the mirror's own folder) ignores letter case: a probe made
/// there answers to its name in other letters. When that can't be told, it does, so names that
/// differ only in case are kept apart either way.
fn disk_ignores_case(work: &Path) -> bool {
    let name = format!("Case-Probe-{}", uuid::Uuid::new_v4().simple());
    let probe = work.join(&name);
    if std::fs::write(&probe, b"").is_err() {
        return true;
    }
    let ignores = work.join(name.to_lowercase()).symlink_metadata().is_ok();
    let _ = std::fs::remove_file(&probe);
    ignores
}

/// Whether making `target` here would meet a different entry: on a disk that ignores case,
/// something answers to its name, and no entry in its folder has exactly that name (so it is
/// `Plan.md` answering for `plan.md`). The folder's listing decides, not `exists()`. `moving`
/// answering for itself (a rename only in case) is no clash.
fn clashes_on_disk(target: &Path, moving: Option<&Path>, names: &LocalNames) -> bool {
    if target.symlink_metadata().is_err() {
        return false;
    }
    let (Some(parent), Some(name)) = (target.parent(), target.file_name()) else {
        return false;
    };
    let Ok(entries) = std::fs::read_dir(parent) else {
        return true;
    };
    if entries.flatten().any(|entry| entry.file_name() == name) {
        return false;
    }
    let itself = moving.is_some_and(|from| {
        from.parent() == Some(parent)
            && match (from.file_name().and_then(|n| n.to_str()), name.to_str()) {
                (Some(from), Some(to)) => names.fold(from) == names.fold(to),
                _ => false,
            }
    });
    !itself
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

/// A file or a folder here, never followed through a link: symbolic links, and on Windows
/// junctions too (Rust reports both as links, neither a file nor a folder), are left alone.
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
    let names = LocalNames::new(NameRules::Plain, false);
    scan_with(root, "", &names, skipped, &|_, _| false)
}

/// [`scan`] from the folder at storage path `from` (`""` for all of it), with the names here
/// read back through `names`, also leaving out what `skip` says (a folder's whole contents with
/// it).
fn scan_with(
    root: &Path,
    from: &str,
    names: &LocalNames,
    skipped: &mut Vec<String>,
    skip: &dyn Fn(&str, bool) -> bool,
) -> Result<HashMap<String, Local>> {
    let mut found = HashMap::new();
    let from = from.trim_end_matches('/').to_string();
    let local_from = names.local_relative(&from);
    let mut start = root.to_path_buf();
    start.extend(local_from.split('/').filter(|part| !part.is_empty()));
    // (folder here, its storage path, its path here relative to the root)
    let mut pending = vec![(start, from, local_from)];
    while let Some((dir, prefix, local_prefix)) = pending.pop() {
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
            if local_prefix.is_empty() && name == WORK_DIR {
                continue;
            }
            let local_path = match local_prefix.as_str() {
                "" => name.clone(),
                parent => format!("{parent}/{name}"),
            };
            // Never-synced names compare as they are here (`desktop.ini`, `.DS_Store`). At the
            // top, a team folder by its storage name (`Favorites (team)` is the team
            // `Favorites`); Otterflo's own folders there (`Favorites`) are never synced.
            let Some(path) = names.storage_child(&prefix, &local_path, &name) else {
                continue;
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
                pending.push((entry.path(), path.clone(), local_path));
            }
            found.insert(path, local);
        }
    }
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::EngineConfig;
    use crate::model::{Node, NodeKind};
    use crate::token::{Credentials, CredentialsError, StorageToken, TokenRequest};

    struct Offline;

    #[async_trait::async_trait]
    impl Credentials for Offline {
        async fn storage_token(
            &self,
            _: TokenRequest,
        ) -> std::result::Result<StorageToken, CredentialsError> {
            Err(CredentialsError::Failed {
                message: "offline".into(),
            })
        }

        async fn move_ticket(
            &self,
            _: String,
            _: String,
        ) -> std::result::Result<String, CredentialsError> {
            Err(CredentialsError::Failed {
                message: "offline".into(),
            })
        }
    }

    fn temp_root(name: &str) -> PathBuf {
        crate::test_dir().join(format!("{name}-{}", uuid::Uuid::new_v4().simple()))
    }

    /// A mirror of a drive that never reaches a server, holding `nodes`.
    fn offline_mirror(root: &Path, nodes: &[Node]) -> Mirror {
        let engine = Engine::open(
            EngineConfig {
                workspace_id: "ws-1".into(),
                state_dir: Mirror::state_dir_for(root).to_string_lossy().into_owned(),
                temp_dir: None,
                device_name: Some("Alex's Mac".into()),
                cache_max_bytes: None,
                display_name: Some("Acme".into()),
            },
            Arc::new(Offline),
        )
        .unwrap();
        engine.state().replace_all(nodes).unwrap();
        Mirror::new(engine, root).unwrap()
    }

    fn node(id: &str, parent: Option<&str>, kind: NodeKind, path: &str) -> Node {
        Node {
            id: id.into(),
            parent_id: parent.map(str::to_string),
            root_id: "team".into(),
            kind,
            name: path.rsplit('/').next().unwrap_or_default().into(),
            path: path.into(),
            size: (kind == NodeKind::File).then_some(1),
            version: (kind == NodeKind::File).then_some(1),
            media_type: None,
            content_hash: None,
            created_at: None,
            updated_at: None,
            updated_by: None,
        }
    }

    fn remote(nodes: &[Node]) -> HashMap<String, Remote> {
        nodes
            .iter()
            .map(|node| {
                let kind = match node.kind {
                    NodeKind::Folder => ItemKind::Folder,
                    _ => ItemKind::File,
                };
                let item = Remote {
                    id: node.id.clone(),
                    parent_id: node.parent_id.clone(),
                    path: node.path.clone(),
                    kind,
                    version: node.version,
                    hash: None,
                };
                (node.id.clone(), item)
            })
            .collect()
    }

    fn names_in(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn windows_names_read_back_to_storage_paths() {
        let root = temp_root("windows-names");
        let mirror = offline_mirror(&root, &[]).with_name_rules(NameRules::Windows);
        assert_eq!(mirror.name_rules(), NameRules::Windows);
        assert_eq!(
            mirror.local_path("/Team/a:b.md"),
            root.join("Team").join("a\u{A789}b.md")
        );
        assert_eq!(
            mirror.local_path("/Team/Q3?/CON.txt"),
            root.join("Team").join("Q3\u{FE56}").join("\u{FF23}ON.txt")
        );
        std::fs::create_dir_all(root.join("Team").join("Q3\u{FE56}")).unwrap();
        std::fs::write(root.join("Team").join("a\u{A789}b.md"), b"x").unwrap();
        std::fs::write(root.join("Team/Q3\u{FE56}/\u{FF23}ON.txt"), b"x").unwrap();
        std::fs::write(root.join("Team").join("notes\u{2024}"), b"x").unwrap();

        let names = mirror.names().clone();
        let mut skipped = Vec::new();
        let found = scan_with(&root, "", &names, &mut skipped, &|_, _| false).unwrap();
        let mut paths: Vec<&str> = found.keys().map(String::as_str).collect();
        paths.sort();
        assert_eq!(
            paths,
            [
                "/Team",
                "/Team/Q3?",
                "/Team/Q3?/CON.txt",
                "/Team/a:b.md",
                "/Team/notes."
            ]
        );
        assert!(skipped.is_empty(), "{skipped:?}");
        // From one team folder, as a team folder that is leaving is scanned.
        let team = scan_with(&root, "/Team/Q3?", &names, &mut skipped, &|_, _| false).unwrap();
        assert_eq!(team.keys().collect::<Vec<_>>(), ["/Team/Q3?/CON.txt"]);

        assert_eq!(
            mirror
                .storage_path_of(&root.join("Team").join("a\u{A789}b.md"))
                .as_deref(),
            Some("/Team/a:b.md")
        );
        assert_eq!(
            mirror
                .storage_path_of(&root.join("Team/Q3\u{FE56}/\u{FF23}ON.txt"))
                .as_deref(),
            Some("/Team/Q3?/CON.txt")
        );
        assert_eq!(mirror.storage_path_of(&root), None);
        assert_eq!(mirror.storage_path_of(Path::new("/elsewhere/a.md")), None);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_clash_only_in_case_keeps_both_files() {
        let root = temp_root("case-clash");
        let nodes = [
            node("team", None, NodeKind::Folder, "/Team"),
            node("upper", Some("team"), NodeKind::File, "/Team/Plan.md"),
            node("lower", Some("team"), NodeKind::File, "/Team/plan.md"),
            node("two", Some("team"), NodeKind::File, "/Team/plan (2).md"),
            node("docs", Some("team"), NodeKind::Folder, "/Team/docs"),
            node("Docs", Some("team"), NodeKind::Folder, "/Team/Docs"),
            node("inner", Some("docs"), NodeKind::File, "/Team/docs/a.md"),
        ];
        let mirror = offline_mirror(&root, &nodes);
        if !mirror.ignores_case() {
            println!("this disk tells case apart: nothing clashes here, so nothing to test");
            let _ = std::fs::remove_dir_all(root);
            return;
        }
        let remote = remote(&nodes);
        let mut report = MirrorReport::default();
        std::fs::create_dir_all(root.join("Team")).unwrap();

        // As a pass brings them down, in byte order: the first keeps its name.
        let upper = mirror.place("/Team/Plan.md", None, &remote, &mut report);
        assert_eq!(upper, root.join("Team/Plan.md"));
        std::fs::write(&upper, b"upper").unwrap();
        let lower = mirror.place("/Team/plan.md", None, &remote, &mut report);
        // `plan (2).md` is another file's name in Otterflo, so not that one.
        assert_eq!(lower, root.join("Team/plan (3).md"));
        std::fs::write(&lower, b"lower").unwrap();
        let two = mirror.place("/Team/plan (2).md", None, &remote, &mut report);
        assert_eq!(two, root.join("Team/plan (2).md"));
        std::fs::write(&two, b"two").unwrap();
        // Placing again changes nothing.
        assert_eq!(
            mirror.place("/Team/plan.md", None, &remote, &mut report),
            lower
        );

        let big = mirror.place("/Team/Docs", None, &remote, &mut report);
        std::fs::create_dir_all(&big).unwrap();
        let small = mirror.place("/Team/docs", None, &remote, &mut report);
        assert_eq!(small, root.join("Team/docs (2)"));
        std::fs::create_dir_all(&small).unwrap();
        std::fs::write(mirror.local_path("/Team/docs/a.md"), b"inner").unwrap();

        assert_eq!(
            report.renamed_here,
            [
                ("/Team/plan.md".to_string(), "Team/plan (3).md".to_string()),
                ("/Team/docs".to_string(), "Team/docs (2)".to_string()),
            ]
        );
        assert_eq!(
            names_in(&root.join("Team")),
            ["Docs", "Plan.md", "docs (2)", "plan (2).md", "plan (3).md"]
        );
        assert_eq!(std::fs::read(root.join("Team/Plan.md")).unwrap(), b"upper");
        assert_eq!(
            std::fs::read(root.join("Team/plan (3).md")).unwrap(),
            b"lower"
        );
        assert_eq!(
            std::fs::read(root.join("Team/docs (2)/a.md")).unwrap(),
            b"inner"
        );

        // Each reads back to its own item.
        let names = mirror.names().clone();
        let mut skipped = Vec::new();
        let found = scan_with(&root, "", &names, &mut skipped, &|_, _| false).unwrap();
        let mut paths: Vec<&str> = found.keys().map(String::as_str).collect();
        paths.sort();
        assert_eq!(
            paths,
            [
                "/Team",
                "/Team/Docs",
                "/Team/Plan.md",
                "/Team/docs",
                "/Team/docs/a.md",
                "/Team/plan (2).md",
                "/Team/plan.md"
            ]
        );
        assert_eq!(
            mirror
                .storage_path_of(&root.join("Team/plan (3).md"))
                .as_deref(),
            Some("/Team/plan.md")
        );
        assert_eq!(
            mirror
                .storage_path_of(&root.join("Team/docs (2)/a.md"))
                .as_deref(),
            Some("/Team/docs/a.md")
        );

        // A rename only in case is no clash with itself.
        let from = root.join("Team/Plan.md");
        assert_eq!(
            mirror.place("/Team/PLAN.md", Some(&from), &remote, &mut report),
            root.join("Team/PLAN.md")
        );

        // The aliases are kept for the next start, and go with their items.
        drop(mirror);
        let again = offline_mirror(&root, &nodes);
        assert_eq!(
            again.local_path("/Team/plan.md"),
            root.join("Team/plan (3).md")
        );
        let left: Vec<Node> = nodes
            .iter()
            .filter(|node| node.id != "lower")
            .cloned()
            .collect();
        again.engine.state().replace_all(&left).unwrap();
        again.drop_stale_aliases().unwrap();
        assert_eq!(again.local_path("/Team/plan.md"), root.join("Team/plan.md"));
        assert_eq!(
            again.local_path("/Team/docs/a.md"),
            root.join("Team/docs (2)/a.md")
        );
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_move_takes_its_aliases_along() {
        let root = temp_root("case-move");
        let mirror = offline_mirror(&root, &[]);
        {
            let mut names = mirror.names();
            names.set_alias("/Team/docs", "Team/docs (2)");
            names.set_alias("/Team/docs/x.md", "Team/docs (2)/x (2).md");
        }
        mirror.rebase_names("/Team/docs", "/Sales/docs");
        assert_eq!(
            mirror.local_path("/Sales/docs/x.md"),
            root.join("Sales/docs/x (2).md")
        );
        assert_eq!(mirror.local_path("/Team/docs"), root.join("Team/docs"));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn paths_over_260_characters_make_and_scan() {
        let root = temp_root("long");
        let mirror = offline_mirror(&root, &[]).with_name_rules(NameRules::Windows);
        let deep = format!(
            "/Team/{}/{}/{}: notes.md",
            "a".repeat(100),
            "b".repeat(100),
            "c".repeat(60)
        );
        let local = mirror.local_path(&deep);
        assert!(local.as_os_str().len() > 260, "{}", local.display());
        std::fs::create_dir_all(local.parent().unwrap()).unwrap();
        std::fs::write(&local, b"x").unwrap();
        let names = mirror.names().clone();
        let mut skipped = Vec::new();
        let found = scan_with(&root, "", &names, &mut skipped, &|_, _| false).unwrap();
        assert!(found.contains_key(&deep), "{:?}", found.keys());
        assert_eq!(
            mirror.storage_path_of(&local).as_deref(),
            Some(deep.as_str())
        );
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn the_root_is_absolute_and_plain() {
        assert_eq!(
            without_verbatim(Path::new(r"\\?\C:\Users\alex\Acme")),
            PathBuf::from(r"C:\Users\alex\Acme")
        );
        assert_eq!(
            without_verbatim(Path::new(r"\\?\UNC\server\share\Acme")),
            PathBuf::from(r"\\server\share\Acme")
        );
        assert_eq!(
            without_verbatim(Path::new("/Users/alex/Acme")),
            PathBuf::from("/Users/alex/Acme")
        );
        let root = temp_root("absolute");
        let mirror = offline_mirror(&root, &[]);
        assert!(mirror.root().is_absolute());
        // The watcher may report the root with its links resolved.
        let real = std::fs::canonicalize(&root).unwrap();
        assert_eq!(
            mirror
                .storage_path_of(&without_verbatim(&real).join("Team/plan.md"))
                .as_deref(),
            Some("/Team/plan.md")
        );
        let _ = std::fs::remove_dir_all(root);
    }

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
        let mirror = offline_mirror(&root, &[]);
        assert_eq!(
            mirror
                .storage_path_of(&root.join("Favorites (team)/notes/plan.md"))
                .as_deref(),
            Some("/Favorites/notes/plan.md")
        );
        assert_eq!(
            mirror.storage_path_of(&root.join("Favorites/link.md")),
            None
        );
        assert_eq!(
            mirror.local_path("/Favorites/notes/plan.md"),
            root.join("Favorites (team)").join("notes").join("plan.md")
        );
        // On Windows, the suffix first, then Windows' names.
        let mirror = mirror.with_name_rules(NameRules::Windows);
        assert_eq!(
            mirror.local_path("/Favorites/Q3: plan.md"),
            root.join("Favorites (team)").join("Q3\u{A789} plan.md")
        );
        assert_eq!(
            mirror
                .storage_path_of(&root.join("Favorites (team)").join("Q3\u{A789} plan.md"))
                .as_deref(),
            Some("/Favorites/Q3: plan.md")
        );
        drop(mirror);
        let _ = std::fs::remove_dir_all(root);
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
        let _ = std::fs::remove_dir_all(root);
    }
}
