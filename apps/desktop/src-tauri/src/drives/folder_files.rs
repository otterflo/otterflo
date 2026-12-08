//! The instructions of the folders above a drive's repos, above their clones (contracts/desktop.md,
//! "Repo folders on a drive"). A repo's clone is in `~/Otterflo/.repos/<name>/<mount path>`, so an
//! agent started in it looks for instructions in `~/Otterflo/.repos/<name>/…`, never in the drive.
//! The root's generated files are there already (`agent_files`); this copies each folder's own
//! `AGENTS.md` and `CLAUDE.md` between the root and the repo (a team folder's instructions,
//! `/Product/AGENTS.md`) from the drive to the same path above the clones, read only and locked as
//! the generated files are. A folder with an `AGENTS.md` and no `CLAUDE.md` gets a `CLAUDE.md`
//! that imports it, since Claude Code reads `CLAUDE.md`.
//!
//! - Copies only: a change goes in the drive (Files, Finder), and the next pass copies it.
//! - The record (`.otterflo-sync/folder-files.json`) names the copies: only those are ever
//!   rewritten or removed. Something else at a copy's path is the person's, and stays.
//! - Never inside a clone: a folder that is a repo, or inside one, gets nothing.
//! - A drive file that can't be read now (offline, not downloaded yet) keeps its copy as it is.

use std::collections::{BTreeMap, BTreeSet};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::agent_files::generated::{remove_locked, sha256, write_locked};
use crate::agent_files::lock;

/// The record, relative to the clones' folder.
pub const RECORD: &str = ".otterflo-sync/folder-files.json";
/// Larger files aren't instructions: they aren't copied.
const MAX_BYTES: u64 = 256 * 1024;

/// `{ version: 1, files: { "Product/AGENTS.md": "<sha256>" } }`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Record {
    version: u32,
    #[serde(default)]
    files: BTreeMap<String, String>,
}

impl Record {
    fn load(root: &Path) -> Self {
        std::fs::read(root.join(RECORD)).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or(Self { version: 1, files: BTreeMap::new() })
    }
}

/// The folders between the root and each repo (`/Product/apps/web` → `Product`, `Product/apps`),
/// leaving out any that is a repo or inside one.
pub fn folders_above(repo_paths: &[String]) -> BTreeSet<String> {
    let repos: Vec<String> = repo_paths.iter().map(|path| path.trim_matches('/').to_string()).filter(|path| !path.is_empty()).collect();
    let in_repo = |folder: &str| repos.iter().any(|repo| folder == repo || folder.starts_with(&format!("{repo}/")));
    let mut folders = BTreeSet::new();
    for repo in &repos {
        let parts: Vec<&str> = repo.split('/').collect();
        if parts.iter().any(|part| part.is_empty() || *part == "." || *part == "..") {
            continue;
        }
        for end in 1..parts.len() {
            let folder = parts[..end].join("/");
            if !in_repo(&folder) {
                folders.insert(folder);
            }
        }
    }
    folders
}

/// A file in the drive, as read now.
enum Read {
    Text(String),
    Missing,
    /// Not readable now: its copy stays as it is.
    Unknown,
}

fn read(path: &Path) -> Read {
    match std::fs::metadata(path) {
        Ok(meta) if !meta.is_file() || meta.len() > MAX_BYTES => return Read::Missing,
        Ok(_) => {}
        Err(error) if error.kind() == ErrorKind::NotFound => return Read::Missing,
        Err(_) => return Read::Unknown,
    }
    match std::fs::read(path) {
        Ok(bytes) => Read::Text(String::from_utf8_lossy(&bytes).into_owned()),
        Err(error) if error.kind() == ErrorKind::NotFound => Read::Missing,
        Err(_) => Read::Unknown,
    }
}

fn copied(folder: &str, name: &str, text: &str) -> String {
    format!("<!-- A copy of /{folder}/{name} in the Otterflo drive, for agents started in a repo below. Change it there: this copy follows. -->\n\n{text}")
}

/// What the copies should be: each path (relative to the clones' folder) and its text. The second
/// set holds the paths whose drive file couldn't be read now.
fn plan(drive: &Path, folders: &BTreeSet<String>) -> (BTreeMap<String, String>, BTreeSet<String>) {
    let mut planned = BTreeMap::new();
    let mut unknown = BTreeSet::new();
    for folder in folders {
        let at = folder.split('/').fold(drive.to_path_buf(), |path, part| path.join(part));
        let agents = read(&at.join("AGENTS.md"));
        let claude = read(&at.join("CLAUDE.md"));
        let has_agents = match agents {
            Read::Text(text) => {
                planned.insert(format!("{folder}/AGENTS.md"), copied(folder, "AGENTS.md", &text));
                true
            }
            Read::Missing => false,
            Read::Unknown => {
                unknown.insert(format!("{folder}/AGENTS.md"));
                unknown.insert(format!("{folder}/CLAUDE.md"));
                false
            }
        };
        match claude {
            Read::Text(text) => {
                planned.insert(format!("{folder}/CLAUDE.md"), copied(folder, "CLAUDE.md", &text));
            }
            Read::Missing if has_agents => {
                let text = format!("<!-- Made by Otterflo so Claude Code reads /{folder}/AGENTS.md, copied beside it. -->\n@AGENTS.md\n");
                planned.insert(format!("{folder}/CLAUDE.md"), text);
            }
            Read::Missing => {}
            Read::Unknown => {
                unknown.insert(format!("{folder}/CLAUDE.md"));
            }
        }
    }
    (planned, unknown)
}

fn under(root: &Path, relative: &str) -> PathBuf {
    relative.split('/').fold(root.to_path_buf(), |path, part| path.join(part))
}

/// Brings the copies above the clones in `root` (`~/Otterflo/.repos/<name>`) to what the drive
/// at `drive` holds now for the folders above `repo_paths`. True when a copy was written or removed.
pub fn keep(drive: &Path, root: &Path, repo_paths: &[String]) -> anyhow::Result<bool> {
    let (planned, unknown) = plan(drive, &folders_above(repo_paths));
    let mut record = Record::load(root);
    if planned.is_empty() && record.files.is_empty() {
        return Ok(false);
    }
    let mut changed = false;
    for (relative, text) in &planned {
        let path = under(root, relative);
        let ours = record.files.contains_key(relative);
        if !ours && path.symlink_metadata().is_ok() {
            // The person's own file: it stays, and isn't ours to keep.
            continue;
        }
        let same = std::fs::read(&path).is_ok_and(|bytes| bytes == text.as_bytes());
        if !same || !lock::is_locked(&path) {
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            write_locked(&path, text)?;
            changed |= !same;
        }
        record.files.insert(relative.clone(), sha256(text));
    }
    let gone: Vec<String> = record.files.keys().filter(|path| !planned.contains_key(*path) && !unknown.contains(*path)).cloned().collect();
    for relative in gone {
        remove_locked(&under(root, &relative))?;
        record.files.remove(&relative);
        changed = true;
    }
    if record.files.is_empty() {
        let _ = std::fs::remove_file(root.join(RECORD));
    } else {
        crate::files::write_private(&root.join(RECORD), &serde_json::to_vec_pretty(&record)?)?;
    }
    Ok(changed)
}

/// Removes every copy the record names, and the record (the drive is being removed).
pub fn remove_all(root: &Path) -> anyhow::Result<()> {
    let record = Record::load(root);
    for relative in record.files.keys() {
        remove_locked(&under(root, relative))?;
    }
    let _ = std::fs::remove_file(root.join(RECORD));
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn text(path: &Path) -> Option<String> {
        std::fs::read_to_string(path).ok()
    }

    #[test]
    fn the_folders_above_a_repo_leave_out_the_root_and_any_repo() {
        let repos = ["/Product/otterflo".to_string(), "/Product/apps/web/".to_string(), "/Product/apps/web/sub".to_string(), "/top".to_string()];
        let folders: Vec<String> = folders_above(&repos).into_iter().collect();
        assert_eq!(folders, ["Product", "Product/apps"]);
        assert!(folders_above(&["/../etc/x".to_string()]).is_empty());
    }

    #[test]
    fn a_teams_instructions_are_copied_above_its_clones_and_follow_the_drive() {
        let dir = tempfile::tempdir().unwrap();
        let (drive, root) = (dir.path().join("drive"), dir.path().join("repos/Acme"));
        write(&drive.join("Product/AGENTS.md"), "Product team: ship small.\n");
        write(&drive.join("Marketing/AGENTS.md"), "Not above a repo.\n");
        let repos = ["/Product/web".to_string()];

        assert!(keep(&drive, &root, &repos).unwrap());
        let agents = text(&root.join("Product/AGENTS.md")).unwrap();
        assert!(agents.starts_with("<!-- A copy of /Product/AGENTS.md"));
        assert!(agents.ends_with("Product team: ship small.\n"));
        assert!(text(&root.join("Product/CLAUDE.md")).unwrap().ends_with("@AGENTS.md\n"));
        assert!(lock::is_locked(&root.join("Product/AGENTS.md")));
        assert!(!root.join("Marketing").exists());
        // Nothing changed: nothing written.
        assert!(!keep(&drive, &root, &repos).unwrap());

        // The team's own CLAUDE.md is copied in place of the import.
        write(&drive.join("Product/CLAUDE.md"), "Use pnpm.\n");
        assert!(keep(&drive, &root, &repos).unwrap());
        assert!(text(&root.join("Product/CLAUDE.md")).unwrap().ends_with("Use pnpm.\n"));

        // Gone from the drive: the copies go.
        std::fs::remove_file(drive.join("Product/AGENTS.md")).unwrap();
        std::fs::remove_file(drive.join("Product/CLAUDE.md")).unwrap();
        assert!(keep(&drive, &root, &repos).unwrap());
        assert!(!root.join("Product/AGENTS.md").exists());
        assert!(!root.join("Product/CLAUDE.md").exists());
        assert!(!root.join(RECORD).exists());
    }

    #[test]
    fn a_changed_copy_is_put_back_and_someones_own_file_stays() {
        let dir = tempfile::tempdir().unwrap();
        let (drive, root) = (dir.path().join("drive"), dir.path().join("repos/Acme"));
        write(&drive.join("Product/AGENTS.md"), "Team.\n");
        // Someone's own CLAUDE.md, there before the app.
        write(&root.join("Product/CLAUDE.md"), "Mine.\n");
        let repos = ["/Product/web".to_string()];
        keep(&drive, &root, &repos).unwrap();
        assert_eq!(text(&root.join("Product/CLAUDE.md")).unwrap(), "Mine.\n");

        // A copy unlocked and changed by hand is put back.
        let copy = root.join("Product/AGENTS.md");
        lock::unlock(&copy).unwrap();
        std::fs::write(&copy, "edited").unwrap();
        assert!(keep(&drive, &root, &repos).unwrap());
        assert!(text(&copy).unwrap().ends_with("Team.\n"));
        assert!(lock::is_locked(&copy));

        // Removed with the drive: only the copies go.
        remove_all(&root).unwrap();
        assert!(!copy.exists());
        assert_eq!(text(&root.join("Product/CLAUDE.md")).unwrap(), "Mine.\n");
    }

    #[test]
    fn no_repo_below_a_folder_any_more_takes_its_copies_away() {
        let dir = tempfile::tempdir().unwrap();
        let (drive, root) = (dir.path().join("drive"), dir.path().join("repos/Acme"));
        write(&drive.join("Product/AGENTS.md"), "Team.\n");
        keep(&drive, &root, &["/Product/web".to_string()]).unwrap();
        assert!(root.join("Product/AGENTS.md").exists());
        assert!(keep(&drive, &root, &[]).unwrap());
        assert!(!root.join("Product/AGENTS.md").exists());
        assert!(!root.join("Product/CLAUDE.md").exists());
    }
}
