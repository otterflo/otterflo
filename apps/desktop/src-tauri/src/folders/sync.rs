//! One running workspace folder: the engine's mirror with the folder rules, the repo folders
//! and their git, and the generated workspace map (contracts/desktop.md, "Workspace folder").
//! The mirror runs on its own task (`Mirror::run_with`); a second task keeps the repos and the
//! map: the mounts every 5 minutes, one clone at a time, `git status` every 2 minutes, `git
//! fetch` every 10, the map when folders change.
//!
//! Leaving a team folder out (D26–D28) goes through the mirror's rules: the folder syncs until
//! its changes here have uploaded, then the mirror leaves it out and the listener records it,
//! moving its files here to the Trash when the person asked.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use otterflo_sync::{ApiCredentials, Engine, EngineConfig, FeedStatus, FolderRules, Mirror, MirrorListener, MirrorReport, SyncError};
use tokio::sync::{Notify, watch};

use super::git::Git;
use super::repos::{self, CloneError, Repo, RepoState};
use super::tree::{MapAnswer, MapFolder};
use super::{FolderRecord, Shared, map_files};
use crate::api::RepoMount;

const MOUNTS_EVERY: Duration = Duration::from_secs(5 * 60);
const STATUS_EVERY: Duration = Duration::from_secs(2 * 60);
const FETCH_EVERY: Duration = Duration::from_secs(10 * 60);
const FETCH_AT_MOST: Duration = Duration::from_secs(60);
const MAP_AT_MOST: Duration = Duration::from_secs(60);
const MAP_EVERY: Duration = Duration::from_secs(30 * 60);
const SPACE_FOR: Duration = Duration::from_secs(5 * 60);
/// How often the housekeeping task wakes with nothing asked of it.
const TICK: Duration = Duration::from_secs(5);

/// What the mirror is doing, from its listener.
#[derive(Debug, Default)]
pub struct Live {
    pub passing: bool,
    /// Paths changed here that no pass has finished, with when each was seen (a counter).
    pub pending: BTreeMap<String, u64>,
    seen: u64,
    pass_started_at: u64,
    pub error: Option<String>,
    pub offline: bool,
    pub map_due: bool,
    pub passes: u64,
    /// The repo folders' paths, in lower case, so changes inside them aren't pending.
    pub repo_paths: Vec<String>,
}

impl Live {
    /// Changes the pending count leaves out: the folder's top (team folders themselves, and
    /// files there, which never sync), the engine's and the map's folders, repo folders, and
    /// what never syncs by name.
    fn ignores(&self, path: &str) -> bool {
        let lower = path.to_lowercase();
        let depth = path.split('/').filter(|part| !part.is_empty()).count();
        depth <= 1
            || lower.starts_with("/.otterflo")
            || self.repo_paths.iter().any(|repo| lower == *repo || lower.starts_with(&format!("{repo}/")))
            || path.split('/').any(|part| {
                otterflo_sync::folder_rules::GENERATED_FOLDERS.contains(&part)
                    || otterflo_sync::folder_rules::VERSION_CONTROL.contains(&part)
                    || otterflo_sync::never_synced::is_never_synced_name(part)
            })
    }

    /// Pending paths in a folder (`/Marketing`), or everywhere for `/`.
    pub fn pending_in(&self, folder: &str) -> usize {
        let folder = folder.trim_end_matches('/').to_lowercase();
        if folder.is_empty() {
            return self.pending.len();
        }
        self.pending.keys().filter(|path| path.to_lowercase() == folder || path.to_lowercase().starts_with(&format!("{folder}/"))).count()
    }
}

/// The mirror's listener: keeps `Live` and tells the app.
struct Listener {
    /// The folder's id and root, for the team folders the mirror leaves out.
    id: String,
    root: PathBuf,
    live: Arc<Mutex<Live>>,
    shared: Arc<Shared>,
    last_told: Mutex<Option<Instant>>,
}

impl Listener {
    /// Team folders whose changes uploaded are left out now: recorded, and their files here
    /// moved to the Trash when the person ticked it, unless a git checkout is inside (the person's
    /// own work, which only they move). This runs before the next pass can start, with the folder
    /// already left out, so nothing reads the files' going as deletes.
    fn left_out(&self, teams: &[String]) {
        for team in self.shared.finished_leaving(&self.id, teams) {
            let Some(dir) = repos::local_path(&self.root, &team) else { continue };
            if !dir.is_dir() {
                continue;
            }
            if holds_git(&dir) {
                tracing::warn!("folder {}: {team} holds a git checkout, so its files stay", self.id);
                continue;
            }
            if let Err(error) = crate::files::move_to_trash(&dir) {
                tracing::warn!("folder {}: {error}", self.id);
            }
        }
    }
}

impl Listener {
    fn tell(&self, now: bool) {
        let mut last = self.last_told.lock().unwrap();
        if now || last.is_none_or(|at| at.elapsed() > Duration::from_secs(1)) {
            *last = Some(Instant::now());
            drop(last);
            self.shared.changed();
        }
    }
}

impl MirrorListener for Listener {
    fn changed_here(&self, paths: &[String]) {
        {
            let mut live = self.live.lock().unwrap();
            for path in paths {
                if live.ignores(path) {
                    continue;
                }
                live.seen += 1;
                let seen = live.seen;
                live.pending.insert(path.clone(), seen);
            }
        }
        self.tell(false);
    }

    fn feed_status(&self, status: FeedStatus) {
        let offline = matches!(status, FeedStatus::Offline { .. });
        let changed = {
            let mut live = self.live.lock().unwrap();
            let changed = live.offline != offline;
            live.offline = offline;
            changed
        };
        if changed {
            self.tell(true);
        }
    }

    fn pass_started(&self) {
        let mut live = self.live.lock().unwrap();
        live.passing = true;
        live.pass_started_at = live.seen;
    }

    fn pass_ended(&self, result: &Result<MirrorReport, SyncError>) {
        {
            let mut live = self.live.lock().unwrap();
            live.passing = false;
            live.passes += 1;
            match result {
                Ok(report) => {
                    let until = live.pass_started_at;
                    for team in &report.left_out {
                        let team = team.to_lowercase();
                        live.pending.retain(|path, _| {
                            let path = path.to_lowercase();
                            path != team && !path.starts_with(&format!("{team}/"))
                        });
                    }
                    let failed: Vec<String> = report.errors.iter().filter_map(|error| error.split(": ").next().map(str::to_string)).collect();
                    live.pending.retain(|path, seen| *seen > until || failed.iter().any(|f| f == path));
                    live.error = None;
                    live.offline = false;
                    if !(report.created_local_folders.is_empty()
                        && report.created_remote_folders.is_empty()
                        && report.moved_local.is_empty()
                        && report.deleted_local.is_empty()
                        && report.deleted_remote.is_empty())
                    {
                        live.map_due = true;
                    }
                }
                Err(SyncError::Offline { .. }) => live.offline = true,
                Err(error) => live.error = Some(error.to_string()),
            }
        }
        if let Ok(report) = result
            && !report.left_out.is_empty()
        {
            self.left_out(&report.left_out);
        }
        self.tell(true);
    }
}

/// A running workspace folder.
pub struct FolderSync {
    pub id: String,
    pub root: PathBuf,
    pub user_id: String,
    pub workspace_id: String,
    workspace_name: Mutex<String>,
    shared: Arc<Shared>,
    mirror: Arc<Mirror>,
    pub live: Arc<Mutex<Live>>,
    repos: Mutex<BTreeMap<String, Repo>>,
    /// The map as JSON, for D18b's rows, and when it was read.
    map: Mutex<Option<MapFolder>>,
    stop: watch::Sender<bool>,
    poke: Notify,
    /// Asked of the housekeeping task: read the mounts and check every repo now.
    asked: Mutex<Asked>,
    space: Mutex<Option<(Instant, Space)>>,
}

/// What is in the folder on this Mac, counted at most every 5 minutes.
#[derive(Debug, Clone, Default)]
pub struct Space {
    pub total: u64,
    /// By team folder path, in lower case (`/marketing`).
    pub teams: BTreeMap<String, TeamSpace>,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct TeamSpace {
    pub bytes: u64,
    /// A git checkout is somewhere inside (`.git`).
    pub git: bool,
}

#[derive(Debug, Default)]
struct Asked {
    refresh: bool,
    retry: Vec<String>,
}

impl FolderSync {
    /// Opens the folder's engine and starts it: the mirror and the housekeeping task.
    pub fn start(record: &FolderRecord, workspace_name: &str, token: &str, shared: Arc<Shared>) -> anyhow::Result<Arc<Self>> {
        std::fs::create_dir_all(&record.path)?;
        super::check::Owner::new(&record.user_id, &record.workspace_id).write(&record.path)?;
        let credentials = Arc::new(ApiCredentials::new(&shared.api_url, &record.workspace_id, token));
        let engine = Engine::open(
            EngineConfig {
                workspace_id: record.workspace_id.clone(),
                state_dir: Mirror::state_dir_for(&record.path).to_string_lossy().into_owned(),
                temp_dir: None,
                device_name: Some(shared.device.clone()),
                cache_max_bytes: None,
                display_name: Some(workspace_name.to_string()),
            },
            credentials,
        )?;
        let rules = record.rules();
        let mirror = Arc::new(Mirror::with_rules(engine, &record.path, rules)?);
        let live =
            Arc::new(Mutex::new(Live { repo_paths: record.repos.iter().map(|mount| mount.path.to_lowercase()).collect(), map_due: true, ..Live::default() }));
        let (stop, stopped) = watch::channel(false);
        let folder = Arc::new(Self {
            id: record.id.clone(),
            root: record.path.clone(),
            user_id: record.user_id.clone(),
            workspace_id: record.workspace_id.clone(),
            workspace_name: Mutex::new(workspace_name.to_string()),
            shared: shared.clone(),
            mirror: mirror.clone(),
            live: live.clone(),
            repos: Mutex::new(record.repos.iter().cloned().map(|mount| (mount.id.clone(), Repo::new(mount))).collect()),
            map: Mutex::new(None),
            stop,
            poke: Notify::new(),
            asked: Mutex::new(Asked { refresh: true, retry: Vec::new() }),
            space: Mutex::new(None),
        });
        let listener = Arc::new(Listener { id: record.id.clone(), root: record.path.clone(), live, shared, last_told: Mutex::new(None) });
        let id = folder.id.clone();
        let running = mirror.clone();
        let mirror_stop = stopped.clone();
        tokio::spawn(async move {
            if let Err(error) = running.run_with(mirror_stop, listener).await {
                tracing::warn!("folder {id}: the sync stopped: {error}");
            }
        });
        let keeper = folder.clone();
        tokio::spawn(async move { keeper.housekeeping(stopped).await });
        Ok(folder)
    }

    /// Stops syncing. The folder and everything in it stay.
    pub fn stop(&self) {
        let _ = self.stop.send(true);
        self.poke.notify_one();
    }

    pub fn set_workspace_name(&self, name: &str) {
        *self.workspace_name.lock().unwrap() = name.to_string();
    }

    pub fn engine_state_dir(&self) -> PathBuf {
        Mirror::state_dir_for(&self.root)
    }

    pub fn conflicts(&self) -> Vec<otterflo_sync::SyncConflict> {
        self.mirror.engine().conflicts().unwrap_or_default()
    }

    /// The rules as they are now, for the app's own checks (Claude Code's edits).
    pub fn rules(&self) -> FolderRules {
        self.mirror.rules().unwrap_or_default()
    }

    /// Leaves a team folder out once its changes here have uploaded: a pass now.
    pub fn leave_out(&self, path: &str) {
        self.mirror.update_rules(|rules| rules.leave_out(path));
        self.mirror.sync_soon();
    }

    /// Adds a team folder back, left out or still being left out: a pass now.
    pub fn add_back(&self, path: &str) {
        self.mirror.update_rules(|rules| rules.add_back(path));
        self.mirror.sync_soon();
    }

    fn mounts(&self) -> Vec<RepoMount> {
        self.repos.lock().unwrap().values().map(|repo| repo.mount.clone()).collect()
    }

    /// The repo mounts changed: the rules follow (the team folders left out stay as they are).
    fn apply_rules(&self) {
        let mounts = self.mounts();
        self.live.lock().unwrap().repo_paths = mounts.iter().map(|mount| mount.path.to_lowercase()).collect();
        self.mirror.update_rules(|rules| rules.repos = mounts.into_iter().map(|mount| mount.path).collect());
        self.poke.notify_one();
    }

    /// Asks for the mounts and every repo's state now (D18b opened), and a fetch when the last
    /// one is over a minute old.
    pub fn refresh(&self) {
        self.asked.lock().unwrap().refresh = true;
        self.poke.notify_one();
    }

    /// "Try again" on a repo that is blocked or failed.
    pub fn retry(&self, mount_id: &str) {
        if let Some(repo) = self.repos.lock().unwrap().get_mut(mount_id) {
            repo.state = RepoState::Waiting;
            repo.message = None;
        }
        self.asked.lock().unwrap().retry.push(mount_id.to_string());
        self.poke.notify_one();
    }

    pub fn repos(&self) -> Vec<Repo> {
        self.repos.lock().unwrap().values().cloned().collect()
    }

    pub fn map(&self) -> Option<MapFolder> {
        self.map.lock().unwrap().clone()
    }

    /// Bytes in the folder, its repos included, counted at most every 5 minutes.
    pub async fn space_used(&self) -> Option<u64> {
        if let Some((at, space)) = &*self.space.lock().unwrap()
            && at.elapsed() < SPACE_FOR
        {
            return Some(space.total);
        }
        let root = self.root.clone();
        let space = tokio::task::spawn_blocking(move || folder_space(&root)).await.ok()?;
        let total = space.total;
        *self.space.lock().unwrap() = Some((Instant::now(), space));
        Some(total)
    }

    /// Each team folder's bytes here and whether a git checkout is inside, as last counted.
    pub fn team_space(&self) -> Option<BTreeMap<String, TeamSpace>> {
        self.space.lock().unwrap().as_ref().map(|(_, space)| space.teams.clone())
    }

    /// `git pull --ff-only` in a repo folder, then its state again.
    pub async fn pull(&self, mount_id: &str) -> Result<(), String> {
        let git = self.shared.git().await.ok_or_else(|| "Git isn't installed on this Mac.".to_string())?;
        let mount = self.repos.lock().unwrap().get(mount_id).map(|repo| repo.mount.clone()).ok_or("That repo isn't in this folder.")?;
        let dest = repos::local_path(&self.root, &mount.path).ok_or("That repo folder's path can't be used here.")?;
        let result = git.pull(&dest).await;
        self.check_repo(&git, &mount).await;
        self.shared.changed();
        result
    }

    async fn housekeeping(self: Arc<Self>, mut stopped: watch::Receiver<bool>) {
        let mut mounts_read: Option<Instant> = None;
        let mut map_written: Option<Instant> = None;
        loop {
            if *stopped.borrow() {
                break;
            }
            let asked = std::mem::take(&mut *self.asked.lock().unwrap());
            if asked.refresh || mounts_read.is_none_or(|at| at.elapsed() > MOUNTS_EVERY) {
                if self.read_mounts().await {
                    self.live.lock().unwrap().map_due = true;
                }
                mounts_read = Some(Instant::now());
            }
            if let Some(git) = self.shared.git().await {
                self.keep_repos(&git, asked.refresh, &asked.retry, &stopped).await;
            }
            let map_due = self.live.lock().unwrap().map_due;
            let map_ready = map_written.is_none_or(|at| at.elapsed() > MAP_AT_MOST);
            if (map_due && map_ready) || map_written.is_none_or(|at| at.elapsed() > MAP_EVERY) {
                if self.write_map().await {
                    self.live.lock().unwrap().map_due = false;
                }
                map_written = Some(Instant::now());
            }
            tokio::select! {
                _ = stopped.changed() => {}
                _ = self.poke.notified() => {}
                _ = tokio::time::sleep(TICK) => {}
            }
        }
    }

    /// Reads the repo mounts. Returns whether they changed.
    async fn read_mounts(&self) -> bool {
        let Some(token) = self.shared.token(&self.user_id) else { return false };
        let Ok(mounts) = self.shared.api.repos(&token, &self.workspace_id).await else { return false };
        let mounts: Vec<RepoMount> = mounts.into_iter().filter(|mount| repos::local_path(&self.root, &mount.path).is_some()).collect();
        let changed = {
            let mut repos = self.repos.lock().unwrap();
            let before: Vec<RepoMount> = repos.values().map(|repo| repo.mount.clone()).collect();
            repos.retain(|id, _| mounts.iter().any(|mount| &mount.id == id));
            for mount in &mounts {
                match repos.get_mut(&mount.id) {
                    Some(repo) => repo.mount = mount.clone(),
                    None => {
                        repos.insert(mount.id.clone(), Repo::new(mount.clone()));
                    }
                }
            }
            let after: Vec<RepoMount> = repos.values().map(|repo| repo.mount.clone()).collect();
            before != after
        };
        if changed {
            self.apply_rules();
            self.shared.save_repos(&self.id, self.mounts());
            self.shared.changed();
        }
        changed
    }

    /// Clones what isn't cloned (one at a time, in path order), and checks each repo's state.
    async fn keep_repos(&self, git: &Git, now: bool, retry: &[String], stopped: &watch::Receiver<bool>) {
        let mut mounts = self.mounts();
        mounts.sort_by(|a, b| a.path.cmp(&b.path));
        for mount in mounts {
            if *stopped.borrow() {
                return;
            }
            let Some(dest) = repos::local_path(&self.root, &mount.path) else { continue };
            let (state, checked, fetched) = match self.repos.lock().unwrap().get(&mount.id) {
                Some(repo) => (repo.state, repo.checked, repo.fetched),
                None => continue,
            };
            let stuck = matches!(state, RepoState::Blocked | RepoState::Failed) && !retry.contains(&mount.id);
            if stuck {
                continue;
            }
            if !dest.join(".git").exists() {
                self.clone_repo(git, &mount).await;
                continue;
            }
            let fetch_due = fetched.is_none_or(|at| at.elapsed() > FETCH_EVERY) || (now && fetched.is_none_or(|at| at.elapsed() > FETCH_AT_MOST));
            if fetch_due {
                let _ = git.fetch(&dest).await;
                if let Some(repo) = self.repos.lock().unwrap().get_mut(&mount.id) {
                    repo.fetched = Some(Instant::now());
                }
            }
            if now || fetch_due || checked.is_none_or(|at| at.elapsed() > STATUS_EVERY) {
                self.check_repo(git, &mount).await;
            }
        }
    }

    async fn check_repo(&self, git: &Git, mount: &RepoMount) {
        let Some(dest) = repos::local_path(&self.root, &mount.path) else { return };
        let status = git.status(&dest).await;
        let changed = {
            let mut repos = self.repos.lock().unwrap();
            let Some(repo) = repos.get_mut(&mount.id) else { return };
            let before = (repo.state, repo.branch.clone(), repo.changed, repo.ahead, repo.behind);
            match status {
                Ok(status) => repo.apply(&status),
                Err(message) => {
                    repo.state = RepoState::Failed;
                    repo.message = Some(message);
                }
            }
            before != (repo.state, repo.branch.clone(), repo.changed, repo.ahead, repo.behind)
        };
        if changed {
            self.shared.changed();
        }
    }

    async fn clone_repo(&self, git: &Git, mount: &RepoMount) {
        self.set_repo(&mount.id, |repo| {
            repo.state = RepoState::Cloning;
            repo.progress = Some(0.0);
            repo.message = None;
        });
        let shown = self.shared.tilde(&repos::local_path(&self.root, &mount.path).unwrap_or_default());
        let last = Mutex::new(0.0f32);
        let result = repos::clone_into(git, &self.root, mount, &shown, |done| {
            let mut last = last.lock().unwrap();
            if done - *last >= 0.02 || done >= 1.0 {
                *last = done;
                self.set_repo(&mount.id, |repo| repo.progress = Some(done));
                self.shared.changed();
            }
        })
        .await;
        match result {
            Ok(()) => {
                self.check_repo(git, mount).await;
                self.live.lock().unwrap().map_due = true;
            }
            Err(CloneError::Blocked(message)) => self.set_repo(&mount.id, |repo| {
                repo.state = RepoState::Blocked;
                repo.progress = None;
                repo.message = Some(message);
            }),
            Err(CloneError::Failed(message)) => self.set_repo(&mount.id, |repo| {
                repo.state = RepoState::Failed;
                repo.progress = None;
                repo.message = Some(message);
            }),
        }
        self.shared.changed();
    }

    fn set_repo(&self, id: &str, change: impl FnOnce(&mut Repo)) {
        if let Some(repo) = self.repos.lock().unwrap().get_mut(id) {
            change(repo);
        }
    }

    /// Reads the map (JSON for D18b, Markdown for agents) and writes the root's files.
    async fn write_map(&self) -> bool {
        let Some(token) = self.shared.token(&self.user_id) else { return false };
        if let Ok(value) = self.shared.api.workspace_map(&token, &self.workspace_id, 10).await
            && let Ok(answer) = serde_json::from_value::<MapAnswer>(value)
        {
            *self.map.lock().unwrap() = Some(answer.folder);
            self.shared.changed();
        }
        let Ok(markdown) = self.shared.api.workspace_map_markdown(&token, &self.workspace_id).await else { return false };
        let name = self.workspace_name.lock().unwrap().clone();
        let mut mounts = self.mounts();
        mounts.sort_by(|a, b| a.path.cmp(&b.path));
        let repos: Vec<(String, String, String)> = mounts.into_iter().map(|mount| (mount.path, mount.repo, mount.default_branch)).collect();
        let body = format!("{}\n{}", map_files::note(&name, &self.shared.device, &repos), markdown.trim_start());
        let root = self.root.clone();
        matches!(tokio::task::spawn_blocking(move || map_files::write(&root, &body)).await, Ok(Ok(_)))
    }
}

/// Bytes of every file under `root`, leaving out the engine's own folder, in all and by team
/// folder (with whether a git checkout is inside each).
fn folder_space(root: &Path) -> Space {
    let mut space = Space::default();
    // Each folder still to read, with its team folder's key (none at the top).
    let mut pending: Vec<(PathBuf, Option<String>)> = vec![(root.to_path_buf(), None)];
    while let Some((dir, team)) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else { continue };
            let name = entry.file_name();
            let team = team.clone().or_else(|| kind.is_dir().then(|| format!("/{}", name.to_string_lossy()).to_lowercase()));
            if let Some(team) = &team
                && name == ".git"
            {
                space.teams.entry(team.clone()).or_default().git = true;
            }
            if kind.is_dir() {
                if dir == root && name == otterflo_sync::mirror::WORK_DIR {
                    continue;
                }
                if let Some(team) = &team {
                    space.teams.entry(team.clone()).or_default();
                }
                pending.push((entry.path(), team));
            } else if kind.is_file() {
                let bytes = entry.metadata().map(|meta| meta.len()).unwrap_or(0);
                space.total += bytes;
                if let Some(team) = team {
                    space.teams.entry(team).or_default().bytes += bytes;
                }
            }
        }
    }
    space
}

/// Whether a git checkout is anywhere in `dir` (a `.git` folder or file), itself included.
pub fn holds_git(dir: &Path) -> bool {
    let mut pending = vec![dir.to_path_buf()];
    while let Some(dir) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            if entry.file_name() == ".git" {
                return true;
            }
            if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                pending.push(entry.path());
            }
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn changes_inside_repos_and_generated_folders_are_never_pending() {
        let live = Live { repo_paths: vec!["/development/web".into()], ..Live::default() };
        assert!(live.ignores("/Development/web/src/app.ts"));
        assert!(live.ignores("/Development/web"));
        assert!(live.ignores("/Marketing/site/node_modules/react/index.js"));
        assert!(live.ignores("/Marketing/.DS_Store"));
        assert!(live.ignores("/.otterflo/MAP.md"));
        assert!(live.ignores("/CLAUDE.md"));
        assert!(!live.ignores("/Marketing/plan.md"));
        assert!(!live.ignores("/Development/website/a.md"));
        assert!(live.ignores("/Marketing"), "a team folder itself");
    }

    #[test]
    fn pending_counts_by_folder() {
        let mut live = Live::default();
        for (seen, path) in ["/Marketing/a.md", "/Marketing/b/c.md", "/Sales/d.md"].iter().enumerate() {
            live.pending.insert(path.to_string(), seen as u64);
        }
        assert_eq!(live.pending_in("/Marketing"), 2);
        assert_eq!(live.pending_in("/marketing/"), 2);
        assert_eq!(live.pending_in("/Market"), 0);
        assert_eq!(live.pending_in("/"), 3);
    }

    #[test]
    fn a_pass_clears_what_it_saw_and_keeps_what_came_after_or_failed() {
        let live = Arc::new(Mutex::new(Live::default()));
        let shared = Shared::for_tests();
        let listener = Listener { id: "u1.w1".into(), root: PathBuf::from("/nowhere"), live: live.clone(), shared, last_told: Mutex::new(None) };
        listener.changed_here(&["/Marketing/a.md".into(), "/Marketing/b.md".into()]);
        listener.pass_started();
        listener.changed_here(&["/Marketing/c.md".into()]);
        let report = MirrorReport { errors: vec!["/Marketing/b.md: the storage service is busy".into()], ..MirrorReport::default() };
        listener.pass_ended(&Ok(report));
        let pending: Vec<String> = live.lock().unwrap().pending.keys().cloned().collect();
        assert_eq!(pending, ["/Marketing/b.md", "/Marketing/c.md"]);
        listener.pass_ended(&Err(SyncError::Offline { message: "down".into() }));
        assert!(live.lock().unwrap().offline);
        listener.feed_status(FeedStatus::Live);
        assert!(!live.lock().unwrap().offline);
    }

    #[test]
    fn a_team_folder_left_out_has_nothing_pending() {
        let live = Arc::new(Mutex::new(Live::default()));
        let listener =
            Listener { id: "u1.w1".into(), root: PathBuf::from("/nowhere"), live: live.clone(), shared: Shared::for_tests(), last_told: Mutex::new(None) };
        listener.changed_here(&["/Marketing/a.md".into(), "/Sales/b.md".into()]);
        listener.pass_started();
        listener.changed_here(&["/Marketing/c.md".into()]);
        listener.pass_ended(&Ok(MirrorReport { left_out: vec!["/Marketing".into()], ..MirrorReport::default() }));
        let pending: Vec<String> = live.lock().unwrap().pending.keys().cloned().collect();
        assert_eq!(pending, Vec::<String>::new(), "what came after it was left out never uploads");
    }

    #[test]
    fn counts_each_team_folder_and_the_checkouts_in_it() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for (path, bytes) in [("Marketing/plan.md", 10), ("Marketing/site/index.md", 5), ("Development/web/.git/HEAD", 3), ("CLAUDE.md", 7)] {
            std::fs::create_dir_all(root.join(path).parent().unwrap()).unwrap();
            std::fs::write(root.join(path), vec![b'x'; bytes]).unwrap();
        }
        std::fs::create_dir_all(root.join(".otterflo-sync")).unwrap();
        std::fs::write(root.join(".otterflo-sync/state.sqlite3"), vec![0; 100]).unwrap();
        std::fs::create_dir_all(root.join("Support")).unwrap();
        let space = folder_space(root);
        assert_eq!(space.total, 25);
        assert_eq!(space.teams["/marketing"].bytes, 15);
        assert!(!space.teams["/marketing"].git);
        assert!(space.teams["/development"].git);
        assert_eq!(space.teams["/support"].bytes, 0);
        assert!(holds_git(&root.join("Development")));
        assert!(!holds_git(&root.join("Marketing")));
    }
}
