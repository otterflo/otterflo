//! A run's copies of a repo's private files, in the conversation's own copy of the repo. Made at
//! the run's start: only files that are files in the person's folder, only where git skips them in
//! the conversation's copy too, and never through a link the agent could have left there. A copy
//! the agent changed is kept; one nobody changed follows the person's file.

use std::path::{Path, PathBuf};

use otterflo_policy::Mask;
use otterflo_policy::private_files::PrivateKind;
use otterflo_policy::private_values::secret_values;
use sha2::{Digest, Sha256};

use super::store::{Copied, Kept, Kind, Store};
use super::{find, git_skips, own_file, relative};
use crate::folders::git::Git;

/// What a run got of a repo's private files.
#[derive(Debug, Clone, Default)]
pub struct Given {
    /// Copied into the worktree.
    pub files: Vec<String>,
    /// Added, but not put there, and why.
    pub left_out: Vec<(String, String)>,
    /// In the person's folder, and not added or not for this kind of run: the agent may ask.
    pub others: Vec<String>,
    /// Every value worth hiding in the repo's private files, the ones not added too: an agent
    /// that comes across one doesn't show it.
    pub values: Vec<(String, String)>,
}

impl Given {
    pub fn mask(values: &[(String, String)]) -> Mask {
        Mask::new(values.iter().map(|(name, value)| (name.as_str(), value.as_str())))
    }
}

fn fingerprint(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Puts the added files into `worktree`, and takes out the copies that are no longer for it.
/// `at`: git held to the worktree.
pub async fn give(git: &Git, at: &Git, clone: &Path, worktree: &Path, store: &Store, kept: &Kept, kind: Kind) -> Given {
    let mut given = Given::default();
    let known = store.copies(worktree);
    let mut copies: Vec<Copied> = Vec::new();
    for added in kept.files.iter().filter(|added| added.is_for(kind)) {
        let path = &added.path;
        let source = match own_file(clone, path) {
            Ok(source) => source,
            Err(refused) => {
                given.left_out.push((path.clone(), refused.0));
                continue;
            }
        };
        let Ok(bytes) = std::fs::read(&source) else {
            given.left_out.push((path.clone(), format!("{path} couldn't be read.")));
            continue;
        };
        if !git_skips(at, worktree, path).await {
            given.left_out.push((path.clone(), format!("Git doesn't skip {path} on this branch, so it could end up in a commit.")));
            continue;
        }
        let last = known.iter().find(|copy| copy.path == *path);
        let fresh = fingerprint(&bytes);
        let here = own_file(worktree, path).ok().and_then(|file| std::fs::read(file).ok());
        // Changed since it was put there, or made there by the agent: it stays as it is.
        let theirs = here.as_ref().is_some_and(|here| last.is_none_or(|last| last.sha256 != fingerprint(here)) && fingerprint(here) != fresh);
        if theirs {
            if let Some(last) = last {
                copies.push(last.clone());
            }
            given.files.push(path.clone());
            continue;
        }
        match put(worktree, path, &bytes) {
            Ok(()) => {
                copies.push(Copied { worktree: worktree.to_path_buf(), path: path.clone(), sha256: fresh });
                given.files.push(path.clone());
            }
            Err(error) => given.left_out.push((path.clone(), format!("{path} couldn't be copied: {error}"))),
        }
    }
    for copy in &known {
        if copies.iter().any(|kept| kept.path == copy.path) {
            continue;
        }
        // No longer for this run: gone, unless the agent made it its own.
        if let Ok(file) = own_file(worktree, &copy.path)
            && std::fs::read(&file).is_ok_and(|bytes| fingerprint(&bytes) == copy.sha256)
        {
            let _ = std::fs::remove_file(file);
        }
    }
    if known != copies {
        store.set_copies(worktree, copies);
    }

    let found = find::find(git, clone).await.unwrap_or_default();
    given.others = found.files.iter().filter(|file| file.kind != PrivateKind::Settings && !given.files.contains(&file.path)).map(|file| file.path.clone()).collect();
    let all = found.files.iter().map(|file| &file.path).chain(given.files.iter().filter(|path| !found.files.iter().any(|file| file.path == **path)));
    for path in all {
        for folder in [clone, worktree] {
            let Some(text) = own_file(folder, path).ok().and_then(|file| find::read_text(&file)) else { continue };
            for value in secret_values(path, &text) {
                if !given.values.contains(&value) {
                    given.values.push(value);
                }
            }
        }
    }
    given
}

/// Writes one copy, readable by the person alone. Each folder on the way is made or is a folder
/// already, never a link.
fn put(worktree: &Path, path: &str, bytes: &[u8]) -> Result<(), String> {
    let relative = relative(path).ok_or("its path can't be used")?;
    let mut at: PathBuf = worktree.to_path_buf();
    let mut parts: Vec<&str> = relative.split('/').collect();
    let name = parts.pop().ok_or("its path can't be used")?;
    for part in parts {
        at.push(part);
        match std::fs::symlink_metadata(&at) {
            Ok(meta) if meta.is_dir() => {}
            Ok(_) => return Err(format!("{} isn't a folder", at.display())),
            Err(_) => std::fs::create_dir(&at).map_err(|error| error.to_string())?,
        }
    }
    let file = at.join(name);
    match std::fs::symlink_metadata(&file) {
        Ok(meta) if !meta.is_file() => return Err("something else is there".into()),
        _ => crate::files::write_private(&file, bytes).map_err(|error| error.to_string()),
    }
}
