//! Read only on the computer (`contracts/agents-anywhere.md`, "Read only on the computer"): in a
//! workspace folder, a team folder this person can't change has `0444` files and `0555` folders,
//! and gets the usual write bits back when `write` returns or when it is left out. What the
//! folder's rules leave out there (repo folders, git checkouts, generated folders, ignored and
//! never-synced files) stays the person's own, writable.
//!
//! Modes change only where they differ, so a pass that finds them right touches nothing (and the
//! watcher sees no change of its own making).

use std::collections::HashMap;
use std::path::Path;

use crate::names::MAX_NAME_BYTES;

use super::WORK_DIR;

/// The write bits taken away from a read-only team folder's files and folders.
#[cfg(unix)]
const WRITE: u32 = 0o222;
/// The owner's write bit, given back.
#[cfg(unix)]
const OWNER_WRITE: u32 = 0o200;

/// The read-only team a path is in, by its name (`read_only` is keyed by the team's path in lower
/// case, `/finance`). An item shared with the person to view counts as one, by its path in Shared
/// with you (`/shared with you/offsite plan.md`).
pub(super) fn team_of<'a>(read_only: &'a HashMap<String, String>, path: &str) -> Option<&'a str> {
    let mut parts = path.trim_start_matches('/').split('/');
    let team = parts.next().filter(|team| !team.is_empty())?;
    let key = format!("/{}", team.to_lowercase());
    if let Some(name) = read_only.get(&key) {
        return Some(name.as_str());
    }
    let item = parts.next().filter(|item| !item.is_empty())?;
    read_only
        .get(&format!("{key}/{}", item.to_lowercase()))
        .map(String::as_str)
}

/// Where a file changed in a read-only team folder is kept: `<name> (changed on <device>).<ext>`
/// beside it, numbered when that is taken.
pub(super) fn aside_path(path: &str, device: &str, exists: impl Fn(&str) -> bool) -> String {
    let (parent, name) = match path.rfind('/') {
        Some(at) => (&path[..at], &path[at + 1..]),
        None => ("", path),
    };
    let device: String = device
        .chars()
        .map(|c| if c == '/' || c == '\0' { '-' } else { c })
        .collect();
    let device = match device.trim() {
        "" => "this computer",
        device => device,
    };
    let (stem, ext) = match name.rfind('.') {
        Some(dot) if dot > 0 && dot + 1 < name.len() => name.split_at(dot),
        _ => (name, ""),
    };
    let mut candidate = String::new();
    for attempt in 1..=1000u32 {
        let label = if attempt == 1 {
            format!(" (changed on {device})")
        } else {
            format!(" (changed on {device} {attempt})")
        };
        let stem = cut(stem, MAX_NAME_BYTES.saturating_sub(label.len() + ext.len()));
        candidate = format!("{parent}/{stem}{label}{ext}");
        if !exists(&candidate) {
            break;
        }
    }
    candidate
}

fn cut(text: &str, max: usize) -> &str {
    if text.len() <= max {
        return text;
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

/// Gives the owner's write bit back to the existing folders on the way to `path` (under `root`,
/// which is never changed), and to `path` itself when it is a folder, so the mirror can write,
/// move or delete there. A design's own file the mirror locked is unlocked (`owned.rs`); the end
/// of the pass locks it again.
pub(super) fn open_for_writes(root: &Path, path: &Path) {
    let Ok(relative) = path.strip_prefix(root) else {
        return;
    };
    super::owned::unlock_own(path);
    let mut dir = root.to_path_buf();
    for part in relative.components() {
        dir.push(part);
        match dir.symlink_metadata() {
            Ok(meta) if meta.is_dir() => add_write(&dir, &meta),
            _ => return,
        }
    }
}

/// What a team folder's modes should be.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Want {
    /// `0444` files and `0555` folders.
    ReadOnly,
    /// Writable: the write bits come back when the team folder itself has none.
    Writable,
    /// Writable again after this mirror made it read only: every file and folder is looked at,
    /// even when the team folder itself was opened for a write in a pass that didn't finish.
    Reopen,
}

/// Sets each team folder's modes. `skip` says what the folder's rules leave out (`/Finance/web`,
/// a folder), which keeps its modes.
#[cfg(all(test, unix))]
pub(super) fn apply(root: &Path, teams: &[(String, Want)], skip: &dyn Fn(&str, bool) -> bool) {
    apply_at(teams, skip, &|team| {
        root.join(crate::names::local_top_path(team).trim_start_matches('/'))
    });
}

/// [`apply`], with each team folder (or shared item) where `local` says it is on this Mac: the
/// mirror's own mapping, which keeps Shared with you's name (`Mirror::local`).
pub(super) fn apply_at(
    teams: &[(String, Want)],
    skip: &dyn Fn(&str, bool) -> bool,
    local: &dyn Fn(&str) -> std::path::PathBuf,
) {
    for (team, want) in teams {
        let dir = local(team);
        let Ok(meta) = dir.symlink_metadata() else {
            continue;
        };
        if meta.is_file() {
            // An item shared with the person that is one file.
            match want {
                Want::ReadOnly => remove_write(&dir, &meta),
                Want::Reopen => add_write(&dir, &meta),
                Want::Writable if !has_owner_write(&meta) => add_write(&dir, &meta),
                Want::Writable => {}
            }
            continue;
        }
        if !meta.is_dir() || team.trim_start_matches('/').eq_ignore_ascii_case(WORK_DIR) {
            continue;
        }
        match want {
            Want::ReadOnly => close_tree(&dir, &format!("/{}", team.trim_start_matches('/')), skip),
            Want::Reopen => open_tree(&dir),
            Want::Writable if !has_owner_write(&meta) => open_tree(&dir),
            Want::Writable => {}
        }
    }
}

/// Takes the write bits off a folder and everything in it that the rules don't leave out.
fn close_tree(dir: &Path, path: &str, skip: &dyn Fn(&str, bool) -> bool) {
    if let Ok(meta) = dir.symlink_metadata() {
        remove_write(dir, &meta);
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Ok(meta) = entry.path().symlink_metadata() else {
            continue;
        };
        let child = format!("{path}/{name}");
        if skip(&child, meta.is_dir()) {
            continue;
        }
        if meta.is_dir() {
            close_tree(&entry.path(), &child, skip);
        } else if meta.is_file() {
            remove_write(&entry.path(), &meta);
        }
    }
}

/// Gives the owner's write bit back to a folder and everything in it.
fn open_tree(dir: &Path) {
    if let Ok(meta) = dir.symlink_metadata() {
        add_write(dir, &meta);
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(meta) = entry.path().symlink_metadata() else {
            continue;
        };
        if meta.is_dir() {
            open_tree(&entry.path());
        } else if meta.is_file() {
            add_write(&entry.path(), &meta);
        }
    }
}

#[cfg(unix)]
fn mode(meta: &std::fs::Metadata) -> u32 {
    use std::os::unix::fs::PermissionsExt;
    meta.permissions().mode() & 0o7777
}

#[cfg(unix)]
fn set_mode(path: &Path, mode: u32) {
    use std::os::unix::fs::PermissionsExt;
    if let Err(error) = std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode)) {
        tracing::debug!(path = %path.display(), %error, "couldn't change the mode");
    }
}

#[cfg(unix)]
fn has_owner_write(meta: &std::fs::Metadata) -> bool {
    mode(meta) & OWNER_WRITE != 0
}

#[cfg(unix)]
fn remove_write(path: &Path, meta: &std::fs::Metadata) {
    let mode = mode(meta);
    if mode & WRITE != 0 {
        set_mode(path, mode & !WRITE);
    }
}

#[cfg(unix)]
fn add_write(path: &Path, meta: &std::fs::Metadata) {
    let mode = mode(meta);
    if mode & OWNER_WRITE == 0 {
        set_mode(path, mode | OWNER_WRITE);
    }
}

#[cfg(not(unix))]
fn has_owner_write(_meta: &std::fs::Metadata) -> bool {
    true
}

#[cfg(not(unix))]
fn remove_write(_path: &Path, _meta: &std::fs::Metadata) {}

#[cfg(not(unix))]
fn add_write(_path: &Path, _meta: &std::fs::Metadata) {}

#[cfg(all(test, unix))]
mod tests {
    use std::os::unix::fs::PermissionsExt;

    use super::*;

    fn mode_of(path: &Path) -> u32 {
        std::fs::symlink_metadata(path)
            .unwrap()
            .permissions()
            .mode()
            & 0o777
    }

    fn temp_root(name: &str) -> std::path::PathBuf {
        let root =
            std::env::temp_dir().join(format!("otterflo-modes-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    #[test]
    fn finds_the_read_only_team_of_a_path() {
        let read_only = HashMap::from([("/finance".to_string(), "Finance".to_string())]);
        assert_eq!(team_of(&read_only, "/Finance/budget.xlsx"), Some("Finance"));
        assert_eq!(team_of(&read_only, "/finance/q3/notes.md"), Some("Finance"));
        assert_eq!(team_of(&read_only, "/Marketing/plan.md"), None);
        assert_eq!(team_of(&read_only, "/Finances/plan.md"), None);
        assert_eq!(team_of(&read_only, "/"), None);
    }

    #[test]
    fn keeps_a_changed_file_beside_it_with_the_device_in_its_name() {
        let none = |_: &str| false;
        assert_eq!(
            aside_path("/Finance/budget.xlsx", "Alex's Mac", none),
            "/Finance/budget (changed on Alex's Mac).xlsx"
        );
        assert_eq!(
            aside_path("/Finance/Makefile", "", none),
            "/Finance/Makefile (changed on this computer)"
        );
        assert_eq!(
            aside_path("/Finance/.env.example", "Mac/Studio", none),
            "/Finance/.env (changed on Mac-Studio).example"
        );
        let taken = |path: &str| path == "/Finance/budget (changed on Alex's Mac).xlsx";
        assert_eq!(
            aside_path("/Finance/budget.xlsx", "Alex's Mac", taken),
            "/Finance/budget (changed on Alex's Mac 2).xlsx"
        );
        let long = format!("/Finance/{}.md", "a".repeat(300));
        let name = aside_path(&long, "Alex's Mac", none)
            .rsplit('/')
            .next()
            .unwrap()
            .to_string();
        assert!(name.len() <= MAX_NAME_BYTES && name.ends_with(" (changed on Alex's Mac).md"));
    }

    #[test]
    fn makes_a_team_read_only_past_repos_and_checkouts_and_writable_again() {
        let root = temp_root("teams");
        for dir in [
            "Finance/q3",
            "Finance/web/.git",
            "Finance/tool",
            "Finance/node_modules/x",
            "Marketing",
        ] {
            std::fs::create_dir_all(root.join(dir)).unwrap();
        }
        for file in [
            "Finance/budget.xlsx",
            "Finance/q3/notes.md",
            "Finance/web/index.ts",
            "Finance/tool/main.rs",
            "Finance/node_modules/x/a.js",
            "Marketing/plan.md",
        ] {
            std::fs::write(root.join(file), b"x").unwrap();
            std::fs::set_permissions(root.join(file), std::fs::Permissions::from_mode(0o644))
                .unwrap();
        }
        let checkouts = root.clone();
        let skip = move |path: &str, is_folder: bool| {
            path.eq_ignore_ascii_case("/Finance/tool")
                || path.ends_with("/node_modules")
                || (is_folder
                    && checkouts
                        .join(path.trim_start_matches('/'))
                        .join(".git")
                        .exists())
        };
        let teams = vec![
            ("/Finance".to_string(), Want::ReadOnly),
            ("/Marketing".to_string(), Want::Writable),
        ];
        apply(&root, &teams, &skip);
        assert_eq!(mode_of(&root.join("Finance/budget.xlsx")), 0o444);
        assert_eq!(mode_of(&root.join("Finance/q3/notes.md")), 0o444);
        assert_eq!(mode_of(&root.join("Finance/q3")) & WRITE, 0);
        assert_eq!(mode_of(&root.join("Finance")) & WRITE, 0);
        assert_eq!(
            mode_of(&root.join("Finance/web/index.ts")),
            0o644,
            "a git checkout stays the person's"
        );
        assert_eq!(
            mode_of(&root.join("Finance/tool/main.rs")),
            0o644,
            "a repo folder stays the person's"
        );
        assert_eq!(
            mode_of(&root.join("Finance/node_modules/x/a.js")),
            0o644,
            "a generated folder stays"
        );
        assert_eq!(mode_of(&root.join("Marketing/plan.md")), 0o644);

        // The mirror can still write there.
        open_for_writes(&root, &root.join("Finance/q3/notes.md"));
        assert_ne!(mode_of(&root.join("Finance")) & OWNER_WRITE, 0);
        assert_ne!(mode_of(&root.join("Finance/q3")) & OWNER_WRITE, 0);
        std::fs::write(root.join("Finance/q3/new.md"), b"y").unwrap();

        apply(&root, &[("/Finance".to_string(), Want::Writable)], &skip);
        assert_eq!(
            mode_of(&root.join("Finance/budget.xlsx")),
            0o444,
            "only the team folder was opened"
        );
        apply(&root, &[("/Finance".to_string(), Want::Reopen)], &skip);
        assert_ne!(mode_of(&root.join("Finance/budget.xlsx")) & OWNER_WRITE, 0);
        assert_ne!(mode_of(&root.join("Finance/q3")) & OWNER_WRITE, 0);
        apply(&root, &[("/Finance".to_string(), Want::ReadOnly)], &skip);
        assert_eq!(mode_of(&root.join("Finance/q3/new.md")) & WRITE, 0);
        apply(&root, &[("/Finance".to_string(), Want::Writable)], &skip);
        assert_ne!(
            mode_of(&root.join("Finance/q3/new.md")) & OWNER_WRITE,
            0,
            "the team folder had no write bit"
        );
        let _ = std::fs::remove_dir_all(&root);
    }
}
