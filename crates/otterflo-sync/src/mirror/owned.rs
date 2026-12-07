//! Otterflo's own in a workspace folder (`contracts/desktop.md`, "Marks and locks on the drive",
//! [`crate::marks`]): the same locks as on a drive, and no glyphs (macOS gives only File Provider
//! domains that hook).
//!
//! - **A design's `design.json` and `index.html`** are locked as the generated files are
//!   ([`crate::lock`]: `0444` and `chflags uchg`). The mirror unlocks one before it writes,
//!   moves or removes it ([`super::modes::open_for_writes`]) and locks it again at the end of the
//!   pass. One changed here anyway (unlocked first) is put back from Otterflo and never uploads;
//!   one deleted here comes back, unless its whole design went. A file that stops being one
//!   (renamed, or its folder no longer a design) is the person's again.
//! - **A team's `tasks` and `projects` folders** can't be locked (a locked folder takes no new
//!   files), so each pass puts a rename or a delete back: a folder renamed or moved inside the
//!   workspace folder goes back to its path (found by its inode, kept in the engine's state);
//!   one deleted or moved out comes back from Otterflo with everything in it, and none of its
//!   deletes reach Otterflo.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use crate::folder_rules::{GENERATED_FOLDERS, VERSION_CONTROL};
use crate::lock;
use crate::marks::{self, DESIGN_FILE, Holds};
use crate::model::ItemKind;

use super::{Remote, WORK_DIR, split};

/// The state's key for the fixed folders' inodes.
pub(super) const FIXED_INODES: &str = "fixed-folder-inodes";

/// What is Otterflo's own in a pass's snapshot of the tree.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(super) struct Owned {
    /// The ids of the designs' own files.
    pub files: HashSet<String>,
    /// The team's `tasks` and `projects` folders: id → path.
    pub fixed: HashMap<String, String>,
}

impl Owned {
    /// Reads them from Otterflo's tree.
    pub fn of(remote: &HashMap<String, Remote>) -> Self {
        let mut designs: HashSet<&str> = HashSet::new();
        for item in remote.values() {
            if item.kind == ItemKind::File
                && split(&item.path).1.eq_ignore_ascii_case(DESIGN_FILE)
                && let Some(parent) = item.parent_id.as_deref()
            {
                designs.insert(parent);
            }
        }
        let mut owned = Self::default();
        for item in remote.values() {
            match item.kind {
                ItemKind::Folder if marks::is_fixed_folder(&item.path) => {
                    owned.fixed.insert(item.id.clone(), item.path.clone());
                }
                ItemKind::Folder => {}
                ItemKind::File => {
                    let Some(parent) = item.parent_id.as_deref().and_then(|id| remote.get(id))
                    else {
                        continue;
                    };
                    let holds = Holds {
                        design: designs.contains(parent.id.as_str()),
                        project: false,
                    };
                    if marks::lock_of(&item.path, false, marks::is_design(&parent.path, holds))
                        .is_some()
                    {
                        owned.files.insert(item.id.clone());
                    }
                }
            }
        }
        owned
    }

    /// Whether `path` is a fixed folder in `missing`, or inside one.
    pub fn within(missing: &[String], path: &str) -> bool {
        missing.iter().any(|folder| super::inside(path, folder))
    }
}

/// A folder's device and inode, which a rename keeps.
pub(super) fn inode(path: &Path) -> Option<(u64, u64)> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let meta = path.symlink_metadata().ok()?;
        meta.is_dir().then(|| (meta.dev(), meta.ino()))
    }
    #[cfg(not(unix))]
    {
        let _ = path;
        None
    }
}

/// The folder under `root` with this inode, if a rename or move left it inside the workspace
/// folder. Symbolic links, the mirror's own folder, git's and generated folders aren't looked in.
pub(super) fn find_folder(root: &Path, wanted: (u64, u64)) -> Option<PathBuf> {
    let mut pending = vec![root.to_path_buf()];
    while let Some(dir) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if (dir == root && name == WORK_DIR)
                || VERSION_CONTROL.contains(&name.as_str())
                || GENERATED_FOLDERS.contains(&name.as_str())
            {
                continue;
            }
            let path = entry.path();
            if inode(&path) == Some(wanted) {
                return Some(path);
            }
            if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                pending.push(path);
            }
        }
    }
    None
}

/// Unlocks a design's own file at `path` that this mirror locked, so it can write, move or
/// remove it. Anything else keeps its flags.
pub(super) fn unlock_own(path: &Path) {
    let named = path
        .file_name()
        .and_then(|name| name.to_str())
        .is_some_and(marks::is_design_file_name);
    if named
        && lock::is_locked(path)
        && let Err(error) = lock::unlock(path)
    {
        tracing::debug!(path = %path.display(), %error, "couldn't unlock");
    }
}

/// Unlocks every design file the mirror may have locked under `root` (the folder is being given
/// up): the person's files again.
pub(super) fn release(root: &Path) {
    let mut pending = vec![root.to_path_buf()];
    while let Some(dir) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if (dir == root && name == WORK_DIR)
                || VERSION_CONTROL.contains(&name.as_str())
                || GENERATED_FOLDERS.contains(&name.as_str())
            {
                continue;
            }
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                pending.push(entry.path());
            } else if kind.is_file() {
                unlock_own(&entry.path());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn remote(id: &str, parent: Option<&str>, kind: ItemKind, path: &str) -> (String, Remote) {
        (
            id.to_string(),
            Remote {
                id: id.into(),
                parent_id: parent.map(str::to_string),
                path: path.into(),
                kind,
                version: (kind == ItemKind::File).then_some(1),
                hash: None,
            },
        )
    }

    fn tree() -> HashMap<String, Remote> {
        use ItemKind::{File, Folder};
        HashMap::from([
            remote("mkt", None, Folder, "/Marketing"),
            remote("tasks", Some("mkt"), Folder, "/Marketing/tasks"),
            remote(
                "task",
                Some("tasks"),
                File,
                "/Marketing/tasks/MKT-1 Draft.md",
            ),
            remote("projects", Some("mkt"), Folder, "/Marketing/projects"),
            remote(
                "launch",
                Some("projects"),
                Folder,
                "/Marketing/projects/Launch",
            ),
            remote(
                "launch-tasks",
                Some("launch"),
                Folder,
                "/Marketing/projects/Launch/tasks",
            ),
            remote("social", Some("mkt"), Folder, "/Marketing/Social posts"),
            remote(
                "manifest",
                Some("social"),
                File,
                "/Marketing/Social posts/Design.json",
            ),
            remote(
                "index",
                Some("social"),
                File,
                "/Marketing/Social posts/index.html",
            ),
            remote(
                "artboards",
                Some("social"),
                Folder,
                "/Marketing/Social posts/artboards",
            ),
            remote(
                "artboard",
                Some("artboards"),
                File,
                "/Marketing/Social posts/artboards/instagram-post.html",
            ),
            remote("site", Some("mkt"), Folder, "/Marketing/site"),
            remote(
                "site-index",
                Some("site"),
                File,
                "/Marketing/site/index.html",
            ),
            remote("old", Some("mkt"), Folder, "/Marketing/Spring.design"),
            remote(
                "old-index",
                Some("old"),
                File,
                "/Marketing/Spring.design/index.html",
            ),
        ])
    }

    #[test]
    fn finds_the_designs_own_files_and_the_fixed_folders() {
        let owned = Owned::of(&tree());
        let mut files: Vec<&str> = owned.files.iter().map(String::as_str).collect();
        files.sort();
        assert_eq!(files, ["index", "manifest", "old-index"]);
        let mut fixed: Vec<(&str, &str)> = owned
            .fixed
            .iter()
            .map(|(id, path)| (id.as_str(), path.as_str()))
            .collect();
        fixed.sort();
        assert_eq!(
            fixed,
            [
                ("projects", "/Marketing/projects"),
                ("tasks", "/Marketing/tasks")
            ]
        );
        let missing = vec!["/Marketing/tasks".to_string()];
        assert!(Owned::within(&missing, "/Marketing/tasks"));
        assert!(Owned::within(&missing, "/marketing/TASKS/MKT-1 Draft.md"));
        assert!(!Owned::within(&missing, "/Marketing/tasks-old/a.md"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn finds_a_renamed_folder_and_unlocks_what_it_locked() {
        let root = crate::test_dir().join(format!("owned-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(root.join("Marketing/tasks")).unwrap();
        std::fs::create_dir_all(root.join(WORK_DIR)).unwrap();
        let wanted = inode(&root.join("Marketing/tasks")).unwrap();
        std::fs::create_dir_all(root.join("Sales")).unwrap();
        std::fs::rename(root.join("Marketing/tasks"), root.join("Sales/todo")).unwrap();
        assert_eq!(find_folder(&root, wanted), Some(root.join("Sales/todo")));
        assert_eq!(find_folder(&root, (0, 0)), None);

        let design = root.join("Marketing/Social posts");
        std::fs::create_dir_all(&design).unwrap();
        for name in ["design.json", "index.html", "notes.md"] {
            std::fs::write(design.join(name), b"{}").unwrap();
            lock::lock(&design.join(name)).unwrap();
        }
        unlock_own(&design.join("design.json"));
        assert!(!lock::is_locked(&design.join("design.json")));
        assert!(lock::is_locked(&design.join("index.html")));
        release(&root);
        assert!(!lock::is_locked(&design.join("index.html")));
        assert!(
            lock::is_locked(&design.join("notes.md")),
            "not a file the mirror locks"
        );
        lock::unlock(&design.join("notes.md")).unwrap();
        std::fs::remove_dir_all(&root).unwrap();
    }
}
