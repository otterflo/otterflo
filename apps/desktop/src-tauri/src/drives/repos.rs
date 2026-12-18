//! Repo folders on a drive (contracts/desktop.md, "Repo folders on a drive"). Git never runs
//! inside the File Provider domain, so each mounted repo is cloned by the person's own git into a
//! normal folder outside it, `~/Otterflo/.repos/<name>/<mount path>` (`<name>` is the drive's link
//! name, `~/Otterflo/<name>`), and a symbolic link at the repo's path in the drive points to the
//! clone. The extension never lists a repo folder and keeps a local item at its path local
//! (`excludedFromSync`), so the link never uploads and the system removes the empty folder first.
//!
//! - Clones follow a workspace folder's rules (`folders::repos::RepoSet`): SSH then HTTPS, never a
//!   prompt, one at a time per drive, made in `~/Otterflo/.repos/.clones/<mount id>` and moved into
//!   place, the same Spot rules, state, Pull and Try again, and the same tries on their own after a
//!   failure (sooner once the drive's mounts can be read again after they couldn't: the network
//!   is back).
//! - The link is made only once the path is free in the drive: missing, or an empty folder the
//!   system hasn't removed yet (wait, and try again on the next pass). Anything else is `blocked`,
//!   looked at again on every pass, and linked once it is free. A link in place is checked when the
//!   drive starts, every 5 minutes and when the drive's page asks, and made again when missing.
//!   Nothing but our own link (a symbolic link into `~/Otterflo/.repos`) is ever replaced or removed.
//! - Unmounted: the link goes, the clone stays. The drive removed: its links go with it, the clones
//!   stay. The drive's link renamed: `~/Otterflo/.repos/<old>` moves to the new name between passes.
//! - Agents started in a clone work in `~/Otterflo/.repos/…`: the clones' folder gets the drive's
//!   generated AGENTS.md and CLAUDE.md, and each clone Claude Code's entry while its switch is on
//!   (`agent_files`, "a drive's clones"); the folders between the root and a repo get a copy of
//!   their own AGENTS.md and CLAUDE.md from the drive, a team's instructions (`folder_files`).
//! - The drive's Favorites folder (`crate::favorites`) is kept here too, on the same ticks.
//! - Pausing sync pauses all of it.

use std::collections::HashMap;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use otterflo_sync::never_synced::is_never_synced_name;
use tokio::sync::{Notify, watch};

use super::folder_files;
use crate::api::RepoMount;
use crate::drive_host::DomainState;
use crate::favorites::FavoritesKeeper;
use crate::folders::RowView;
use crate::folders::Shared;
use crate::folders::git::Git;
use crate::folders::repos::{self, Layout, Repo, RepoSet};
use crate::folders::tree::RowKind;

/// `~/Otterflo/.repos`: every drive's clones, by the drive's link name.
pub const REPOS_DIR: &str = ".repos";
/// `~/Otterflo/.repos/.clones`: clones being made, before they move into place.
pub const CLONES_DIR: &str = ".clones";

const MOUNTS_EVERY: Duration = Duration::from_secs(5 * 60);
/// How often the folders' instructions above the clones are read from the drive again.
const FOLDER_FILES_EVERY: Duration = Duration::from_secs(30);
/// How often the keeper wakes with nothing asked of it.
const TICK: Duration = Duration::from_secs(5);

/// A drive on this Mac, as the keeper needs it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DriveSpec {
    /// `<userId>.<workspaceId>`.
    pub id: String,
    pub user_id: String,
    pub workspace_id: String,
    /// The drive's link name: `Acme Software` for `~/Otterflo/Acme Software`.
    pub name: String,
    /// Where the drive's items are: its CloudStorage folder (or the stand-in's own folder).
    pub folder: PathBuf,
}

impl DriveSpec {
    /// A registered drive whose link is in place: `~/Otterflo/<name>`, a symbolic link to its
    /// CloudStorage folder (the stand-in's drive is a plain folder there). None until it has one.
    pub fn from_domain(domain: &DomainState, links_folder: &Path) -> Option<Self> {
        let (user_id, workspace_id) = domain.id.split_once('.')?;
        if domain.path.parent() != Some(links_folder) {
            return None;
        }
        let name = domain.path.file_name()?.to_string_lossy().into_owned();
        let folder = match std::fs::read_link(&domain.path) {
            Ok(target) if target.is_absolute() => target,
            Ok(target) => links_folder.join(target),
            Err(_) => domain.path.clone(),
        };
        Some(Self { id: domain.id.clone(), user_id: user_id.into(), workspace_id: workspace_id.into(), name, folder })
    }
}

/// A repo's link in the drive, as the last look found it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Link {
    /// Our link, pointing to the clone.
    Linked,
    /// The path isn't free yet (an empty folder the system hasn't removed, a folder above not
    /// there yet): tried again on the next pass.
    Waiting,
    /// Something else is there: never touched.
    Blocked,
}

/// Whether `link` is one of ours: a symbolic link into `~/Otterflo/.repos`.
pub fn ours(link: &Path, repos_root: &Path) -> bool {
    std::fs::symlink_metadata(link).is_ok_and(|meta| meta.file_type().is_symlink()) && std::fs::read_link(link).is_ok_and(|to| to.starts_with(repos_root))
}

/// Puts a link to `clone` at `link`, only where the path is free: missing (made), our own link
/// (pointed at the clone again), an empty folder the system hasn't removed yet (wait). Anything
/// else is someone's, and stays as it is.
pub fn keep_link(link: &Path, clone: &Path, repos_root: &Path) -> Link {
    make_link(link, clone, repos_root).0
}

/// `keep_link`, with the system's error when making the link failed (for the log).
fn make_link(link: &Path, clone: &Path, repos_root: &Path) -> (Link, Option<String>) {
    let made = |result: std::io::Result<()>| match result {
        Ok(()) => (Link::Linked, None),
        Err(error) => (Link::Waiting, Some(error.to_string())),
    };
    match std::fs::symlink_metadata(link) {
        Err(error) if error.kind() == ErrorKind::NotFound => {
            // The folders above are the drive's: never made here.
            if !link.parent().is_some_and(Path::is_dir) {
                return (Link::Waiting, None);
            }
            made(crate::platform::link_folder(clone, link))
        }
        Err(error) => (Link::Waiting, Some(error.to_string())),
        Ok(meta) if meta.file_type().is_symlink() => match std::fs::read_link(link) {
            Ok(to) if to == clone => (Link::Linked, None),
            Ok(to) if to.starts_with(repos_root) => {
                // Ours, from before a rename: point it at the clone.
                if let Err(error) = std::fs::remove_file(link) {
                    return (Link::Waiting, Some(error.to_string()));
                }
                made(crate::platform::link_folder(clone, link))
            }
            _ => (Link::Blocked, None),
        },
        Ok(meta) if meta.is_dir() => {
            let empty = std::fs::read_dir(link)
                .is_ok_and(|mut entries| entries.all(|entry| entry.is_ok_and(|entry| is_never_synced_name(&entry.file_name().to_string_lossy()))));
            if !empty {
                return (Link::Blocked, None);
            }
            // Finder's leftovers (`.DS_Store` and the like) never sync and stay on this Mac, so
            // the system can't drop a folder that holds them: they go, so it can.
            if let Ok(entries) = std::fs::read_dir(link) {
                for entry in entries.flatten() {
                    if entry.file_type().is_ok_and(|kind| kind.is_file()) && is_never_synced_name(&entry.file_name().to_string_lossy()) {
                        let _ = std::fs::remove_file(entry.path());
                    }
                }
            }
            (Link::Waiting, None)
        }
        Ok(_) => (Link::Blocked, None),
    }
}

/// The sentence for a repo's path in the drive that isn't free: the repo appears there once it is.
pub fn link_not_empty(shown: &str) -> String {
    format!("{shown} isn't empty. Move what's there, and the repo appears there on its own.")
}

/// Removes our link at `link`; anything else there stays. Returns whether it went.
pub fn remove_link(link: &Path, repos_root: &Path) -> bool {
    ours(link, repos_root) && std::fs::remove_file(link).is_ok()
}

#[derive(Debug, Default)]
struct Asked {
    refresh: bool,
    retry: Vec<String>,
}

/// One drive's repos: its clones, their links, their state.
pub struct DriveKeeper {
    pub id: String,
    pub user_id: String,
    pub workspace_id: String,
    shared: Arc<Shared>,
    /// `~/Otterflo/.repos`.
    repos_root: PathBuf,
    /// The drive as it is now, and as the last pass used it (a rename moves the clones between).
    wanted: Mutex<DriveSpec>,
    current: Mutex<DriveSpec>,
    set: RepoSet,
    links: Mutex<HashMap<String, Link>>,
    /// The clones Claude Code's entries were last asked for.
    clone_folders: Mutex<Option<Vec<PathBuf>>>,
    /// When the folders' instructions were last copied above the clones.
    folder_files_at: Mutex<Option<Instant>>,
    asked: Mutex<Asked>,
    poke: Notify,
    stop: watch::Sender<bool>,
    paused: Arc<AtomicBool>,
    /// The drive's Favorites folder: links to what the person starred (`crate::favorites`).
    favorites: FavoritesKeeper,
}

impl DriveKeeper {
    pub fn new(spec: DriveSpec, repos_root: &Path, shared: Arc<Shared>, paused: Arc<AtomicBool>) -> Arc<Self> {
        let (stop, _) = watch::channel(false);
        Arc::new(Self {
            id: spec.id.clone(),
            user_id: spec.user_id.clone(),
            workspace_id: spec.workspace_id.clone(),
            shared,
            repos_root: repos_root.to_path_buf(),
            wanted: Mutex::new(spec.clone()),
            set: RepoSet::new("drive", &spec.id, Vec::new()),
            current: Mutex::new(spec),
            links: Mutex::new(HashMap::new()),
            clone_folders: Mutex::new(None),
            folder_files_at: Mutex::new(None),
            asked: Mutex::new(Asked { refresh: true, retry: Vec::new() }),
            poke: Notify::new(),
            stop,
            paused,
            favorites: FavoritesKeeper::default(),
        })
    }

    /// The clones' layout for the drive's name now: `~/Otterflo/.repos/<name>/<mount path>`.
    fn layout(&self, spec: &DriveSpec) -> Layout {
        Layout { root: self.repos_root.join(&spec.name), clones: self.repos_root.join(CLONES_DIR), home: self.home() }
    }

    /// `~/Otterflo/.repos/<name>`: the folder holding this drive's clones.
    pub fn clones_root(&self) -> PathBuf {
        self.repos_root.join(&self.current.lock().unwrap().name)
    }

    /// The drive changed (renamed): the next pass moves its clones.
    pub fn update(&self, spec: DriveSpec) {
        let changed = {
            let mut wanted = self.wanted.lock().unwrap();
            let changed = *wanted != spec;
            *wanted = spec;
            changed
        };
        if changed {
            self.refresh();
        }
    }

    /// Read the mounts and check every repo and link now (the drive's page opened).
    pub fn refresh(&self) {
        self.favorites.refresh();
        self.asked.lock().unwrap().refresh = true;
        self.poke.notify_one();
    }

    /// "Try again" on a repo that is blocked or failed (its clone, or its link in the drive).
    pub fn retry(&self, mount_id: &str) {
        self.set.retry(mount_id);
        self.asked.lock().unwrap().retry.push(mount_id.to_string());
        self.poke.notify_one();
    }

    pub fn repos(&self) -> Vec<Repo> {
        self.set.list()
    }

    pub fn repo_at(&self, path: &str) -> Option<Repo> {
        self.set.by_path(path)
    }

    /// Whether a path in the drive (`/Development/web/src/app.ts`) is in one of its repos.
    pub fn in_repo(&self, path: &str) -> bool {
        let lower = path.to_lowercase();
        self.set.mounts().iter().any(|mount| {
            let repo = mount.path.trim_end_matches('/').to_lowercase();
            lower == repo || lower.starts_with(&format!("{repo}/"))
        })
    }

    /// `git pull --ff-only` in a repo's clone, then its state again.
    pub async fn pull(&self, mount_id: &str) -> Result<(), String> {
        let git = self.shared.git().await.ok_or_else(|| "Git isn't installed on this computer.".to_string())?;
        let layout = self.layout(&self.current.lock().unwrap().clone());
        let shared = self.shared.clone();
        self.set.pull(&git, &layout, mount_id, &move || shared.changed()).await
    }

    /// The mounts as read now. A mount that went loses its link; its clone stays.
    pub fn apply_mounts(&self, mounts: &[RepoMount]) -> bool {
        let mounts: Vec<RepoMount> = mounts.iter().filter(|mount| repos::local_path(&self.repos_root, &mount.path).is_some()).cloned().collect();
        let (changed, gone) = self.set.set_mounts(&mounts);
        let folder = self.current.lock().unwrap().folder.clone();
        for mount in gone {
            if let Some(link) = repos::local_path(&folder, &mount.path) {
                remove_link(&link, &self.repos_root);
            }
            self.links.lock().unwrap().remove(&mount.id);
        }
        if changed {
            self.shared.changed();
        }
        changed
    }

    /// Removes every link of ours in the drive (it is being removed): the clones stay, and so
    /// does everything the Favorites folder's links point at.
    pub fn remove_links(&self) {
        let folder = self.current.lock().unwrap().folder.clone();
        self.favorites.clear(&folder);
        for mount in self.set.mounts() {
            if let Some(link) = repos::local_path(&folder, &mount.path) {
                remove_link(&link, &self.repos_root);
            }
        }
        self.links.lock().unwrap().clear();
    }

    /// The drive's name changed: its clones move to `~/Otterflo/.repos/<new>` (when nothing is
    /// there yet), before anything else runs in them. Claude Code's entries name each clone's
    /// path, so they go first and come back at the new paths.
    async fn settle_rename(&self) -> bool {
        let (wanted, current) = (self.wanted.lock().unwrap().clone(), self.current.lock().unwrap().clone());
        if wanted == current {
            return false;
        }
        if wanted.name != current.name {
            self.shared.agent_files.set_clone_folders(&self.id, Vec::new()).await;
            *self.clone_folders.lock().unwrap() = None;
            let (from, to) = (self.repos_root.join(&current.name), self.repos_root.join(&wanted.name));
            if from.is_dir() && std::fs::symlink_metadata(&to).is_err() {
                if let Err(error) = std::fs::rename(&from, &to) {
                    tracing::warn!("drive {}: the clones stay in {}: {error}", self.id, from.display());
                }
            } else if from.is_dir() {
                tracing::warn!("drive {}: {} is taken, so the clones stay in {}", self.id, to.display(), from.display());
            }
        }
        *self.current.lock().unwrap() = wanted;
        true
    }

    /// One pass: a rename settled, the clones kept with `git` (none: not installed), and the links
    /// checked (all of them with `full`, else only those not in place yet).
    pub async fn pass(&self, git: Option<&Git>, now: bool, retry: &[String], mut full: bool) {
        full |= self.settle_rename().await;
        let spec = self.current.lock().unwrap().clone();
        let layout = self.layout(&spec);
        let shared = self.shared.clone();
        let changed = move || shared.changed();
        // Before the clones are kept: a copy never sits where a clone is about to go.
        self.keep_folder_files(&spec, &layout, full || now).await;
        if let Some(git) = git {
            let stop = self.stop.subscribe();
            full |= self.set.keep(git, &layout, now, retry, &move || *stop.borrow(), &changed).await;
        }
        self.keep_links(&spec, &layout, full || now, retry);
        // Agents started in a clone: the drive's instructions above the clones, Claude Code's entry in each.
        let mounts = self.set.mounts();
        let has_clones = mounts.iter().any(|mount| layout.checkout(mount).is_some_and(|dest| dest.join(".git").exists()));
        if has_clones {
            self.shared.agent_files.set_clone_root(&self.id, Some(layout.root.clone())).await;
        }
        let mut folders: Vec<PathBuf> = mounts.iter().filter_map(|mount| layout.checkout(mount)).filter(|dest| dest.join(".git").exists()).collect();
        folders.sort();
        let asked_before = self.clone_folders.lock().unwrap().as_ref() == Some(&folders);
        if !asked_before || full {
            self.shared.agent_files.set_clone_folders(&self.id, folders.clone()).await;
            *self.clone_folders.lock().unwrap() = Some(folders);
        }
    }

    /// The folders' own AGENTS.md and CLAUDE.md, copied from the drive above the clones
    /// (`folder_files`): every 30 seconds, and on a full pass.
    async fn keep_folder_files(&self, spec: &DriveSpec, layout: &Layout, full: bool) {
        let due = full || self.folder_files_at.lock().unwrap().is_none_or(|at| at.elapsed() > FOLDER_FILES_EVERY);
        if !due {
            return;
        }
        *self.folder_files_at.lock().unwrap() = Some(Instant::now());
        let paths: Vec<String> = self.set.mounts().iter().map(|mount| mount.path.clone()).collect();
        let (drive, root) = (spec.folder.clone(), layout.root.clone());
        let id = self.id.clone();
        // Reading the drive can wait on the system to download a file.
        let kept = tokio::task::spawn_blocking(move || folder_files::keep(&drive, &root, &paths)).await;
        match kept {
            Ok(Ok(_)) => {}
            Ok(Err(error)) => tracing::warn!("drive {id}: the folders' instructions above the clones: {error}"),
            Err(error) => tracing::warn!("drive {id}: the folders' instructions above the clones: {error}"),
        }
    }

    /// Each cloned repo's link in the drive. One in place is looked at again on a full pass or Try
    /// again; one that isn't (waiting, or blocked by something at its path) on every pass, so it is
    /// made once the path is free.
    fn keep_links(&self, spec: &DriveSpec, layout: &Layout, full: bool, retry: &[String]) {
        let mut told = false;
        for repo in self.set.list() {
            let Some(clone) = layout.checkout(&repo.mount) else { continue };
            let Some(link) = repos::local_path(&spec.folder, &repo.mount.path) else { continue };
            if !clone.join(".git").exists() {
                continue;
            }
            let last = self.links.lock().unwrap().get(&repo.mount.id).copied();
            if last == Some(Link::Linked) && !full && !retry.contains(&repo.mount.id) {
                continue;
            }
            let (now, error) = make_link(&link, &clone, &self.repos_root);
            if last != Some(now) {
                told = true;
                let (place, id, mount, name) = ("drive", &self.id, &repo.mount.id, &repo.mount.repo);
                match (now, error) {
                    (Link::Blocked, _) => {
                        tracing::warn!(place = %place, id = %id, mount = %mount, repo = %name, "repo not linked: something else is at its path in the drive")
                    }
                    (Link::Waiting, Some(error)) => tracing::warn!(place = %place, id = %id, mount = %mount, repo = %name, "repo link not made: {error}"),
                    (Link::Linked, _) if last.is_some() => tracing::info!(place = %place, id = %id, mount = %mount, repo = %name, "repo linked"),
                    _ => {}
                }
            }
            self.links.lock().unwrap().insert(repo.mount.id.clone(), now);
        }
        if told {
            self.shared.changed();
        }
    }

    /// The person's home folder, above `~/Otterflo`, for paths as they know them.
    fn home(&self) -> PathBuf {
        self.links_folder().parent().map(Path::to_path_buf).unwrap_or_default()
    }

    /// `~/Otterflo`.
    fn links_folder(&self) -> PathBuf {
        self.repos_root.parent().map(Path::to_path_buf).unwrap_or_else(|| self.repos_root.clone())
    }

    /// The drive's page: one D18b repo row per repo, in path order. Show in Finder goes to the
    /// clone, or to what is in the way of its link when that is what's blocked.
    pub fn rows(&self) -> Vec<RowView> {
        let spec = self.current.lock().unwrap().clone();
        let layout = self.layout(&spec);
        let links = self.links.lock().unwrap().clone();
        let mut repos = self.set.list();
        repos.sort_by(|a, b| a.mount.path.cmp(&b.mount.path));
        repos
            .iter()
            .map(|repo| {
                let name = repo.mount.path.trim_end_matches('/').rsplit('/').next().unwrap_or_default().to_string();
                let mut row = RowView::for_repo(name, repo.mount.path.clone(), 0, repo);
                let link = links.get(&repo.mount.id).copied();
                let in_drive = self.links_folder().join(&spec.name).join(repo.mount.path.trim_start_matches('/'));
                row.local_path = match link {
                    Some(Link::Blocked) => Some(in_drive.display().to_string()),
                    // Nothing to show before the clone is there.
                    _ => layout.checkout(&repo.mount).filter(|path| path.exists()).map(|path| path.display().to_string()),
                };
                // Something else at its path in the drive: the repo is blocked there, whatever git says.
                if link == Some(Link::Blocked) {
                    row.state = "blocked".into();
                    row.progress = None;
                    row.retry_at = None;
                    row.message = Some(link_not_empty(&repos::tilde(&self.home(), &in_drive)));
                }
                // Unknown until the link is first looked at.
                row.linked = link.map(|link| link == Link::Linked);
                debug_assert_eq!(row.kind, RowKind::Repo);
                row
            })
            .collect()
    }

    async fn read_mounts(&self) -> bool {
        let Some(token) = self.shared.token(&self.user_id) else { return false };
        let Ok(mounts) = self.shared.api.repos(&token, &self.workspace_id).await else { return false };
        self.apply_mounts(&mounts);
        true
    }

    /// The keeper's own task: mounts when the drive starts, every 5 minutes and when asked; a
    /// pass every few seconds (the clones' git on its own schedule); nothing while paused.
    async fn run(self: Arc<Self>) {
        let mut stopped = self.stop.subscribe();
        let mut mounts_read: Option<Instant> = None;
        // The mounts couldn't be read (offline, or signed out): read again on every pass until they can.
        let mut unread = false;
        loop {
            if *stopped.borrow() {
                break;
            }
            if !self.paused.load(Ordering::Relaxed) {
                let asked = std::mem::take(&mut *self.asked.lock().unwrap());
                let mut full = false;
                if asked.refresh || mounts_read.is_none_or(|at| at.elapsed() > MOUNTS_EVERY) {
                    if self.read_mounts().await {
                        mounts_read = Some(Instant::now());
                        // Read again after they couldn't be: the network is back, so failed clones try again now.
                        if unread && self.set.online_again() {
                            tracing::info!("drive {}: back online, so failed repos try again", self.id);
                        }
                        unread = false;
                    } else {
                        unread = true;
                    }
                    full = true;
                }
                let git = self.shared.git().await;
                self.pass(git.as_ref(), asked.refresh, &asked.retry, full).await;
                let folder = self.current.lock().unwrap().folder.clone();
                let token = self.shared.token(&self.user_id);
                // Every file and folder has a place on a drive: nothing is skipped.
                self.favorites.check(&self.shared.api, token.as_deref(), &self.workspace_id, &folder, asked.refresh, &|_| false).await;
            }
            tokio::select! {
                _ = stopped.changed() => {}
                _ = self.poke.notified() => {}
                _ = tokio::time::sleep(TICK) => {}
            }
        }
    }

    fn stop(&self) {
        let _ = self.stop.send(true);
        self.poke.notify_one();
    }
}

/// Every drive's keeper.
pub struct DriveRepos {
    shared: Arc<Shared>,
    /// `~/Otterflo/.repos`.
    repos_root: PathBuf,
    /// `~/Otterflo`.
    links_folder: PathBuf,
    paused: Arc<AtomicBool>,
    keepers: Mutex<HashMap<String, Arc<DriveKeeper>>>,
}

impl DriveRepos {
    pub fn new(shared: Arc<Shared>, home: &Path, paused: bool) -> Self {
        let links_folder = home.join("Otterflo");
        Self { shared, repos_root: links_folder.join(REPOS_DIR), links_folder, paused: Arc::new(AtomicBool::new(paused)), keepers: Mutex::new(HashMap::new()) }
    }

    /// `~/Otterflo/.repos`.
    pub fn repos_root(&self) -> &Path {
        &self.repos_root
    }

    /// The drives on this Mac now: each gets a keeper (started, or told its new name), and a
    /// keeper whose drive went stops. Its links went with the drive; its clones stay.
    pub fn sync(&self, domains: &[DomainState]) {
        let specs: Vec<DriveSpec> = domains.iter().filter_map(|domain| DriveSpec::from_domain(domain, &self.links_folder)).collect();
        let mut keepers = self.keepers.lock().unwrap();
        keepers.retain(|id, keeper| {
            let keep = domains.iter().any(|domain| &domain.id == id);
            if !keep {
                keeper.stop();
            }
            keep
        });
        for spec in specs {
            match keepers.get(&spec.id) {
                Some(keeper) => keeper.update(spec),
                None => {
                    let keeper = DriveKeeper::new(spec, &self.repos_root, self.shared.clone(), self.paused.clone());
                    keepers.insert(keeper.id.clone(), keeper.clone());
                    tokio::spawn(keeper.run());
                }
            }
        }
    }

    /// A drive is being removed: its links go first (they are this Mac's own items), its keeper
    /// stops, its clones stay.
    pub fn remove(&self, id: &str) {
        if let Some(keeper) = self.keepers.lock().unwrap().remove(id) {
            keeper.stop();
            keeper.remove_links();
            // The clones stay; the copies of the folders' instructions above them go.
            if let Err(error) = folder_files::remove_all(&keeper.clones_root()) {
                tracing::warn!("drive {id}: the folders' instructions above the clones: {error}");
            }
        }
    }

    /// Pause syncing: no git, no links until it is resumed.
    pub fn pause(&self, on: bool) {
        self.paused.store(on, Ordering::Relaxed);
        if !on {
            for keeper in self.keepers.lock().unwrap().values() {
                keeper.refresh();
            }
        }
    }

    pub fn keeper(&self, id: &str) -> Option<Arc<DriveKeeper>> {
        self.keepers.lock().unwrap().get(id).cloned()
    }

    /// The drive whose clones hold `path`, and its clones' folder (Show in Finder on a clone).
    pub fn clones_holding(&self, path: &Path) -> Option<(String, PathBuf)> {
        self.keepers.lock().unwrap().values().map(|keeper| (keeper.id.clone(), keeper.clones_root())).find(|(_, root)| path.starts_with(root))
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::folders::git::tests_support::{local_github, origin_at};
    use crate::folders::repos::RepoState;

    fn mount(id: &str, path: &str, repo: &str) -> RepoMount {
        RepoMount { id: id.into(), path: path.into(), repo: repo.into(), default_branch: "main".into(), status: "connected".into() }
    }

    #[test]
    fn a_link_is_made_only_where_the_path_is_free() {
        let dir = tempfile::tempdir().unwrap();
        let repos_root = dir.path().join("Otterflo/.repos");
        let clone = repos_root.join("Acme/Development/web");
        std::fs::create_dir_all(clone.join(".git")).unwrap();
        let drive = dir.path().join("CloudStorage/Otterflo-Acme");
        std::fs::create_dir_all(drive.join("Development")).unwrap();
        let link = drive.join("Development/web");

        // Missing: made, and kept as it is.
        assert_eq!(keep_link(&link, &clone, &repos_root), Link::Linked);
        assert_eq!(std::fs::read_link(&link).unwrap(), clone);
        assert!(link.join(".git").is_dir(), "it leads to the clone");
        assert_eq!(keep_link(&link, &clone, &repos_root), Link::Linked);

        // Gone (the folder above was evicted and came back): made again.
        std::fs::remove_file(&link).unwrap();
        assert_eq!(keep_link(&link, &clone, &repos_root), Link::Linked);

        // A folder above that isn't there: wait, never made.
        let deeper = drive.join("Design/site");
        assert_eq!(keep_link(&deeper, &clone, &repos_root), Link::Waiting);
        assert!(!drive.join("Design").exists());
    }

    #[cfg(unix)]
    #[test]
    fn waits_on_an_empty_folder_and_never_touches_someone_elses() {
        let dir = tempfile::tempdir().unwrap();
        let repos_root = dir.path().join("Otterflo/.repos");
        let clone = repos_root.join("Acme/Development/web");
        std::fs::create_dir_all(clone.join(".git")).unwrap();
        let drive = dir.path().join("drive");
        let link = drive.join("Development/web");

        // The empty folder the system hasn't removed yet: wait, and leave the folder for the
        // system. Finder's leftovers in it go, so the system can drop it.
        std::fs::create_dir_all(&link).unwrap();
        std::fs::write(link.join(".DS_Store"), b"").unwrap();
        assert_eq!(keep_link(&link, &clone, &repos_root), Link::Waiting);
        assert!(link.is_dir());
        assert!(!link.join(".DS_Store").exists());
        std::fs::remove_dir_all(&link).unwrap();
        assert_eq!(keep_link(&link, &clone, &repos_root), Link::Linked);

        // A file of someone's: blocked, as it is.
        std::fs::remove_file(&link).unwrap();
        std::fs::write(&link, b"notes").unwrap();
        assert_eq!(keep_link(&link, &clone, &repos_root), Link::Blocked);
        assert!(!remove_link(&link, &repos_root));
        assert_eq!(std::fs::read(&link).unwrap(), b"notes");

        // A folder with files: blocked, as it is.
        std::fs::remove_file(&link).unwrap();
        std::fs::create_dir_all(&link).unwrap();
        std::fs::write(link.join("mine.md"), b"mine").unwrap();
        assert_eq!(keep_link(&link, &clone, &repos_root), Link::Blocked);
        assert!(!remove_link(&link, &repos_root));
        assert!(link.join("mine.md").is_file());

        // Someone's own link elsewhere: blocked, never replaced or removed.
        std::fs::remove_dir_all(&link).unwrap();
        let theirs = dir.path().join("theirs");
        std::fs::create_dir_all(&theirs).unwrap();
        std::os::unix::fs::symlink(&theirs, &link).unwrap();
        assert_eq!(keep_link(&link, &clone, &repos_root), Link::Blocked);
        assert!(!remove_link(&link, &repos_root));
        assert_eq!(std::fs::read_link(&link).unwrap(), theirs);

        // Our own, pointing at an old name: pointed at the clone; and ours can go.
        std::fs::remove_file(&link).unwrap();
        std::os::unix::fs::symlink(repos_root.join("Old/Development/web"), &link).unwrap();
        assert_eq!(keep_link(&link, &clone, &repos_root), Link::Linked);
        assert_eq!(std::fs::read_link(&link).unwrap(), clone);
        assert!(remove_link(&link, &repos_root));
        assert!(std::fs::symlink_metadata(&link).is_err());
        assert!(clone.join(".git").is_dir(), "only the link went");
    }

    #[cfg(unix)]
    #[test]
    fn a_drive_is_known_by_its_link() {
        let dir = tempfile::tempdir().unwrap();
        let links = dir.path().join("Otterflo");
        let cloud = dir.path().join("Library/CloudStorage/Otterflo-u1.w1");
        std::fs::create_dir_all(&links).unwrap();
        std::fs::create_dir_all(&cloud).unwrap();
        std::os::unix::fs::symlink(&cloud, links.join("Acme Software")).unwrap();
        let domain = |path: PathBuf| DomainState { id: "u1.w1".into(), path, keep_on_this_mac: false, kept: vec![], on_this_mac: None, total: None };
        let spec = DriveSpec::from_domain(&domain(links.join("Acme Software")), &links).unwrap();
        assert_eq!((spec.name.as_str(), spec.folder.as_path(), spec.workspace_id.as_str()), ("Acme Software", cloud.as_path(), "w1"));
        // The stand-in's drive is its own folder; a drive without its link yet has none.
        std::fs::create_dir_all(links.join("Sandbox")).unwrap();
        assert_eq!(DriveSpec::from_domain(&domain(links.join("Sandbox")), &links).unwrap().folder, links.join("Sandbox"));
        assert!(DriveSpec::from_domain(&domain(cloud.clone()), &links).is_none());
    }

    /// A drive in a temporary home, with a local GitHub holding acme/web.
    struct Drive {
        dir: tempfile::TempDir,
        git: Git,
        keeper: Arc<DriveKeeper>,
    }

    impl Drive {
        fn new() -> Option<Self> {
            let dir = tempfile::tempdir().unwrap();
            let git = local_github(dir.path())?;
            origin_at(dir.path(), &dir.path().join("github/acme/web.git"));
            let cloud = dir.path().join("CloudStorage/Otterflo-u1.w1");
            std::fs::create_dir_all(cloud.join("Development")).unwrap();
            let spec = DriveSpec { id: "u1.w1".into(), user_id: "u1".into(), workspace_id: "w1".into(), name: "Acme Software".into(), folder: cloud };
            let keeper = DriveKeeper::new(spec, &dir.path().join("Otterflo/.repos"), Shared::for_tests(), Arc::new(AtomicBool::new(false)));
            Some(Self { dir, git, keeper })
        }

        fn path(&self, relative: &str) -> PathBuf {
            self.dir.path().join(relative)
        }

        async fn pass(&self, full: bool) {
            self.keeper.pass(Some(&self.git), false, &[], full).await;
        }
    }

    #[tokio::test]
    async fn clones_outside_the_drive_and_links_it_in() {
        let Some(drive) = Drive::new() else { return };
        // The engine hasn't dropped the repo's folder yet: the clone is made, the link waits.
        std::fs::create_dir_all(drive.path("CloudStorage/Otterflo-u1.w1/Development/web")).unwrap();
        drive.keeper.apply_mounts(&[mount("m1", "/Development/web", "acme/web")]);
        drive.pass(true).await;
        let clone = drive.path("Otterflo/.repos/Acme Software/Development/web");
        let link = drive.path("CloudStorage/Otterflo-u1.w1/Development/web");
        assert!(clone.join("README.md").is_file());
        assert!(!drive.path("Otterflo/.repos/.clones/m1").exists(), "moved into place");
        let row = &drive.keeper.rows()[0];
        assert_eq!((row.state.as_str(), row.branch.as_deref(), row.linked), ("upToDate", Some("main"), Some(false)));
        assert_eq!(row.local_path.as_deref(), Some(clone.to_str().unwrap()));
        assert!(link.is_dir() && std::fs::symlink_metadata(&link).unwrap().is_dir(), "the empty folder is the system's to remove");

        // The system removed it: the next pass links the clone.
        std::fs::remove_dir(&link).unwrap();
        drive.pass(false).await;
        assert_eq!(std::fs::read_link(&link).unwrap(), clone);
        assert!(link.join("README.md").is_file());
        assert_eq!(drive.keeper.rows()[0].linked, Some(true));

        // macOS dropped it: a full pass makes it again; the clone never moves.
        std::fs::remove_file(&link).unwrap();
        drive.pass(true).await;
        assert_eq!(std::fs::read_link(&link).unwrap(), clone);
        assert!(drive.keeper.in_repo("/development/web/src/app.ts"));
        assert!(!drive.keeper.in_repo("/Development/website/a.md"));
    }

    #[tokio::test]
    async fn a_teams_instructions_go_above_its_clones_never_inside() {
        let Some(drive) = Drive::new() else { return };
        std::fs::write(drive.path("CloudStorage/Otterflo-u1.w1/Development/AGENTS.md"), "Development: tests first.\n").unwrap();
        drive.keeper.apply_mounts(&[mount("m1", "/Development/web", "acme/web")]);
        drive.pass(true).await;
        let root = drive.path("Otterflo/.repos/Acme Software");
        let clone = root.join("Development/web");
        assert!(clone.join("README.md").is_file());
        assert!(std::fs::read_to_string(root.join("Development/AGENTS.md")).unwrap().ends_with("Development: tests first.\n"));
        assert!(std::fs::read_to_string(root.join("Development/CLAUDE.md")).unwrap().ends_with("@AGENTS.md\n"));
        assert!(!clone.join("AGENTS.md").exists() && !clone.join("CLAUDE.md").exists());

        // Unmounted: no repo below the team folder, so its copies go.
        drive.keeper.apply_mounts(&[]);
        drive.pass(true).await;
        assert!(!root.join("Development/AGENTS.md").exists());
        assert!(!root.join("Development/CLAUDE.md").exists());
    }

    #[tokio::test]
    async fn something_else_at_the_path_blocks_the_link_until_it_is_free() {
        let Some(drive) = Drive::new() else { return };
        let link = drive.path("CloudStorage/Otterflo-u1.w1/Development/web");
        std::fs::write(&link, b"notes").unwrap();
        drive.keeper.apply_mounts(&[mount("m1", "/Development/web", "acme/web")]);
        drive.pass(true).await;
        let row = &drive.keeper.rows()[0];
        assert_eq!((row.state.as_str(), row.linked), ("blocked", Some(false)));
        assert_eq!(
            row.message.as_deref(),
            Some("~/Otterflo/Acme Software/Development/web isn't empty. Move what's there, and the repo appears there on its own.")
        );
        assert_eq!(
            row.local_path.as_deref(),
            Some(drive.path("Otterflo/Acme Software/Development/web").to_str().unwrap()),
            "Show in Finder shows what's in the way"
        );
        assert_eq!(std::fs::read(&link).unwrap(), b"notes");
        // The clone itself is fine.
        assert_eq!(drive.keeper.set.by_path("/Development/web").unwrap().state, RepoState::UpToDate);

        // Still there: stays blocked, untouched. Moved away: the next pass links it, with no click.
        drive.pass(false).await;
        assert_eq!(drive.keeper.rows()[0].state, "blocked");
        assert_eq!(std::fs::read(&link).unwrap(), b"notes");
        std::fs::remove_file(&link).unwrap();
        drive.pass(false).await;
        let row = &drive.keeper.rows()[0];
        assert_eq!((row.state.as_str(), row.linked, row.message.as_deref()), ("upToDate", Some(true), None));
        assert!(std::fs::read_link(&link).is_ok());

        // Try again looks at a link in place at once, between full passes.
        std::fs::remove_file(&link).unwrap();
        drive.pass(false).await;
        assert!(std::fs::symlink_metadata(&link).is_err(), "a link in place waits for a full pass");
        drive.keeper.retry("m1");
        drive.keeper.pass(Some(&drive.git), false, &["m1".into()], false).await;
        assert!(std::fs::read_link(&link).is_ok());
    }

    #[tokio::test]
    async fn a_failed_clone_shows_its_message_and_next_try_then_clones_on_its_own() {
        let Some(drive) = Drive::new() else { return };
        drive.keeper.apply_mounts(&[mount("m1", "/Development/web", "acme/web"), mount("m2", "/Development/api", "acme/api")]);
        drive.pass(true).await;
        let rows = drive.keeper.rows();
        let api = rows.iter().find(|row| row.path == "/Development/api").unwrap();
        assert_eq!((api.state.as_str(), api.linked, api.local_path.as_deref()), ("failed", None, None));
        assert!(api.message.as_deref().unwrap().contains("Your git can't reach acme/api on GitHub"), "{:?}", api.message);
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
        assert!(api.retry_at.unwrap().abs_diff(now + 60_000) < 5_000, "the next try, about a minute away");
        let json = serde_json::to_value(api).unwrap();
        assert!(json["retryAt"].is_u64());
        // The other repo carries on.
        assert_eq!(rows.iter().find(|row| row.path == "/Development/web").unwrap().state, "upToDate");

        // GitHub reachable again and the wait over: the next pass clones and links it.
        origin_at(drive.dir.path(), &drive.path("github/acme/api.git"));
        drive.keeper.set.update("m2", |repo| repo.retry_at = Some(Instant::now()));
        drive.pass(false).await;
        let rows = drive.keeper.rows();
        let api = rows.iter().find(|row| row.path == "/Development/api").unwrap();
        assert_eq!((api.state.as_str(), api.retry_at, api.message.as_deref()), ("upToDate", None, None));
        assert!(std::fs::read_link(drive.path("CloudStorage/Otterflo-u1.w1/Development/api")).is_ok());
    }

    #[tokio::test]
    async fn unmounting_removes_the_link_and_keeps_the_clone() {
        let Some(drive) = Drive::new() else { return };
        drive.keeper.apply_mounts(&[mount("m1", "/Development/web", "acme/web")]);
        drive.pass(true).await;
        let link = drive.path("CloudStorage/Otterflo-u1.w1/Development/web");
        let clone = drive.path("Otterflo/.repos/Acme Software/Development/web");
        std::fs::write(clone.join("draft.md"), b"work").unwrap();
        assert!(std::fs::read_link(&link).is_ok());
        drive.keeper.apply_mounts(&[]);
        assert!(std::fs::symlink_metadata(&link).is_err(), "the link went");
        assert_eq!(std::fs::read(clone.join("draft.md")).unwrap(), b"work", "the clone stays, with its work");
        assert!(drive.keeper.rows().is_empty());

        // The drive removed: the links go, the clones stay.
        drive.keeper.apply_mounts(&[mount("m1", "/Development/web", "acme/web")]);
        drive.pass(true).await;
        assert!(std::fs::read_link(&link).is_ok());
        drive.keeper.remove_links();
        assert!(std::fs::symlink_metadata(&link).is_err());
        assert!(clone.join("draft.md").is_file());
    }

    #[tokio::test]
    async fn a_renamed_drive_moves_its_clones_between_passes() {
        let Some(drive) = Drive::new() else { return };
        drive.keeper.apply_mounts(&[mount("m1", "/Development/web", "acme/web")]);
        drive.pass(true).await;
        let link = drive.path("CloudStorage/Otterflo-u1.w1/Development/web");
        let old = drive.path("Otterflo/.repos/Acme Software");
        let mut renamed = drive.keeper.wanted.lock().unwrap().clone();
        renamed.name = "Acme".into();
        drive.keeper.update(renamed);
        assert!(old.is_dir(), "nothing moves until the next pass");
        drive.pass(false).await;
        let new = drive.path("Otterflo/.repos/Acme/Development/web");
        assert!(!old.exists());
        assert!(new.join("README.md").is_file());
        assert_eq!(std::fs::read_link(&link).unwrap(), new, "the link follows");
        assert_eq!(drive.keeper.clones_root(), drive.path("Otterflo/.repos/Acme"));
        assert_eq!(drive.keeper.rows()[0].state, "upToDate");
    }
}
