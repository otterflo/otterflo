//! Workspace folders (contracts/desktop.md, "Workspace folder"; boards D18a and D18b): a
//! workspace kept in a real folder the person picks, instead of a drive. The app runs each
//! folder's sync itself, with the engine's mirror and the folder rules (`otterflo_sync`), clones
//! its repo folders with the person's own git, and writes the workspace map at its root.
//!
//! - `check`: choosing the folder (empty, or one that already matches; never another sync's).
//! - `sync`: one running folder: the mirror, the repos, the map.
//! - `git`, `repos`: the person's git, and each repo folder's state.
//! - The root's generated `AGENTS.md`, `CLAUDE.md` and pointer files: `crate::agent_files`.
//! - The root's Favorites folder, links to what the person starred: `crate::favorites`.
//! - `tree`: D18a's preview and D18b's rows.
//! - `picker`: the macOS folder picker.
//!
//! The folders' records are `folders.json` in the app's data folder (0600): never a token.

pub mod check;
pub mod git;
pub mod picker;
pub mod repos;
pub mod sync;
pub mod tree;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

use self::git::Git;
use self::repos::RepoState;
use self::sync::FolderSync;
use self::tree::{MapFolder, RowKind};
use crate::accounts::keychain::SecretStore;
use crate::agent_files::{AgentFiles, PlaceSpec, Target};
use crate::api::{Api, RepoMount};
use crate::drive_host::SyncState;

/// A workspace folder on this Mac.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderRecord {
    /// `<userId>.<workspaceId>`, the same id a drive would have.
    pub id: String,
    pub user_id: String,
    pub workspace_id: String,
    pub path: PathBuf,
    /// Team folders left out on this Mac (`/Support`).
    #[serde(default)]
    pub left_out: Vec<String>,
    /// Team folders being left out: they sync until their changes here have uploaded, then
    /// move to `left_out` (contracts/desktop.md, "Leaving a team folder out").
    #[serde(default)]
    pub leaving: Vec<Leaving>,
    /// The repo mounts as last read, so the rules are right from the first pass.
    #[serde(default)]
    pub repos: Vec<RepoMount>,
    #[serde(default)]
    pub added_at: String,
}

impl FolderRecord {
    /// The folder rules this record asks for.
    pub fn rules(&self) -> otterflo_sync::FolderRules {
        otterflo_sync::FolderRules {
            repos: self.repos.iter().map(|mount| mount.path.clone()).collect(),
            left_out: self.left_out.clone(),
            leaving: self.leaving.iter().map(|leaving| leaving.path.clone()).collect(),
        }
    }
}

/// A team folder being left out on this Mac (D27).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Leaving {
    /// `/Marketing`.
    pub path: String,
    /// "Also move its files here to the Trash": once it is left out, its folder here goes to
    /// the Trash (never with a git checkout inside).
    #[serde(default)]
    pub trash: bool,
}

/// Team folder paths compare without case, as storage names do.
fn same_team(a: &str, b: &str) -> bool {
    a.trim_end_matches('/').eq_ignore_ascii_case(b.trim_end_matches('/'))
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderList {
    #[serde(default)]
    pub paused: bool,
    #[serde(default)]
    pub folders: Vec<FolderRecord>,
}

/// `folders.json`.
pub struct Store {
    file: PathBuf,
    list: Mutex<FolderList>,
}

impl Store {
    pub fn load(file: PathBuf) -> Self {
        let list = std::fs::read(&file).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
        Self { file, list: Mutex::new(list) }
    }

    pub fn list(&self) -> FolderList {
        self.list.lock().unwrap().clone()
    }

    pub fn update(&self, change: impl FnOnce(&mut FolderList)) -> anyhow::Result<()> {
        let mut list = self.list.lock().unwrap();
        change(&mut list);
        crate::files::write_private(&self.file, &serde_json::to_vec_pretty(&*list)?)
    }
}

type Notifier = Arc<dyn Fn() + Send + Sync>;

/// What every running folder shares.
pub struct Shared {
    pub api: Api,
    pub api_url: String,
    /// This Mac's name, for labels and conflict copies.
    pub device: String,
    home: PathBuf,
    secrets: Arc<dyn SecretStore>,
    store: Arc<Store>,
    notifier: Mutex<Option<Notifier>>,
    git: tokio::sync::OnceCell<Option<Git>>,
    /// The roots' generated files and the agents' Connect switches (contracts/agents-anywhere.md).
    pub agent_files: Arc<AgentFiles>,
}

impl Shared {
    /// Something changed that the pages show (`sync` events).
    pub fn changed(&self) {
        let notifier = self.notifier.lock().unwrap().clone();
        if let Some(notifier) = notifier {
            notifier();
        }
    }

    pub fn token(&self, user_id: &str) -> Option<String> {
        self.secrets.get(user_id).ok().flatten()
    }

    /// The person's git, found once on the login shell's `PATH`.
    pub async fn git(&self) -> Option<Git> {
        self.git
            .get_or_init(|| async {
                let path = crate::claude_code::detect::shell_path_or_default().await;
                Git::find(&path)
            })
            .await
            .clone()
    }

    pub fn tilde(&self, path: &Path) -> String {
        repos::tilde(&self.home, path)
    }

    /// The person's home folder.
    pub fn home(&self) -> &Path {
        &self.home
    }

    pub fn save_repos(&self, id: &str, mounts: Vec<RepoMount>) {
        let _ = self.store.update(|list| {
            if let Some(record) = list.folders.iter_mut().find(|record| record.id == id) {
                record.repos = mounts;
            }
        });
    }

    /// The mirror left these team folders out (their changes uploaded): they move from
    /// `leaving` to `left_out`. Returns the ones whose files here go to the Trash.
    pub fn finished_leaving(&self, id: &str, teams: &[String]) -> Vec<String> {
        let mut trash = Vec::new();
        let _ = self.store.update(|list| {
            let Some(record) = list.folders.iter_mut().find(|record| record.id == id) else { return };
            for team in teams {
                if let Some(at) = record.leaving.iter().position(|leaving| same_team(&leaving.path, team)) {
                    let leaving = record.leaving.remove(at);
                    if leaving.trash {
                        trash.push(leaving.path);
                    }
                }
                if !record.left_out.iter().any(|other| same_team(other, team)) {
                    record.left_out.push(team.clone());
                }
            }
        });
        trash
    }

    #[cfg(test)]
    pub fn for_tests() -> Arc<Self> {
        let dir = std::env::temp_dir().join(format!("otterflo-folders-{}", std::process::id()));
        let secrets: Arc<dyn SecretStore> = Arc::new(crate::accounts::keychain::MemoryStore::default());
        let api_url = url::Url::parse("http://api.otterflo.localhost:4300").unwrap();
        let agent_files = AgentFiles::new(&api_url, "test", "Alex’s Mac", &dir, &dir, secrets.clone()).unwrap();
        Arc::new(Self {
            api: Api::new(url::Url::parse("http://api.otterflo.localhost:4300").unwrap(), "test").unwrap(),
            api_url: "http://api.otterflo.localhost:4300".into(),
            device: "Alex’s Mac".into(),
            home: dir.clone(),
            secrets,
            store: Arc::new(Store::load(dir.join("folders.json"))),
            notifier: Mutex::new(None),
            git: tokio::sync::OnceCell::new(),
            agent_files,
        })
    }
}

/// Every workspace folder on this Mac, and the running ones.
pub struct Folders {
    shared: Arc<Shared>,
    store: Arc<Store>,
    running: Mutex<HashMap<String, Arc<FolderSync>>>,
}

impl Folders {
    pub fn new(data_dir: &Path, home: &Path, api: Api, api_url: &str, device: &str, secrets: Arc<dyn SecretStore>, agent_files: Arc<AgentFiles>) -> Self {
        let store = Arc::new(Store::load(data_dir.join("folders.json")));
        let shared = Arc::new(Shared {
            api,
            api_url: api_url.trim_end_matches('/').to_string(),
            device: device.to_string(),
            home: home.to_path_buf(),
            secrets,
            store: store.clone(),
            notifier: Mutex::new(None),
            git: tokio::sync::OnceCell::new(),
            agent_files,
        });
        Self { shared, store, running: Mutex::new(HashMap::new()) }
    }

    pub fn set_notifier(&self, notifier: impl Fn() + Send + Sync + 'static) {
        *self.shared.notifier.lock().unwrap() = Some(Arc::new(notifier));
    }

    pub fn shared(&self) -> &Arc<Shared> {
        &self.shared
    }

    pub fn records(&self) -> Vec<FolderRecord> {
        self.store.list().folders
    }

    pub fn record(&self, id: &str) -> Option<FolderRecord> {
        self.records().into_iter().find(|record| record.id == id)
    }

    pub fn paused(&self) -> bool {
        self.store.list().paused
    }

    pub fn running(&self, id: &str) -> Option<Arc<FolderSync>> {
        self.running.lock().unwrap().get(id).cloned()
    }

    /// Starts a folder's sync, unless syncing is paused or it runs already.
    pub fn start(&self, record: &FolderRecord, workspace_name: &str) -> anyhow::Result<()> {
        if self.paused() {
            return Ok(());
        }
        if let Some(folder) = self.running(&record.id) {
            if folder.root == record.path {
                folder.set_workspace_name(workspace_name);
                return Ok(());
            }
            folder.stop();
        }
        // A folder that went away (moved, deleted, or on a drive that isn't connected) isn't made
        // again: everything would download into a new, empty one.
        if !record.path.is_dir() {
            anyhow::bail!("{} isn't there any more. Pick its folder again.", self.shared.tilde(&record.path));
        }
        let token = self.shared.token(&record.user_id).ok_or_else(|| anyhow::anyhow!("This account is signed out. Sign in again."))?;
        let folder = FolderSync::start(record, workspace_name, &token, self.shared.clone())?;
        self.running.lock().unwrap().insert(record.id.clone(), folder);
        let place = PlaceSpec {
            id: record.id.clone(),
            user_id: record.user_id.clone(),
            workspace_id: record.workspace_id.clone(),
            root: record.path.clone(),
            target: Target::Folder,
            // Skills are copied from the folder's own synced files.
            source: Some(record.path.clone()),
        };
        self.shared.agent_files.register(place);
        Ok(())
    }

    /// Keeps a new folder (replacing the workspace's old one) and starts it.
    pub fn add(&self, record: FolderRecord, workspace_name: &str) -> anyhow::Result<()> {
        if let Some(old) = self.record(&record.id).filter(|old| old.path != record.path) {
            if let Some(folder) = self.running.lock().unwrap().remove(&old.id) {
                folder.stop();
            }
            self.shared.agent_files.forget(&old.id);
            let _ = crate::agent_files::generated::remove_all(&old.path);
            crate::favorites::remove_folder(&old.path);
            release_locks(old.path.clone());
        }
        self.store.update(|list| {
            list.folders.retain(|other| other.id != record.id);
            list.folders.push(record.clone());
        })?;
        self.start(&record, workspace_name)
    }

    /// Stops a folder and forgets it. Its files stay, a design's own files unlocked (contracts/desktop.md,
    /// "Marks and locks on the drive"); only the generated map files go.
    pub fn remove(&self, id: &str) -> anyhow::Result<Option<FolderRecord>> {
        if let Some(folder) = self.running.lock().unwrap().remove(id) {
            folder.stop();
        }
        let record = self.record(id);
        self.store.update(|list| list.folders.retain(|other| other.id != id))?;
        if let Some(record) = &record {
            // Its generated files go, its switches turn off and the app's clients for it are deleted.
            self.shared.agent_files.forget(&record.id);
            let _ = crate::agent_files::generated::remove_all(&record.path);
            // The Favorites folder's links go; what they point at stays.
            crate::favorites::remove_folder(&record.path);
            release_locks(record.path.clone());
        }
        Ok(record)
    }

    /// Pause syncing: every folder stops until it is resumed.
    pub fn pause(&self, on: bool, names: &dyn Fn(&FolderRecord) -> String) -> anyhow::Result<()> {
        self.store.update(|list| list.paused = on)?;
        if on {
            for (_, folder) in self.running.lock().unwrap().drain() {
                folder.stop();
            }
        } else {
            for record in self.records() {
                if let Err(error) = self.start(&record, &names(&record)) {
                    tracing::warn!("folder {}: {error}", record.id);
                }
            }
        }
        Ok(())
    }

    /// Leaves a team folder out (D27), or adds it back ("Add", Undo). Leaving one out never
    /// strands a change: it syncs until its changes here have uploaded, and the mirror then
    /// leaves it out (`finished_leaving`), moving its files here to the Trash when `trash` says
    /// so. Adding one back works whether it was left out or still being left out.
    pub fn set_left_out(&self, id: &str, path: &str, left_out: bool, trash: bool) -> anyhow::Result<()> {
        // The record first, so a pass that finishes at once finds it there.
        self.store.update(|all| {
            let Some(record) = all.folders.iter_mut().find(|record| record.id == id) else { return };
            if !left_out {
                record.left_out.retain(|other| !same_team(other, path));
                record.leaving.retain(|leaving| !same_team(&leaving.path, path));
            } else if let Some(leaving) = record.leaving.iter_mut().find(|leaving| same_team(&leaving.path, path)) {
                leaving.trash = trash;
            } else if !record.left_out.iter().any(|other| same_team(other, path)) {
                record.leaving.push(Leaving { path: path.to_string(), trash });
            }
        })?;
        if let Some(folder) = self.running(id) {
            if left_out {
                folder.leave_out(path);
            } else {
                folder.add_back(path);
            }
        }
        Ok(())
    }

    /// The folder's sync state and pending changes (`syncStatus()`), without counting bytes.
    pub fn sync_state(&self, id: &str) -> (SyncState, u32) {
        if self.paused() {
            return (SyncState::Paused, 0);
        }
        let Some(folder) = self.running(id) else { return (SyncState::Error, 0) };
        let live = folder.live.lock().unwrap();
        let pending = live.pending_in("/") as u32;
        let state = if live.offline {
            SyncState::Offline
        } else if live.error.is_some() {
            SyncState::Error
        } else if live.passing || pending > 0 || live.passes == 0 {
            SyncState::Syncing
        } else {
            SyncState::Synced
        };
        (state, pending)
    }

    /// D18b's rows, from the folder's map and repos.
    pub fn rows(&self, id: &str) -> Vec<RowView> {
        let Some(record) = self.record(id) else { return Vec::new() };
        let folder = self.running(id);
        let map = folder.as_ref().and_then(|folder| folder.map()).unwrap_or_else(|| local_map(&record.path));
        let repos = folder.as_ref().map(|folder| folder.repos()).unwrap_or_else(|| record.repos.iter().cloned().map(repos::Repo::new).collect());
        let mounts: Vec<RepoMount> = repos.iter().map(|repo| repo.mount.clone()).collect();
        let rules = folder.as_ref().map(|folder| folder.rules()).unwrap_or_else(|| record.rules());
        let live = folder.as_ref().map(|folder| folder.live.clone());
        let space = folder.as_ref().and_then(|folder| folder.team_space());
        tree::rows(&map, &mounts)
            .into_iter()
            .map(|row| {
                let mut view = RowView {
                    name: row.name.clone(),
                    path: row.path.clone(),
                    depth: row.depth,
                    kind: row.kind,
                    kept_by: Some("otterflo"),
                    state: "upToDate".into(),
                    pending: 0,
                    branch: None,
                    changed: 0,
                    ahead: 0,
                    behind: 0,
                    progress: None,
                    message: None,
                    bytes: None,
                    repo_inside: false,
                    read_only: false,
                    cant_sync: Vec::new(),
                    local_path: None,
                    linked: None,
                    retry_at: None,
                };
                if row.kind == RowKind::Team {
                    let team = space.as_ref().and_then(|space| space.get(&row.path.to_lowercase()));
                    view.bytes = team.map(|team| team.bytes);
                    view.repo_inside = team.is_some_and(|team| team.git)
                        || mounts.iter().any(|mount| tree::inside(&mount.path, &row.path) || same_team(&mount.path, &row.path));
                }
                if row.kind == RowKind::Repo {
                    let repo = row.mount.as_ref().and_then(|mount| repos.iter().find(|repo| repo.mount.id == mount.id));
                    view.kept_by = Some("git");
                    if let Some(repo) = repo {
                        view.state = serde_json::to_value(repo.state).ok().and_then(|value| value.as_str().map(str::to_string)).unwrap_or_default();
                        view.branch = repo.branch.clone().or_else(|| Some(repo.mount.default_branch.clone()));
                        view.changed = repo.changed;
                        view.ahead = repo.ahead;
                        view.behind = repo.behind;
                        view.progress = repo.progress;
                        view.message = repo.message.clone();
                        view.retry_at = repo.retry_at_ms();
                    }
                    return view;
                }
                let left = row.kind == RowKind::Team && rules.is_left_out(&row.path);
                if left {
                    view.kept_by = None;
                    view.state = "leftOut".into();
                    return view;
                }
                // A folder that is a git checkout of the person's own: git keeps it (D24b).
                if repos::local_path(&record.path, &row.path).is_some_and(|dir| dir.join(".git").exists()) {
                    view.kept_by = Some("git");
                    view.state = "checkout".into();
                    return view;
                }
                if let Some(live) = &live {
                    let live = live.lock().unwrap();
                    view.read_only = live.read_only_teams.iter().any(|team| tree::inside(&row.path, team) || same_team(&row.path, team));
                    if row.kind == RowKind::Team {
                        view.cant_sync = cant_sync_in(&live.cant_sync, &row.path);
                    }
                }
                let pending = live.as_ref().map_or(0, |live| live.lock().unwrap().pending_in(&row.path)) as u32;
                if row.kind == RowKind::Team && rules.is_leaving(&row.path) {
                    // Its changes upload first (D27), then it is left out.
                    view.state = "leaving".into();
                    view.pending = pending;
                } else if pending > 0 {
                    view.state = "syncing".into();
                    view.pending = pending;
                }
                view
            })
            .collect()
    }

    /// Whether the folder `id` syncs `path` (a storage path): not at the folder's top, not on
    /// the "Never synced" list, and not covered by the folder rules (a repo, `node_modules`,
    /// `.gitignore` …). Claude Code's edits elsewhere aren't Otterflo's changes.
    pub fn syncs(&self, id: &str, path: &str) -> bool {
        let Some(record) = self.record(id) else { return false };
        let depth = path.split('/').filter(|part| !part.is_empty()).count();
        if depth <= 1 || otterflo_sync::never_synced::is_never_synced(path) {
            return false;
        }
        let rules = self.running(id).map(|folder| folder.rules()).unwrap_or_else(|| record.rules());
        otterflo_sync::folder_rules::Checker::new(&rules, DiskLook(record.path)).skip(path, false).is_none()
    }

    /// Stops the account's folders and forgets them. Their files stay.
    pub fn remove_user(&self, user_id: &str) {
        for record in self.records().into_iter().filter(|record| record.user_id == user_id) {
            let _ = self.remove(&record.id);
        }
    }
}

/// Unlocks a design's own files in a folder the app stops keeping, on a thread of its own: it reads the
/// whole folder.
fn release_locks(root: PathBuf) {
    std::thread::spawn(move || otterflo_sync::mirror::release_locks(&root));
}

/// What the folder rules see of a folder on disk, for checks outside a pass.
struct DiskLook(PathBuf);

impl otterflo_sync::folder_rules::Look for DiskLook {
    fn exists(&self, path: &str) -> bool {
        self.0.join(otterflo_sync::NameRules::for_this_os().local_top_relative(path)).symlink_metadata().is_ok()
    }

    fn gitignore(&self, folder: &str) -> Option<String> {
        let file = self.0.join(otterflo_sync::NameRules::for_this_os().local_top_relative(folder)).join(".gitignore");
        let meta = file.metadata().ok()?;
        (meta.is_file() && meta.len() <= 1024 * 1024).then(|| std::fs::read_to_string(file).ok()).flatten()
    }
}

/// The folder's own top-level folders, as a map, while the real one hasn't been read.
fn local_map(root: &Path) -> MapFolder {
    let mut children: Vec<MapFolder> = std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| !name.starts_with('.'))
        .map(|name| MapFolder { kind: "folder".into(), path: format!("/{name}"), name, size: None, children: None })
        .collect();
    children.sort_by_key(|child| child.name.to_lowercase());
    MapFolder { kind: "folder".into(), name: String::new(), path: "/".into(), size: None, children: Some(children) }
}

/// One of D18b's rows (`folderStatus().rows`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RowView {
    pub name: String,
    pub path: String,
    pub depth: u32,
    pub kind: RowKind,
    /// `otterflo` (the sync) or `git` (a repo folder, or a folder that is the person's own git
    /// checkout); none when left out.
    pub kept_by: Option<&'static str>,
    /// `upToDate`, `syncing`, `leaving` (its changes upload first, then it is left out),
    /// `leftOut` or `checkout` (the person's own git checkout) for folders; a repo's state for
    /// repos.
    pub state: String,
    pub pending: u32,
    pub branch: Option<String>,
    pub changed: u32,
    pub ahead: u32,
    pub behind: u32,
    pub progress: Option<f32>,
    pub message: Option<String>,
    /// A team folder's bytes on this Mac, once counted (D27's "Also move its files here to the
    /// Trash · 1.2 GB").
    pub bytes: Option<u64>,
    /// A team folder holds a repo folder or a git checkout: its files never go to the Trash.
    pub repo_inside: bool,
    /// In a team folder this person can only view: "Read only for you" (contracts/agents-anywhere.md,
    /// "Read only on the computer").
    pub read_only: bool,
    /// A team folder's "Can't sync" rows: what stays here because it is read only, with Show in Finder.
    pub cant_sync: Vec<CantSync>,
    /// A drive's repo (contracts/desktop.md, "Repo folders on a drive"): where Show in Finder
    /// goes, the clone (or what is in the way of its link, when that is what's blocked).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub local_path: Option<String>,
    /// A drive's repo: its link is in the drive (false while the path there isn't free yet).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked: Option<bool>,
    /// A failed repo's next try on its own, in milliseconds since 1970.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_at: Option<u64>,
}

impl RowView {
    /// A repo row from a repo's state, as D18b shows it: "git · <branch>" and its state.
    pub fn for_repo(name: String, path: String, depth: u32, repo: &repos::Repo) -> Self {
        Self {
            name,
            path,
            depth,
            kind: RowKind::Repo,
            kept_by: Some("git"),
            state: serde_json::to_value(repo.state).ok().and_then(|value| value.as_str().map(str::to_string)).unwrap_or_default(),
            pending: 0,
            branch: repo.branch.clone().or_else(|| Some(repo.mount.default_branch.clone())),
            changed: repo.changed,
            ahead: repo.ahead,
            behind: repo.behind,
            progress: repo.progress,
            message: repo.message.clone(),
            bytes: None,
            repo_inside: false,
            read_only: false,
            cant_sync: Vec::new(),
            local_path: None,
            linked: None,
            retry_at: repo.retry_at_ms(),
        }
    }
}

/// One "Can't sync" row: a new file, or a changed one kept as `<name> (changed on Alex's Mac).<ext>`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CantSync {
    pub path: String,
    pub message: String,
}

/// The mirror's read-only lines (`<path>: <why>`) inside one team folder.
fn cant_sync_in(lines: &[String], team: &str) -> Vec<CantSync> {
    lines
        .iter()
        .filter_map(|line| line.split_once(": "))
        .filter(|(path, _)| tree::inside(path, team) || same_team(path, team))
        .map(|(path, message)| CantSync { path: path.to_string(), message: message.to_string() })
        .collect()
}

impl RowView {
    pub fn is_copying(&self) -> bool {
        self.kind == RowKind::Repo && matches!(self.state.as_str(), "waiting" | "cloning")
    }
}

/// D18a's preview row.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanRow {
    pub name: String,
    pub path: String,
    pub depth: u32,
    pub kind: &'static str,
    pub repo: Option<PlanRepo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanRepo {
    pub repo: String,
    pub default_branch: String,
}

/// D18a's tree: team folders, and the way to each repo folder.
pub fn plan_rows(map: &MapFolder, mounts: &[RepoMount]) -> Vec<PlanRow> {
    tree::rows(map, mounts)
        .into_iter()
        .map(|row| PlanRow {
            kind: if row.kind == RowKind::Repo { "repo" } else { "folder" },
            repo: row.mount.map(|mount| PlanRepo { repo: mount.repo, default_branch: mount.default_branch }),
            name: row.name,
            path: row.path,
            depth: row.depth,
        })
        .collect()
}

/// Whether a repo state still counts as "copying" (D18b's "1 repo still copying").
pub fn copying(state: RepoState) -> bool {
    matches!(state, RepoState::Waiting | RepoState::Cloning)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn records_round_trip_without_a_token() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::load(dir.path().join("folders.json"));
        let record = FolderRecord {
            id: "u1.w1".into(),
            user_id: "u1".into(),
            workspace_id: "w1".into(),
            path: dir.path().join("Code/acme"),
            left_out: vec!["/Support".into()],
            leaving: vec![Leaving { path: "/Marketing".into(), trash: true }],
            repos: vec![],
            added_at: "2026-11-27T10:00:00Z".into(),
        };
        store.update(|list| list.folders.push(record.clone())).unwrap();
        let again = Store::load(dir.path().join("folders.json"));
        assert_eq!(again.list().folders, [record]);
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(dir.path().join("folders.json")).unwrap().permissions().mode() & 0o777, 0o600);
    }

    #[test]
    fn cant_sync_rows_are_the_read_only_lines_in_their_team_folder() {
        let lines = [
            "/Finance/q3.md: Finance is read only for you".to_string(),
            "/Finance/budget (changed on Alex’s Mac).xlsx: Finance is read only for you, so your change to budget.xlsx stayed on this computer as budget (changed on Alex’s Mac).xlsx.".to_string(),
            "/Finances/other.md: Finances is read only for you".to_string(),
        ];
        let rows = cant_sync_in(&lines, "/finance");
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0], CantSync { path: "/Finance/q3.md".into(), message: "Finance is read only for you".into() });
        assert!(rows[1].message.starts_with("Finance is read only for you, so your change to budget.xlsx"));
        let json = serde_json::to_value(&rows[0]).unwrap();
        assert_eq!(json["path"], "/Finance/q3.md");
    }

    #[test]
    fn rows_show_left_out_team_folders_and_repo_state() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("acme");
        for folder in ["General", "Development/Tasks", "Support"] {
            std::fs::create_dir_all(root.join(folder)).unwrap();
        }
        let folders = Folders::new(
            dir.path(),
            dir.path(),
            Api::new(url::Url::parse("http://api.otterflo.localhost:4300").unwrap(), "test").unwrap(),
            "http://api.otterflo.localhost:4300",
            "Alex’s Mac",
            Arc::new(crate::accounts::keychain::MemoryStore::default()),
            test_agent_files(dir.path()),
        );
        let mount =
            RepoMount { id: "m1".into(), path: "/Development/web".into(), repo: "acme/web".into(), default_branch: "main".into(), status: "connected".into() };
        folders
            .store
            .update(|list| {
                list.folders.push(FolderRecord {
                    id: "u1.w1".into(),
                    user_id: "u1".into(),
                    workspace_id: "w1".into(),
                    path: root.clone(),
                    left_out: vec!["/support".into()],
                    leaving: vec![Leaving { path: "/General".into(), trash: false }],
                    repos: vec![mount],
                    added_at: String::new(),
                })
            })
            .unwrap();
        let rows = folders.rows("u1.w1");
        let shown: Vec<(&str, &str, Option<&str>)> = rows.iter().map(|row| (row.path.as_str(), row.state.as_str(), row.kept_by)).collect();
        assert_eq!(
            shown,
            [
                ("/Development", "upToDate", Some("otterflo")),
                ("/Development/web", "waiting", Some("git")),
                ("/General", "leaving", Some("otterflo")),
                ("/Support", "leftOut", None),
            ]
        );
        assert!(rows[0].repo_inside, "Development holds a repo folder");
        assert!(!rows[2].repo_inside);
        assert_eq!(rows[1].branch.as_deref(), Some("main"));
        assert!(rows[1].is_copying());
        let json = serde_json::to_value(&rows[1]).unwrap();
        assert_eq!(json["keptBy"], "git");
        assert_eq!(json["kind"], "repo");
        assert_eq!(serde_json::to_value(&rows[0]).unwrap()["repoInside"], true);
    }

    fn test_agent_files(dir: &Path) -> Arc<AgentFiles> {
        let api_url = url::Url::parse("http://api.otterflo.localhost:4300").unwrap();
        AgentFiles::new(&api_url, "test", "Alex’s Mac", dir, dir, Arc::new(crate::accounts::keychain::MemoryStore::default())).unwrap()
    }

    fn folders_with(root: &Path) -> (Folders, String) {
        let folders = Folders::new(
            root,
            root,
            Api::new(url::Url::parse("http://api.otterflo.localhost:4300").unwrap(), "test").unwrap(),
            "http://api.otterflo.localhost:4300",
            "Alex’s Mac",
            Arc::new(crate::accounts::keychain::MemoryStore::default()),
            test_agent_files(root),
        );
        let record = FolderRecord {
            id: "u1.w1".into(),
            user_id: "u1".into(),
            workspace_id: "w1".into(),
            path: root.join("acme"),
            left_out: vec![],
            leaving: vec![],
            repos: vec![],
            added_at: String::new(),
        };
        folders.store.update(|list| list.folders.push(record)).unwrap();
        (folders, "u1.w1".into())
    }

    #[test]
    fn leaving_out_waits_for_the_mirror_then_records_it() {
        let dir = tempfile::tempdir().unwrap();
        let (folders, id) = folders_with(dir.path());
        folders.set_left_out(&id, "/Marketing", true, true).unwrap();
        folders.set_left_out(&id, "/marketing", true, false).unwrap();
        let record = folders.record(&id).unwrap();
        assert_eq!(record.leaving, [Leaving { path: "/Marketing".into(), trash: false }], "once; the last answer about the Trash wins");
        assert!(record.left_out.is_empty(), "not until its changes have uploaded");
        assert_eq!(record.rules().leaving, ["/Marketing"]);

        // The mirror says it is left out: recorded, with what goes to the Trash.
        folders.set_left_out(&id, "/Sales", true, true).unwrap();
        let trash = folders.shared().finished_leaving(&id, &["/Marketing".into(), "/Sales".into()]);
        assert_eq!(trash, ["/Sales"]);
        let record = folders.record(&id).unwrap();
        assert!(record.leaving.is_empty());
        assert_eq!(record.left_out, ["/Marketing", "/Sales"]);
        // One left out already stays so.
        folders.set_left_out(&id, "/Sales", true, false).unwrap();
        assert!(folders.record(&id).unwrap().leaving.is_empty());
    }

    #[test]
    fn adding_back_works_while_leaving_and_once_left_out() {
        let dir = tempfile::tempdir().unwrap();
        let (folders, id) = folders_with(dir.path());
        folders.set_left_out(&id, "/General", true, false).unwrap();
        folders.set_left_out(&id, "/General", false, false).unwrap();
        assert!(folders.record(&id).unwrap().leaving.is_empty());
        // Added back before the mirror finished: nothing to record, nothing to the Trash.
        assert!(folders.shared().finished_leaving(&id, &[]).is_empty());
        folders.set_left_out(&id, "/Support", true, false).unwrap();
        folders.shared().finished_leaving(&id, &["/Support".into()]);
        folders.set_left_out(&id, "/support", false, false).unwrap();
        let record = folders.record(&id).unwrap();
        assert!(record.left_out.is_empty() && record.leaving.is_empty());
    }

    #[test]
    fn a_team_folder_that_is_a_git_checkout_is_kept_by_git() {
        let dir = tempfile::tempdir().unwrap();
        let (folders, id) = folders_with(dir.path());
        let root = dir.path().join("acme");
        std::fs::create_dir_all(root.join("Design/.git")).unwrap();
        std::fs::create_dir_all(root.join("General")).unwrap();
        let rows = folders.rows(&id);
        let design = rows.iter().find(|row| row.name == "Design").unwrap();
        assert_eq!((design.state.as_str(), design.kept_by), ("checkout", Some("git")));
        assert_eq!(rows.iter().find(|row| row.name == "General").unwrap().state, "upToDate");
    }
}
