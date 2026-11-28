//! Workspace folders (contracts/desktop.md, "Workspace folder"; boards D18a and D18b): a
//! workspace kept in a real folder the person picks, instead of a drive. The app runs each
//! folder's sync itself, with the engine's mirror and the folder rules (`otterflo_sync`), clones
//! its repo folders with the person's own git, and writes the workspace map at its root.
//!
//! - `check`: choosing the folder (empty, or one that already matches; never another sync's).
//! - `sync`: one running folder: the mirror, the repos, the map.
//! - `git`, `repos`: the person's git, and each repo folder's state.
//! - `map_files`: the generated `AGENTS.md` and `CLAUDE.md`.
//! - `tree`: D18a's preview and D18b's rows.
//! - `picker`: the macOS folder picker.
//!
//! The folders' records are `folders.json` in the app's data folder (0600): never a token.

pub mod check;
pub mod git;
pub mod map_files;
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
    /// The repo mounts as last read, so the rules are right from the first pass.
    #[serde(default)]
    pub repos: Vec<RepoMount>,
    #[serde(default)]
    pub added_at: String,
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
        match path.strip_prefix(&self.home) {
            Ok(rest) if rest.as_os_str().is_empty() => "~".into(),
            Ok(rest) => format!("~/{}", rest.display()),
            Err(_) => path.display().to_string(),
        }
    }

    pub fn save_repos(&self, id: &str, mounts: Vec<RepoMount>) {
        let _ = self.store.update(|list| {
            if let Some(record) = list.folders.iter_mut().find(|record| record.id == id) {
                record.repos = mounts;
            }
        });
    }

    #[cfg(test)]
    pub fn for_tests() -> Arc<Self> {
        let dir = std::env::temp_dir().join(format!("otterflo-folders-{}", std::process::id()));
        Arc::new(Self {
            api: Api::new(url::Url::parse("http://api.otterflo.localhost:4300").unwrap(), "test").unwrap(),
            api_url: "http://api.otterflo.localhost:4300".into(),
            device: "Alex’s Mac".into(),
            home: dir.clone(),
            secrets: Arc::new(crate::accounts::keychain::MemoryStore::default()),
            store: Arc::new(Store::load(dir.join("folders.json"))),
            notifier: Mutex::new(None),
            git: tokio::sync::OnceCell::new(),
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
    pub fn new(data_dir: &Path, home: &Path, api: Api, api_url: &str, device: &str, secrets: Arc<dyn SecretStore>) -> Self {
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
        Ok(())
    }

    /// Keeps a new folder (replacing the workspace's old one) and starts it.
    pub fn add(&self, record: FolderRecord, workspace_name: &str) -> anyhow::Result<()> {
        if let Some(old) = self.record(&record.id).filter(|old| old.path != record.path) {
            map_files::remove(&old.path);
        }
        self.store.update(|list| {
            list.folders.retain(|other| other.id != record.id);
            list.folders.push(record.clone());
        })?;
        self.start(&record, workspace_name)
    }

    /// Stops a folder and forgets it. Its files stay; only the generated map files go.
    pub fn remove(&self, id: &str) -> anyhow::Result<Option<FolderRecord>> {
        if let Some(folder) = self.running.lock().unwrap().remove(id) {
            folder.stop();
        }
        let record = self.record(id);
        self.store.update(|list| list.folders.retain(|other| other.id != id))?;
        if let Some(record) = &record {
            map_files::remove(&record.path);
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

    pub fn set_left_out(&self, id: &str, path: &str, left_out: bool) -> anyhow::Result<()> {
        let list = match self.running(id) {
            Some(folder) => folder.set_left_out(path, left_out),
            None => {
                let mut list = self.record(id).map(|record| record.left_out).unwrap_or_default();
                list.retain(|other| !other.eq_ignore_ascii_case(path));
                if left_out {
                    list.push(path.to_string());
                }
                list
            }
        };
        self.store.update(|all| {
            if let Some(record) = all.folders.iter_mut().find(|record| record.id == id) {
                record.left_out = list;
            }
        })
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
        let left_out = folder.as_ref().map(|folder| folder.left_out()).unwrap_or(record.left_out.clone());
        let live = folder.as_ref().map(|folder| folder.live.clone());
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
                };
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
                    }
                    return view;
                }
                let left = row.kind == RowKind::Team && left_out.iter().any(|path| path.eq_ignore_ascii_case(&row.path));
                let checkout = repos::local_path(&record.path, &row.path).is_some_and(|dir| dir.join(".git").exists());
                if left || checkout {
                    view.kept_by = None;
                    view.state = "leftOut".into();
                    if checkout && !left {
                        view.message = Some("A git repo here: git keeps it".into());
                    }
                    return view;
                }
                let pending = live.as_ref().map_or(0, |live| live.lock().unwrap().pending_in(&row.path)) as u32;
                if pending > 0 {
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
        let rules = self.running(id).map(|folder| folder.rules()).unwrap_or_else(|| otterflo_sync::FolderRules {
            repos: record.repos.iter().map(|mount| mount.path.clone()).collect(),
            left_out: record.left_out.clone(),
        });
        otterflo_sync::folder_rules::Checker::new(&rules, DiskLook(record.path)).skip(path, false).is_none()
    }

    /// Stops the account's folders and forgets them. Their files stay.
    pub fn remove_user(&self, user_id: &str) {
        for record in self.records().into_iter().filter(|record| record.user_id == user_id) {
            let _ = self.remove(&record.id);
        }
    }
}

/// What the folder rules see of a folder on disk, for checks outside a pass.
struct DiskLook(PathBuf);

impl otterflo_sync::folder_rules::Look for DiskLook {
    fn exists(&self, path: &str) -> bool {
        self.0.join(path.trim_start_matches('/')).symlink_metadata().is_ok()
    }

    fn gitignore(&self, folder: &str) -> Option<String> {
        let file = self.0.join(folder.trim_start_matches('/')).join(".gitignore");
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
    /// `otterflo` (the sync) or `git`; none when left out.
    pub kept_by: Option<&'static str>,
    /// `upToDate`, `syncing` or `leftOut` for folders; a repo's state for repos.
    pub state: String,
    pub pending: u32,
    pub branch: Option<String>,
    pub changed: u32,
    pub ahead: u32,
    pub behind: u32,
    pub progress: Option<f32>,
    pub message: Option<String>,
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
                ("/General", "upToDate", Some("otterflo")),
                ("/Support", "leftOut", None),
            ]
        );
        assert_eq!(rows[1].branch.as_deref(), Some("main"));
        assert!(rows[1].is_copying());
        let json = serde_json::to_value(&rows[1]).unwrap();
        assert_eq!(json["keptBy"], "git");
        assert_eq!(json["kind"], "repo");
    }
}
