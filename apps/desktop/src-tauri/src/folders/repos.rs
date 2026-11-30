//! A workspace folder's repo folders (contracts/desktop.md, "Repo folders"): each mounted repo
//! cloned at its path by the person's own git, and its state for D18b. The sync never enters
//! them (`otterflo_sync::folder_rules`).

use std::path::{Component, Path, PathBuf};
use std::time::Instant;

use otterflo_sync::never_synced::is_never_synced_name;
use serde::Serialize;

use super::git::{self, Git, Status};
use crate::api::RepoMount;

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
pub fn local_path(root: &Path, mount_path: &str) -> Option<PathBuf> {
    let relative = Path::new(mount_path.trim_start_matches('/'));
    let mut parts = relative.components().peekable();
    parts.peek()?;
    if !relative.components().all(|part| matches!(part, Component::Normal(_))) {
        return None;
    }
    Some(root.join(relative))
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

/// Clones `mount` at its path inside `root` with the person's git: into
/// `<root>/.otterflo-sync/clones/<mount id>` first, then moved into place, so a half-made clone
/// never sits at the path. `shown` is the path as the person knows it, for messages.
pub async fn clone_into(git: &Git, root: &Path, mount: &RepoMount, shown: &str, progress: impl Fn(f32)) -> Result<(), CloneError> {
    let dest = local_path(root, &mount.path).ok_or_else(|| CloneError::Failed("That repo folder's path can't be used here.".into()))?;
    let blocked = || CloneError::Blocked(format!("{shown} isn't empty. Move what's there, then try again."));
    match examine(git, &dest, &mount.repo).await {
        Spot::Same => return Ok(()),
        Spot::Taken => return Err(blocked()),
        Spot::Free | Spot::Empty => {}
    }
    if !mount.id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') || mount.id.is_empty() {
        return Err(CloneError::Failed("That repo mount's id isn't one Otterflo makes.".into()));
    }
    let mut url = None;
    for address in git::addresses(&mount.repo) {
        if git.reachable(root, &address).await {
            url = Some(address);
            break;
        }
    }
    let url = url.ok_or_else(|| {
        CloneError::Failed(format!("Your git can't reach {} on GitHub. Check that you can clone it in Terminal, then try again.", mount.repo))
    })?;
    let temp = root.join(otterflo_sync::mirror::WORK_DIR).join("clones").join(&mount.id);
    let _ = std::fs::remove_dir_all(&temp);
    std::fs::create_dir_all(temp.parent().expect("a parent")).map_err(|error| CloneError::Failed(error.to_string()))?;
    if let Err(message) = git.clone(root, &url, &temp, progress).await {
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

    #[tokio::test]
    async fn clones_in_place_and_never_over_someone_elses_files() {
        let dir = tempfile::tempdir().unwrap();
        let Some(git) = super::super::git::tests_support::local_github(dir.path()) else { return };
        super::super::git::tests_support::origin_at(dir.path(), &dir.path().join("github/acme/web.git"));
        let root = dir.path().join("acme");
        std::fs::create_dir_all(root.join("Development/web")).unwrap();
        std::fs::write(root.join("Development/web/.DS_Store"), b"").unwrap();
        let web = mount("m1", "/Development/web", "acme/web");
        clone_into(&git, &root, &web, "~/Code/acme/Development/web", |_| {}).await.unwrap();
        assert!(root.join("Development/web/README.md").is_file());
        assert!(!root.join(".otterflo-sync/clones/m1").exists(), "moved into place");
        // Already there: nothing to do.
        clone_into(&git, &root, &web, "~/Code/acme/Development/web", |_| {}).await.unwrap();

        // Someone's files at the path: blocked, and nothing is touched.
        std::fs::create_dir_all(root.join("Development/api")).unwrap();
        std::fs::write(root.join("Development/api/mine.md"), b"mine").unwrap();
        let api = mount("m2", "/Development/api", "acme/web");
        assert_eq!(
            clone_into(&git, &root, &api, "~/Code/acme/Development/api", |_| {}).await,
            Err(CloneError::Blocked("~/Code/acme/Development/api isn't empty. Move what's there, then try again.".into()))
        );
        assert_eq!(std::fs::read(root.join("Development/api/mine.md")).unwrap(), b"mine");

        // A repo git can't reach fails with a sentence, and leaves nothing behind.
        let missing = mount("m3", "/Development/mobile", "acme/missing");
        match clone_into(&git, &root, &missing, "~/Code/acme/Development/mobile", |_| {}).await {
            Err(CloneError::Failed(message)) => assert!(message.contains("acme/missing"), "{message}"),
            other => panic!("{other:?}"),
        }
        assert!(!root.join("Development/mobile").exists());
    }
}
