//! Marks and locks (`contracts/desktop.md`, "Marks and locks on the drive"): the folders a drive
//! draws with Otterflo's glyphs, and the items that are Otterflo's own, which neither a drive nor a
//! workspace folder lets anyone change, rename, move or delete.
//!
//! A special folder is marked by the plain file inside it, never by a file ending
//! (`contracts/design.md`, "Marked by design.json"; `contracts/tasks-api.md`):
//!
//! - **Tasks:** a folder named `tasks` anywhere below a team folder (`/Marketing/tasks`,
//!   `/Marketing/projects/Launch/tasks`): the board glyph.
//! - **Projects:** the team's `projects` folder, directly in a team folder: the project glyph.
//! - **A project:** a folder holding `project.md`: the project glyph.
//! - **A design:** a folder holding `design.json`, or still named `<name>.design` from before the
//!   one-time rename: the design glyph.
//!
//! Locks:
//!
//! - a design's `design.json` and `index.html` (Otterflo writes them): no write, rename, move or
//!   delete;
//! - the team's `tasks` and `projects` folders themselves: no rename, move or delete. What is in
//!   them is the person's, as task files, `project.md` and artboards are.
//!
//! Names compare without regard to ASCII case. Team folders (and the root) are never marked: they
//! keep their own look. The engine works out a folder's mark from what its state holds directly
//! in it ([`Holds`]), so no folder needs an ending.

/// A folder Finder draws with one of Otterflo's glyphs (`FolderBadge` decorations).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, uniffi::Enum)]
pub enum FolderMark {
    /// A `tasks` folder below a team folder: the board glyph.
    Tasks,
    /// The team's `projects` folder: the project glyph.
    Projects,
    /// A folder holding `project.md`: the project glyph.
    Project,
    /// A folder holding `design.json` (or named `<name>.design`): the design glyph.
    Design,
}

/// What a drive keeps from changing, because Otterflo owns it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, uniffi::Enum)]
pub enum ItemLock {
    /// A design's `design.json` or `index.html`: no write, rename, move or delete.
    OtterflosFile,
    /// A team's `tasks` or `projects` folder: no rename, move or delete; what is in it is the
    /// person's.
    FixedFolder,
}

/// The file that makes a folder a project.
pub const PROJECT_FILE: &str = "project.md";
/// The file that makes a folder a design.
pub const DESIGN_FILE: &str = "design.json";
/// A design's page of every artboard, which Otterflo keeps current.
pub const DESIGN_INDEX: &str = "index.html";
/// The ending designs had before the one-time rename.
const LEGACY_DESIGN_ENDING: &str = ".design";
/// The team's tasks folder, and any task folder below a team folder (`Tasks` since 2026-12-08,
/// `tasks` before: names compare without case).
const TASKS: &str = "Tasks";
/// The team's projects folder (`Projects`, `projects` before).
const PROJECTS: &str = "Projects";

/// What a folder holds directly that marks it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Holds {
    /// A file named `design.json`.
    pub design: bool,
    /// A file named `project.md`.
    pub project: bool,
}

fn parts(path: &str) -> Vec<&str> {
    path.split('/').filter(|part| !part.is_empty()).collect()
}

/// The folder's mark, from its storage path (`/Marketing/Social posts`) and what it holds.
pub fn folder_mark(path: &str, holds: Holds) -> Option<FolderMark> {
    let parts = parts(path);
    // The root and the team folders keep their own look.
    let name = *parts.last()?;
    if parts.len() < 2 {
        return None;
    }
    if parts.len() == 2 && name.eq_ignore_ascii_case(TASKS) {
        return Some(FolderMark::Tasks);
    }
    if parts.len() == 2 && name.eq_ignore_ascii_case(PROJECTS) {
        return Some(FolderMark::Projects);
    }
    if holds.design || has_legacy_design_ending(name) {
        return Some(FolderMark::Design);
    }
    if holds.project {
        return Some(FolderMark::Project);
    }
    if name.eq_ignore_ascii_case(TASKS) {
        return Some(FolderMark::Tasks);
    }
    None
}

fn has_legacy_design_ending(name: &str) -> bool {
    name.len() > LEGACY_DESIGN_ENDING.len()
        && name
            .get(name.len() - LEGACY_DESIGN_ENDING.len()..)
            .is_some_and(|end| end.eq_ignore_ascii_case(LEGACY_DESIGN_ENDING))
}

/// Whether the folder at `path` is a design: below a team folder, holding `design.json` or named
/// `<name>.design`.
pub fn is_design(path: &str, holds: Holds) -> bool {
    folder_mark(path, holds) == Some(FolderMark::Design)
}

/// Whether the folder at `path` is a team's `tasks` or `projects` folder, which stays where it
/// is.
pub fn is_fixed_folder(path: &str) -> bool {
    let parts = parts(path);
    parts.len() == 2
        && (parts[1].eq_ignore_ascii_case(TASKS) || parts[1].eq_ignore_ascii_case(PROJECTS))
}

/// Whether a file of this name is Otterflo's when its folder is a design.
pub fn is_design_file_name(name: &str) -> bool {
    name.eq_ignore_ascii_case(DESIGN_FILE) || name.eq_ignore_ascii_case(DESIGN_INDEX)
}

/// Whether a file of this name, added, removed or renamed, changes its folder's mark: the
/// folder (and a design's `index.html` beside it) is reported again.
pub fn marks_its_folder(name: &str) -> bool {
    name.eq_ignore_ascii_case(DESIGN_FILE) || name.eq_ignore_ascii_case(PROJECT_FILE)
}

/// The lock of the item at `path`: for a folder, whether it is fixed; for a file, whether it is a
/// design's `design.json` or `index.html` (`parent_is_design`: its folder is a design).
pub fn lock_of(path: &str, is_folder: bool, parent_is_design: bool) -> Option<ItemLock> {
    if is_folder {
        return is_fixed_folder(path).then_some(ItemLock::FixedFolder);
    }
    let name = parts(path).last().copied().unwrap_or_default();
    (parent_is_design && is_design_file_name(name)).then_some(ItemLock::OtterflosFile)
}

/// Added to an item's metadata version, so the system reads a mark or a lock that changed
/// without a rename (`design.json` arriving in a folder) as new metadata.
pub fn version_tag(mark: Option<FolderMark>, lock: Option<ItemLock>) -> &'static str {
    match (mark, lock) {
        (Some(FolderMark::Tasks), Some(_)) => ".tl",
        (Some(FolderMark::Projects), Some(_)) => ".pl",
        (Some(FolderMark::Tasks), None) => ".t",
        (Some(FolderMark::Projects), None) => ".s",
        (Some(FolderMark::Project), _) => ".p",
        (Some(FolderMark::Design), _) => ".d",
        (None, Some(ItemLock::OtterflosFile)) => ".o",
        (None, Some(ItemLock::FixedFolder)) => ".f",
        (None, None) => "",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOTHING: Holds = Holds {
        design: false,
        project: false,
    };
    const DESIGN: Holds = Holds {
        design: true,
        project: false,
    };
    const PROJECT: Holds = Holds {
        design: false,
        project: true,
    };

    #[test]
    fn a_teams_tasks_and_projects_folders_are_marked_and_fixed() {
        assert_eq!(
            folder_mark("/Marketing/tasks", NOTHING),
            Some(FolderMark::Tasks)
        );
        assert_eq!(
            folder_mark("/Marketing/Tasks", NOTHING),
            Some(FolderMark::Tasks)
        );
        assert_eq!(
            folder_mark("/Marketing/projects", NOTHING),
            Some(FolderMark::Projects)
        );
        assert!(is_fixed_folder("/Marketing/tasks"));
        assert!(is_fixed_folder("/Marketing/PROJECTS/"));
        assert!(!is_fixed_folder("/Marketing/projects/Launch/tasks"));
        assert!(!is_fixed_folder("/Marketing/notes"));
        assert!(!is_fixed_folder("/tasks"), "a team folder of that name");
        assert_eq!(
            lock_of("/Marketing/tasks", true, false),
            Some(ItemLock::FixedFolder)
        );
        assert_eq!(
            lock_of("/Marketing/tasks/MKT-1 Draft.md", false, false),
            None
        );
    }

    #[test]
    fn a_tasks_folder_anywhere_below_a_team_gets_the_board() {
        assert_eq!(
            folder_mark("/Marketing/projects/Launch/tasks", NOTHING),
            Some(FolderMark::Tasks)
        );
        assert_eq!(
            folder_mark("/Marketing/notes/TASKS", NOTHING),
            Some(FolderMark::Tasks)
        );
        assert_eq!(folder_mark("/tasks", NOTHING), None, "a team folder");
        assert_eq!(folder_mark("/", NOTHING), None);
        assert_eq!(folder_mark("/Marketing/projects/x", NOTHING), None);
        assert_eq!(
            folder_mark("/Marketing/sub/projects", NOTHING),
            None,
            "only the team's projects folder"
        );
    }

    #[test]
    fn a_folder_holding_project_md_is_a_project() {
        assert_eq!(
            folder_mark("/Marketing/projects/Launch", PROJECT),
            Some(FolderMark::Project)
        );
        assert_eq!(
            folder_mark("/Marketing/Launch", PROJECT),
            Some(FolderMark::Project),
            "projects from before the projects folder"
        );
        assert_eq!(folder_mark("/Marketing", PROJECT), None);
    }

    #[test]
    fn a_folder_holding_design_json_is_a_design_and_so_is_a_legacy_name() {
        assert_eq!(
            folder_mark("/Marketing/Social posts", DESIGN),
            Some(FolderMark::Design)
        );
        assert_eq!(
            folder_mark("/Marketing/Spring launch.design", NOTHING),
            Some(FolderMark::Design)
        );
        assert_eq!(
            folder_mark("/Marketing/Spring launch.DESIGN", NOTHING),
            Some(FolderMark::Design)
        );
        assert_eq!(folder_mark("/Marketing/.design", NOTHING), None);
        assert_eq!(folder_mark("/Marketing/design", NOTHING), None);
        assert!(is_design(
            "/Marketing/projects/Launch",
            Holds {
                design: true,
                project: true
            }
        ));
        assert_eq!(
            folder_mark("/Spring.design", NOTHING),
            None,
            "a team folder"
        );
    }

    #[test]
    fn a_designs_own_files_are_locked() {
        for name in ["design.json", "Design.JSON", "index.html", "INDEX.html"] {
            assert_eq!(
                lock_of(&format!("/Marketing/Social posts/{name}"), false, true),
                Some(ItemLock::OtterflosFile),
                "{name}"
            );
            assert_eq!(
                lock_of(&format!("/Marketing/site/{name}"), false, false),
                None,
                "{name} outside a design"
            );
        }
        for name in [
            "artboards/instagram-post.html",
            "assets/logo.svg",
            "notes.md",
        ] {
            assert_eq!(
                lock_of(&format!("/Marketing/Social posts/{name}"), false, true),
                None,
                "{name} is the person's"
            );
        }
        assert_eq!(
            lock_of("/Marketing/Social posts/design.json", true, true),
            None,
            "a folder of that name"
        );
    }

    #[test]
    fn marker_files_and_tags() {
        assert!(marks_its_folder("design.json"));
        assert!(marks_its_folder("PROJECT.md"));
        assert!(!marks_its_folder("index.html"));
        assert!(is_design_file_name("index.HTML"));
        assert!(!is_design_file_name("index.htm"));
        assert_eq!(version_tag(None, None), "");
        assert_ne!(
            version_tag(Some(FolderMark::Tasks), Some(ItemLock::FixedFolder)),
            version_tag(Some(FolderMark::Tasks), None)
        );
        assert_ne!(
            version_tag(None, Some(ItemLock::OtterflosFile)),
            version_tag(None, None)
        );
    }
}
