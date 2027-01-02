//! `private-files.json` in the app's data folder: which files of which repo were added and what
//! may use them, and which copies the runs' worktrees have. Names and fingerprints only. Read each
//! time it is asked, so the page and a run always see the same.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

pub const PRIVATE_FILES_FILE: &str = "private-files.json";

/// One change at a time, whoever makes it.
static WRITING: Mutex<()> = Mutex::new(());

/// What kind of run asks for the files.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Task,
    Chat,
}

impl Kind {
    /// A run's kind as the API names it. Anything but a task is a chat, as the API says.
    pub fn of(kind: &str) -> Self {
        if kind == "task" { Self::Task } else { Self::Chat }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Added {
    /// In the repo, with `/`.
    pub path: String,
    #[serde(default)]
    pub tasks: bool,
    #[serde(default)]
    pub chats: bool,
}

impl Added {
    pub fn is_for(&self, kind: Kind) -> bool {
        match kind {
            Kind::Task => self.tasks,
            Kind::Chat => self.chats,
        }
    }
}

/// One repo's: kept by its place and its name on GitHub, so a repo taken out of the workspace and
/// added back finds them again.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Kept {
    pub place_id: String,
    pub repo: String,
    #[serde(default)]
    pub files: Vec<Added>,
    #[serde(default)]
    pub not_now: Vec<String>,
}

/// A copy a run's start made in a worktree, and the fingerprint of what it put there: a copy that
/// still has it was changed by nobody.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Copied {
    pub worktree: PathBuf,
    pub path: String,
    pub sha256: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
struct All {
    #[serde(default)]
    repos: Vec<Kept>,
    #[serde(default)]
    copies: Vec<Copied>,
}

#[derive(Debug, Clone)]
pub struct Store {
    file: PathBuf,
}

impl Store {
    pub fn at(data_dir: &Path) -> Self {
        Self { file: data_dir.join(PRIVATE_FILES_FILE) }
    }

    fn read(&self) -> All {
        std::fs::read(&self.file).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
    }

    fn change(&self, change: impl FnOnce(&mut All)) {
        let _one = WRITING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let before = self.read();
        let mut all = before.clone();
        change(&mut all);
        if all == before {
            return;
        }
        if let Err(error) = serde_json::to_vec_pretty(&all).map_err(anyhow::Error::from).and_then(|bytes| crate::files::write_private(&self.file, &bytes)) {
            tracing::warn!("The private files' record wasn't saved: {error}");
        }
    }

    pub fn repo(&self, place_id: &str, repo: &str) -> Kept {
        self.read().repos.into_iter().find(|kept| is(kept, place_id, repo)).unwrap_or_else(|| Kept { place_id: place_id.into(), repo: repo.into(), ..Kept::default() })
    }

    fn change_repo(&self, place_id: &str, repo: &str, change: impl FnOnce(&mut Kept)) {
        self.change(|all| {
            let at = match all.repos.iter().position(|kept| is(kept, place_id, repo)) {
                Some(at) => at,
                None => {
                    all.repos.push(Kept { place_id: place_id.into(), repo: repo.into(), ..Kept::default() });
                    all.repos.len() - 1
                }
            };
            change(&mut all.repos[at]);
            if all.repos[at].files.is_empty() && all.repos[at].not_now.is_empty() {
                all.repos.remove(at);
            }
        });
    }

    /// Adds files, or changes what may use the ones added already.
    pub fn add(&self, place_id: &str, repo: &str, files: Vec<Added>) {
        self.change_repo(place_id, repo, |kept| {
            for file in files {
                kept.not_now.retain(|path| *path != file.path);
                match kept.files.iter_mut().find(|known| known.path == file.path) {
                    Some(known) => *known = file,
                    None => kept.files.push(file),
                }
            }
            kept.files.sort_by(|a, b| a.path.cmp(&b.path));
        });
    }

    pub fn remove(&self, place_id: &str, repo: &str, path: &str) {
        self.change_repo(place_id, repo, |kept| kept.files.retain(|file| file.path != path));
    }

    /// The person said "Not now" to these: a chat doesn't ask for them again.
    pub fn not_now(&self, place_id: &str, repo: &str, paths: &[String]) {
        self.change_repo(place_id, repo, |kept| {
            for path in paths {
                if !kept.not_now.contains(path) {
                    kept.not_now.push(path.clone());
                }
            }
        });
    }

    /// The copies in a worktree.
    pub fn copies(&self, worktree: &Path) -> Vec<Copied> {
        self.read().copies.into_iter().filter(|copy| copy.worktree == worktree).collect()
    }

    /// The copies a worktree has now. Worktrees that are gone are forgotten with it.
    pub fn set_copies(&self, worktree: &Path, copies: Vec<Copied>) {
        self.change(|all| {
            all.copies.retain(|copy| copy.worktree != worktree && copy.worktree.exists());
            all.copies.extend(copies);
        });
    }
}

fn is(kept: &Kept, place_id: &str, repo: &str) -> bool {
    kept.place_id == place_id && kept.repo.eq_ignore_ascii_case(repo)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn added(path: &str) -> Added {
        Added { path: path.into(), tasks: true, chats: true }
    }

    #[test]
    fn keeps_names_by_place_and_repo_and_nothing_of_a_repo_with_none() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::at(dir.path());
        assert!(store.repo("u1.w1", "acme/app").files.is_empty());
        store.not_now("u1.w1", "acme/app", &[".env.local".into(), ".npmrc".into()]);
        store.add("u1.w1", "acme/app", vec![added(".env.local"), added(".env")]);
        let kept = store.repo("u1.w1", "Acme/App");
        assert_eq!(kept.files, [added(".env"), added(".env.local")], "in their order, whatever the letter case of the repo");
        assert_eq!(kept.not_now, [".npmrc"], "an added file is no longer turned down");
        assert!(store.repo("u2.w1", "acme/app").files.is_empty(), "another account has its own");

        store.add("u1.w1", "acme/app", vec![Added { chats: false, ..added(".env") }]);
        assert!(!store.repo("u1.w1", "acme/app").files[0].chats);
        assert!(store.repo("u1.w1", "acme/app").files[0].is_for(Kind::of("task")) && !store.repo("u1.w1", "acme/app").files[0].is_for(Kind::of("chat")));
        for path in [".env", ".env.local"] {
            store.remove("u1.w1", "acme/app", path);
        }
        assert_eq!(store.repo("u1.w1", "acme/app").not_now, [".npmrc"]);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(dir.path().join(PRIVATE_FILES_FILE)).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
    }

    #[test]
    fn forgets_the_copies_of_worktrees_that_are_gone() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::at(dir.path());
        let copy = |worktree: &Path| Copied { worktree: worktree.into(), path: ".env".into(), sha256: "0a".into() };
        let (here, gone) = (dir.path().join("here"), dir.path().join("gone"));
        std::fs::create_dir_all(&here).unwrap();
        std::fs::create_dir_all(&gone).unwrap();
        store.set_copies(&gone, vec![copy(&gone)]);
        store.set_copies(&here, vec![copy(&here)]);
        assert_eq!((store.copies(&here).len(), store.copies(&gone).len()), (1, 1));
        std::fs::remove_dir(&gone).unwrap();
        store.set_copies(&here, vec![copy(&here)]);
        assert_eq!((store.copies(&here).len(), store.copies(&gone).len()), (1, 0));
    }
}
