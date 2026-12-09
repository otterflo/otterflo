//! Repo folders (contracts/desktop.md, "Repo folders" and "Repo folders on a drive"): each mounted
//! repo cloned by the person's own git, and its state for D18b. A workspace folder clones each one
//! at its path inside the folder, where the sync never enters (`otterflo_sync::folder_rules`); a
//! drive clones them outside the drive and links them in (`crate::drives::repos`). `RepoSet` is
//! what both keep: the mounts, one clone at a time in path order, `git status` and `git fetch` on
//! their schedule, Pull and Try again.

use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use otterflo_sync::never_synced::is_never_synced_name;
use serde::Serialize;

use super::git::{self, Git, Status};
use crate::api::RepoMount;

const STATUS_EVERY: Duration = Duration::from_secs(2 * 60);
const FETCH_EVERY: Duration = Duration::from_secs(10 * 60);
const FETCH_AT_MOST: Duration = Duration::from_secs(60);

/// D18b's "On this Mac" for a repo folder.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RepoState {
    /// Another repo is cloning first.
    Waiting,
    Cloning,
    /// Files changed here and not committed.
    Changes,
    /// Commits on GitHub not here, nothing changed here: Pull.
    Behind,
    /// Commits here not pushed, nothing else.
    Ahead,
    UpToDate,
    /// The path isn't free.
    Blocked,
    /// Git failed.
    Failed,
}

/// One repo folder, as this Mac has it.
#[derive(Debug, Clone)]
pub struct Repo {
    pub mount: RepoMount,
    pub state: RepoState,
    pub branch: Option<String>,
    pub changed: u32,
    pub ahead: u32,
    pub behind: u32,
    /// 0 to 1 while cloning.
    pub progress: Option<f32>,
    /// Why, for `blocked` and `failed`; git's last line for a failed pull.
    pub message: Option<String>,
    pub checked: Option<Instant>,
    pub fetched: Option<Instant>,
}

impl Repo {
    pub fn new(mount: RepoMount) -> Self {
        Self { mount, state: RepoState::Waiting, branch: None, changed: 0, ahead: 0, behind: 0, progress: None, message: None, checked: None, fetched: None }
    }

    /// The state from `git status`.
    pub fn apply(&mut self, status: &Status) {
        self.branch = status.branch.clone();
        self.changed = status.changed;
        self.ahead = status.ahead;
        self.behind = status.behind;
        self.progress = None;
        self.message = None;
        self.state = state_of(status);
        self.checked = Some(Instant::now());
    }
}

pub fn state_of(status: &Status) -> RepoState {
    if status.changed > 0 {
        RepoState::Changes
    } else if status.behind > 0 {
        RepoState::Behind
    } else if status.ahead > 0 {
        RepoState::Ahead
    } else {
        RepoState::UpToDate
    }
}

/// Where a mount's folder is inside the workspace folder, or none for a path that could leave it.
/// On Windows, names Windows can't hold are their look-alikes, as the sync engine has them
/// (`otterflo_sync::NameRules`).
pub fn local_path(root: &Path, mount_path: &str) -> Option<PathBuf> {
    if mount_path.split('/').any(|part| part == ".." || part == ".") {
        return None;
    }
    // Its team folder by the name it has here (`Favorites (team)`: otterflo_sync::names), then name
    // by name, so the path has the OS's own separators.
    let relative: PathBuf = otterflo_sync::NameRules::for_this_os().local_top_relative(mount_path).split('/').filter(|part| !part.is_empty()).collect();
    let relative = relative.as_path();
    let mut parts = relative.components().peekable();
    parts.peek()?;
    if !relative.components().all(|part| matches!(part, Component::Normal(_))) {
        return None;
    }
    Some(root.join(relative))
}

/// `~/Code/acme`: a path as the person knows it, under their home folder.
pub fn tilde(home: &Path, path: &Path) -> String {
    crate::platform::display_path(home, path)
}

/// Where a set of repo mounts is checked out on this Mac.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Layout {
    /// Each mount's checkout is `<root>/<mount path>`.
    pub root: PathBuf,
    /// Clones are made in `<clones>/<mount id>`, then moved into place.
    pub clones: PathBuf,
    /// The person's home folder, for messages (`~/Code/acme/Development/web`).
    pub home: PathBuf,
}

impl Layout {
    /// A workspace folder's: its repos at their paths, cloned in `.otterflo-sync/clones`.
    pub fn for_folder(root: &Path, home: &Path) -> Self {
        Self { root: root.to_path_buf(), clones: root.join(otterflo_sync::mirror::WORK_DIR).join("clones"), home: home.to_path_buf() }
    }

    /// Where a mount's checkout is, or none for a path that could leave the root.
    pub fn checkout(&self, mount: &RepoMount) -> Option<PathBuf> {
        local_path(&self.root, &mount.path)
    }

    /// The checkout's path as the person knows it.
    pub fn shown(&self, mount: &RepoMount) -> String {
        tilde(&self.home, &self.checkout(mount).unwrap_or_else(|| self.root.clone()))
    }
}

/// What is at a repo folder's path now.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Spot {
    /// Nothing: clone.
    Free,
    /// An empty folder (never-synced names don't count): clone.
    Empty,
    /// A checkout of this repo already.
    Same,
    /// Anything else: blocked.
    Taken,
}

pub async fn examine(git: &Git, dest: &Path, repo: &str) -> Spot {
    let Ok(meta) = std::fs::symlink_metadata(dest) else { return Spot::Free };
    if !meta.is_dir() {
        return Spot::Taken;
    }
    if dest.join(".git").exists() {
        return match git.origin(dest).await {
            Some(origin) if git::same_repo(&origin, repo) => Spot::Same,
            _ => Spot::Taken,
        };
    }
    let Ok(entries) = std::fs::read_dir(dest) else { return Spot::Taken };
    let busy = entries.flatten().any(|entry| !is_never_synced_name(&entry.file_name().to_string_lossy()));
    if busy { Spot::Taken } else { Spot::Empty }
}

/// Why a clone didn't happen.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CloneError {
    Blocked(String),
    Failed(String),
}

/// The sentence for a repo folder's path that isn't free.
pub fn not_empty(shown: &str) -> String {
    format!("{shown} isn't empty. Move what's there, then try again.")
}

/// Clones `mount` at its checkout in `layout` with the person's git: into `<clones>/<mount id>`
/// first, then moved into place, so a half-made clone never sits at the path. `shown` is the path
/// as the person knows it, for messages.
pub async fn clone_into(git: &Git, layout: &Layout, mount: &RepoMount, shown: &str, progress: impl Fn(f32)) -> Result<(), CloneError> {
    let dest = layout.checkout(mount).ok_or_else(|| CloneError::Failed("That repo folder's path can't be used here.".into()))?;
    let blocked = || CloneError::Blocked(not_empty(shown));
    match examine(git, &dest, &mount.repo).await {
        Spot::Same => return Ok(()),
        Spot::Taken => return Err(blocked()),
        Spot::Free | Spot::Empty => {}
    }
    if !mount.id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') || mount.id.is_empty() {
        return Err(CloneError::Failed("That repo mount's id isn't one Otterflo makes.".into()));
    }
    // Git runs in the clones' folder, which is made before anything else.
    std::fs::create_dir_all(&layout.clones).map_err(|error| CloneError::Failed(error.to_string()))?;
    let mut url = None;
    for address in git::addresses(&mount.repo) {
        if git.reachable(&layout.clones, &address).await {
            url = Some(address);
            break;
        }
    }
    let url = url.ok_or_else(|| {
        CloneError::Failed(format!("Your git can't reach {} on GitHub. Check that you can clone it in Terminal, then try again.", mount.repo))
    })?;
    let temp = layout.clones.join(&mount.id);
    let _ = std::fs::remove_dir_all(&temp);
    if let Err(message) = git.clone(&layout.clones, &url, &temp, progress).await {
        let _ = std::fs::remove_dir_all(&temp);
        return Err(CloneError::Failed(message));
    }
    place(git, &temp, &dest, &mount.repo).await.map_err(|_| {
        let _ = std::fs::remove_dir_all(&temp);
        blocked()
    })
}

/// Moves a finished clone to its path, if the path is still free.
async fn place(git: &Git, temp: &Path, dest: &Path, repo: &str) -> Result<(), ()> {
    match examine(git, dest, repo).await {
        Spot::Free => {
            if let Some(parent) = dest.parent() {
                std::fs::create_dir_all(parent).map_err(|_| ())?;
            }
        }
        Spot::Empty => {
            for entry in std::fs::read_dir(dest).map_err(|_| ())?.flatten() {
                let _ = std::fs::remove_file(entry.path());
            }
            std::fs::remove_dir(dest).map_err(|_| ())?;
        }
        Spot::Same | Spot::Taken => return Err(()),
    }
    std::fs::rename(temp, dest).map_err(|_| ())
}

/// Something the pages show changed.
pub type Changed<'a> = &'a (dyn Fn() + Sync);

/// The repos of one workspace folder or drive, by mount id, as this Mac has them.
#[derive(Debug, Default)]
pub struct RepoSet {
    repos: Mutex<BTreeMap<String, Repo>>,
}

impl RepoSet {
    pub fn new(mounts: impl IntoIterator<Item = RepoMount>) -> Self {
        Self { repos: Mutex::new(mounts.into_iter().map(|mount| (mount.id.clone(), Repo::new(mount))).collect()) }
    }

    pub fn mounts(&self) -> Vec<RepoMount> {
        self.repos.lock().unwrap().values().map(|repo| repo.mount.clone()).collect()
    }

    pub fn list(&self) -> Vec<Repo> {
        self.repos.lock().unwrap().values().cloned().collect()
    }

    /// The repo at a mount path (`/Development/web`), in any letter case.
    pub fn by_path(&self, path: &str) -> Option<Repo> {
        let path = path.trim_end_matches('/');
        self.repos.lock().unwrap().values().find(|repo| repo.mount.path.trim_end_matches('/').eq_ignore_ascii_case(path)).cloned()
    }

    /// The mounts as read now: new ones wait to clone, gone ones go. Returns whether anything
    /// changed, and the mounts that went.
    pub fn set_mounts(&self, mounts: &[RepoMount]) -> (bool, Vec<RepoMount>) {
        let mut repos = self.repos.lock().unwrap();
        let before: Vec<RepoMount> = repos.values().map(|repo| repo.mount.clone()).collect();
        let gone: Vec<RepoMount> = before.iter().filter(|old| !mounts.iter().any(|mount| mount.id == old.id)).cloned().collect();
        repos.retain(|id, _| mounts.iter().any(|mount| &mount.id == id));
        for mount in mounts {
            match repos.get_mut(&mount.id) {
                Some(repo) => repo.mount = mount.clone(),
                None => {
                    repos.insert(mount.id.clone(), Repo::new(mount.clone()));
                }
            }
        }
        let after: Vec<RepoMount> = repos.values().map(|repo| repo.mount.clone()).collect();
        (before != after, gone)
    }

    /// "Try again" on a repo that is blocked or failed: it waits for the next pass.
    pub fn retry(&self, id: &str) {
        self.update(id, |repo| {
            repo.state = RepoState::Waiting;
            repo.message = None;
        });
    }

    pub fn update(&self, id: &str, change: impl FnOnce(&mut Repo)) {
        if let Some(repo) = self.repos.lock().unwrap().get_mut(id) {
            change(repo);
        }
    }

    /// Clones what isn't cloned (one at a time, in path order) and checks each repo's state:
    /// `git status` every 2 minutes, `git fetch` every 10 (and, with `now`, a status now and a
    /// fetch when the last is over a minute old). Blocked and failed repos wait for Try again
    /// (`retry` lists their ids). Returns whether a clone finished.
    pub async fn keep(&self, git: &Git, layout: &Layout, now: bool, retry: &[String], stopped: &(dyn Fn() -> bool + Sync), changed: Changed<'_>) -> bool {
        let mut mounts = self.mounts();
        mounts.sort_by(|a, b| a.path.cmp(&b.path));
        let mut cloned = false;
        for mount in mounts {
            if stopped() {
                break;
            }
            let Some(dest) = layout.checkout(&mount) else { continue };
            let (state, checked, fetched) = match self.repos.lock().unwrap().get(&mount.id) {
                Some(repo) => (repo.state, repo.checked, repo.fetched),
                None => continue,
            };
            let stuck = matches!(state, RepoState::Blocked | RepoState::Failed) && !retry.contains(&mount.id);
            if stuck {
                continue;
            }
            if !dest.join(".git").exists() {
                cloned |= self.clone_one(git, layout, &mount, changed).await;
                continue;
            }
            let fetch_due = fetched.is_none_or(|at| at.elapsed() > FETCH_EVERY) || (now && fetched.is_none_or(|at| at.elapsed() > FETCH_AT_MOST));
            if fetch_due {
                let _ = git.fetch(&dest).await;
                self.update(&mount.id, |repo| repo.fetched = Some(Instant::now()));
            }
            if now || fetch_due || checked.is_none_or(|at| at.elapsed() > STATUS_EVERY) || matches!(state, RepoState::Waiting) {
                self.check(git, layout, &mount, changed).await;
            }
        }
        cloned
    }

    /// `git status` in a repo, and its state from that.
    pub async fn check(&self, git: &Git, layout: &Layout, mount: &RepoMount, changed: Changed<'_>) {
        let Some(dest) = layout.checkout(mount) else { return };
        let status = git.status(&dest).await;
        let moved = {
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
        if moved {
            changed();
        }
    }

    /// Clones one repo, saying how far it got. Returns whether it is there now.
    async fn clone_one(&self, git: &Git, layout: &Layout, mount: &RepoMount, changed: Changed<'_>) -> bool {
        self.update(&mount.id, |repo| {
            repo.state = RepoState::Cloning;
            repo.progress = Some(0.0);
            repo.message = None;
        });
        changed();
        let last = Mutex::new(0.0f32);
        let result = clone_into(git, layout, mount, &layout.shown(mount), |done| {
            let mut last = last.lock().unwrap();
            if done - *last >= 0.02 || done >= 1.0 {
                *last = done;
                self.update(&mount.id, |repo| repo.progress = Some(done));
                changed();
            }
        })
        .await;
        let done = result.is_ok();
        let (state, message) = match result {
            Ok(()) => {
                self.check(git, layout, mount, changed).await;
                changed();
                return done;
            }
            Err(CloneError::Blocked(message)) => (RepoState::Blocked, message),
            Err(CloneError::Failed(message)) => (RepoState::Failed, message),
        };
        self.update(&mount.id, |repo| {
            repo.state = state;
            repo.progress = None;
            repo.message = Some(message);
        });
        changed();
        done
    }

    /// `git pull --ff-only` in a repo, then its state again.
    pub async fn pull(&self, git: &Git, layout: &Layout, id: &str, changed: Changed<'_>) -> Result<(), String> {
        let mount = self.repos.lock().unwrap().get(id).map(|repo| repo.mount.clone()).ok_or("That repo isn't here.")?;
        let dest = layout.checkout(&mount).ok_or("That repo folder's path can't be used here.")?;
        let result = git.pull(&dest).await;
        self.check(git, layout, &mount, changed).await;
        changed();
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mount(id: &str, path: &str, repo: &str) -> RepoMount {
        RepoMount { id: id.into(), path: path.into(), repo: repo.into(), default_branch: "main".into(), status: "connected".into() }
    }

    #[test]
    fn a_mount_path_never_leaves_the_folder() {
        let root = Path::new("/Users/alex/Code/acme");
        assert_eq!(local_path(root, "/Development/web"), Some(root.join("Development/web")));
        assert_eq!(local_path(root, "/Favorites/web"), Some(root.join("Favorites (team)/web")));
        assert_eq!(local_path(root, "/Development/../../etc"), None);
        assert_eq!(local_path(root, "/"), None);
        assert_eq!(local_path(root, ""), None);
    }

    #[test]
    fn states_follow_git() {
        let status = |changed, ahead, behind| Status { branch: Some("main".into()), changed, ahead, behind };
        assert_eq!(state_of(&status(4, 1, 2)), RepoState::Changes);
        assert_eq!(state_of(&status(0, 1, 2)), RepoState::Behind);
        assert_eq!(state_of(&status(0, 3, 0)), RepoState::Ahead);
        assert_eq!(state_of(&status(0, 0, 0)), RepoState::UpToDate);
        assert_eq!(serde_json::to_string(&RepoState::UpToDate).unwrap(), "\"upToDate\"");
    }

    #[cfg(unix)]
    #[test]
    fn layouts_name_paths_as_the_person_knows_them() {
        let home = Path::new("/Users/alex");
        let folder = Layout::for_folder(&home.join("Code/acme"), home);
        assert_eq!(folder.clones, home.join("Code/acme/.otterflo-sync/clones"));
        assert_eq!(folder.shown(&mount("m1", "/Development/web", "acme/web")), "~/Code/acme/Development/web");
        assert_eq!(tilde(home, home), "~");
        assert_eq!(tilde(home, Path::new("/Volumes/x")), "/Volumes/x");
    }

    #[test]
    fn mounts_come_and_go() {
        let set = RepoSet::new([mount("m1", "/Development/web", "acme/web")]);
        assert_eq!(set.set_mounts(&[mount("m1", "/Development/web", "acme/web")]), (false, vec![]));
        let (changed, gone) = set.set_mounts(&[mount("m2", "/Development/api", "acme/api")]);
        assert!(changed);
        assert_eq!(gone, [mount("m1", "/Development/web", "acme/web")]);
        assert_eq!(set.by_path("/development/API/").unwrap().state, RepoState::Waiting);
        set.update("m2", |repo| repo.state = RepoState::Failed);
        set.retry("m2");
        assert_eq!(set.list()[0].state, RepoState::Waiting);
    }

    #[tokio::test]
    async fn clones_in_place_and_never_over_someone_elses_files() {
        let dir = tempfile::tempdir().unwrap();
        let Some(git) = super::super::git::tests_support::local_github(dir.path()) else { return };
        super::super::git::tests_support::origin_at(dir.path(), &dir.path().join("github/acme/web.git"));
        let root = dir.path().join("acme");
        let layout = Layout::for_folder(&root, dir.path());
        std::fs::create_dir_all(root.join("Development/web")).unwrap();
        std::fs::write(root.join("Development/web/.DS_Store"), b"").unwrap();
        let web = mount("m1", "/Development/web", "acme/web");
        clone_into(&git, &layout, &web, "~/Code/acme/Development/web", |_| {}).await.unwrap();
        assert!(root.join("Development/web/README.md").is_file());
        assert!(!root.join(".otterflo-sync/clones/m1").exists(), "moved into place");
        // Already there: nothing to do.
        clone_into(&git, &layout, &web, "~/Code/acme/Development/web", |_| {}).await.unwrap();

        // Someone's files at the path: blocked, and nothing is touched.
        std::fs::create_dir_all(root.join("Development/api")).unwrap();
        std::fs::write(root.join("Development/api/mine.md"), b"mine").unwrap();
        let api = mount("m2", "/Development/api", "acme/web");
        assert_eq!(
            clone_into(&git, &layout, &api, "~/Code/acme/Development/api", |_| {}).await,
            Err(CloneError::Blocked("~/Code/acme/Development/api isn't empty. Move what's there, then try again.".into()))
        );
        assert_eq!(std::fs::read(root.join("Development/api/mine.md")).unwrap(), b"mine");

        // A repo git can't reach fails with a sentence, and leaves nothing behind.
        let missing = mount("m3", "/Development/mobile", "acme/missing");
        match clone_into(&git, &layout, &missing, "~/Code/acme/Development/mobile", |_| {}).await {
            Err(CloneError::Failed(message)) => assert!(message.contains("acme/missing"), "{message}"),
            other => panic!("{other:?}"),
        }
        assert!(!root.join("Development/mobile").exists());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_set_clones_checks_and_waits_for_try_again() {
        let dir = tempfile::tempdir().unwrap();
        let Some(git) = super::super::git::tests_support::local_github(dir.path()) else { return };
        super::super::git::tests_support::origin_at(dir.path(), &dir.path().join("github/acme/web.git"));
        let layout = Layout { root: dir.path().join("repos/Acme"), clones: dir.path().join("repos/.clones"), home: dir.path().to_path_buf() };
        std::fs::create_dir_all(dir.path().join("repos/Acme/Development/api")).unwrap();
        std::fs::write(dir.path().join("repos/Acme/Development/api/mine.md"), b"mine").unwrap();
        let set = RepoSet::new([mount("m1", "/Development/web", "acme/web"), mount("m2", "/Development/api", "acme/web")]);
        let told = std::sync::atomic::AtomicUsize::new(0);
        let changed = || {
            told.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        };
        assert!(set.keep(&git, &layout, false, &[], &|| false, &changed).await);
        assert!(told.load(std::sync::atomic::Ordering::Relaxed) > 0);
        let web = set.by_path("/Development/web").unwrap();
        assert_eq!((web.state, web.branch.as_deref()), (RepoState::UpToDate, Some("main")));
        let api = set.by_path("/Development/api").unwrap();
        assert_eq!(api.state, RepoState::Blocked);
        assert_eq!(api.message.as_deref(), Some("~/repos/Acme/Development/api isn't empty. Move what's there, then try again."));

        // Blocked stays blocked until Try again, which clones once the path is free.
        std::fs::remove_file(dir.path().join("repos/Acme/Development/api/mine.md")).unwrap();
        set.keep(&git, &layout, false, &[], &|| false, &changed).await;
        assert_eq!(set.by_path("/Development/api").unwrap().state, RepoState::Blocked);
        set.retry("m2");
        set.keep(&git, &layout, false, &["m2".into()], &|| false, &changed).await;
        assert_eq!(set.by_path("/Development/api").unwrap().state, RepoState::UpToDate);
        assert!(set.pull(&git, &layout, "m1", &changed).await.is_ok());
    }
}
