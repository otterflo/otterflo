//! A repo's private files (contracts/desktop.md, "Private files"): files git skips that the code
//! needs to run, such as `.env.local`, which the person lets agents on this computer use.
//!
//! - **They stay here.** The person's own files are never changed and nothing of them is uploaded.
//!   `private-files.json` in the app's data folder keeps which files were added and what may use
//!   them, by name; what is in them is read when it is needed and kept nowhere.
//! - **A run gets copies** ([`copies`]): each conversation's own copy of the repo has no file git
//!   skips, so a run's start copies the added ones into it, for the kinds of runs they are for.
//! - **They never leave with a commit.** Git skips them in the conversation's copy too, or they
//!   aren't put there. Otterflo's own commits leave out new files whose names say they hold keys,
//!   and a push that would carry one, or a value out of one, is refused (`mac_runs::repos`).
//! - **Their values are hidden** in everything a run sends (`mac_runs::events`).

pub mod copies;
pub mod find;
pub mod store;

use std::path::{Component, Path, PathBuf};

use serde::Serialize;

use crate::folders::git::{Git, LOCAL_TIMEOUT};

pub use find::{Found, FoundFile};
pub use store::{Added, Kind, Store};

/// The largest file that can be a private file: keys and settings are small.
pub const MAX_BYTES: u64 = 1024 * 1024;

/// One private file on the page of its repo: names only, never a value.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileView {
    /// In the repo, with `/`: `apps/web/.env.local`.
    pub path: String,
    /// `env`, `signIn`, `certificate`, `serviceKey` or `settings`.
    pub kind: &'static str,
    /// The names of its keys.
    pub keys: Vec<String>,
    /// Its name says its keys are the live ones.
    pub live: bool,
    /// It isn't on this computer any more.
    pub missing: bool,
    /// Which runs may use it. Both false for a file that isn't added.
    pub tasks: bool,
    pub chats: bool,
}

/// `privateFiles()`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    /// The repo is cloned on this computer: without that there is nothing to find or to copy.
    pub cloned: bool,
    pub files: Vec<FileView>,
    /// Found in the repo's folder and not added.
    pub found: Vec<FileView>,
    /// Folders of packages, builds and logs that were found and passed over: `node_modules`.
    pub left_out: Vec<String>,
    /// Files the person said "Not now" to when a chat asked.
    pub not_now: Vec<String>,
}

/// A path inside a repo as it is kept: relative, with `/`, and nothing that could leave the repo
/// or name git's own files. None: it can't be used.
pub fn relative(path: &str) -> Option<String> {
    let path = path.trim_start_matches("./");
    if path.is_empty() || path.contains('\0') || path.contains('\\') || crate::mac_runs::repos::names_git(Path::new(path)) {
        return None;
    }
    let good = Path::new(path).components().all(|part| matches!(part, Component::Normal(_)));
    good.then(|| Path::new(path).components().map(|part| part.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/"))
}

/// Why a file can't be a private file, in words for the person.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refused(pub String);

pub fn not_skipped(path: &str) -> Refused {
    Refused(format!("Git doesn't skip {path} yet, so it could end up on GitHub. Add it to .gitignore first."))
}

/// The file at `path` in `folder`, when it is a file of its own there: no link on the way to it or
/// at it, and not too large. Whatever it is reached through could be changed to lead elsewhere.
pub fn own_file(folder: &Path, path: &str) -> Result<PathBuf, Refused> {
    let relative = relative(path).ok_or_else(|| Refused(format!("{path} can't be used.")))?;
    let mut at = folder.to_path_buf();
    let mut parts = relative.split('/').peekable();
    while let Some(part) = parts.next() {
        at.push(part);
        let meta = std::fs::symlink_metadata(&at).map_err(|_| Refused(format!("{relative} isn't in this repo's folder.")))?;
        let last = parts.peek().is_none();
        if meta.file_type().is_symlink() {
            return Err(Refused(format!("{relative} is a link to another place. Add the file itself.")));
        }
        if last && !meta.is_file() {
            return Err(Refused(format!("{relative} isn't a file.")));
        }
        if last && meta.len() > MAX_BYTES {
            return Err(Refused(format!("{relative} is over 1 MB. Private files are for keys and settings.")));
        }
    }
    Ok(at)
}

/// Whether git skips `path` in the checkout: an ignored file that isn't tracked.
pub async fn git_skips(git: &Git, checkout: &Path, path: &str) -> bool {
    let check = git.command_in(checkout).args(["check-ignore", "--quiet", "--", path]).output();
    tokio::time::timeout(LOCAL_TIMEOUT, check).await.is_ok_and(|output| output.is_ok_and(|output| output.status.success()))
}

/// The page's picture of a repo: its added files, and what else is in its folder.
pub async fn view(git: Option<&Git>, clone: Option<&Path>, store: &Store, place_id: &str, repo: &str) -> View {
    let kept = store.repo(place_id, repo);
    let (Some(git), Some(clone)) = (git, clone) else {
        return View::default();
    };
    let found = find::find(git, clone).await.unwrap_or_else(|error| {
        tracing::warn!("{repo}: its private files weren't looked for: {error}");
        Found::default()
    });
    let files = kept
        .files
        .iter()
        .map(|added| {
            let here = own_file(clone, &added.path).ok();
            let (kind, keys) = match &here {
                Some(file) => find::look(file, &added.path),
                None => (find::kind_of(&added.path), Vec::new()),
            };
            FileView {
                path: added.path.clone(),
                kind: kind.name(),
                keys,
                live: otterflo_policy::private_files::is_live(&added.path),
                missing: here.is_none(),
                tasks: added.tasks,
                chats: added.chats,
            }
        })
        .collect();
    let others = found
        .files
        .into_iter()
        .filter(|file| !kept.files.iter().any(|added| added.path == file.path))
        .map(|file| FileView { path: file.path, kind: file.kind.name(), keys: file.keys, live: file.live, missing: false, tasks: false, chats: false })
        .collect();
    View { cloned: true, files, found: others, left_out: found.left_out, not_now: kept.not_now }
}

/// Adds `files` to a repo's private files, or changes which runs may use them. One that can't be
/// used refuses all of them.
pub async fn add(git: &Git, clone: &Path, store: &Store, place_id: &str, repo: &str, files: Vec<Added>) -> Result<(), Refused> {
    let mut added = Vec::new();
    for file in files {
        let path = relative(&file.path).ok_or_else(|| Refused(format!("{} can't be used.", file.path)))?;
        own_file(clone, &path)?;
        if !git_skips(git, clone, &path).await {
            return Err(not_skipped(&path));
        }
        added.push(Added { path, ..file });
    }
    store.add(place_id, repo, added);
    Ok(())
}
