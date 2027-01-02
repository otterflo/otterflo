//! The "Never synced" list (`contracts/desktop.md`): files that stay on the computer and never
//! upload.
//! This is the only place the list lives; uploads, enumeration and the mirror all ask here.
//!
//! Names compare without regard to ASCII case, as on a default (case-insensitive) APFS volume,
//! where `.ds_store` and `.DS_Store` are the same file.

/// The list as people read it, for settings pages and docs.
pub const NEVER_SYNCED: &[&str] = &[
    ".DS_Store",
    "._*",
    "Icon\\r",
    ".localized",
    ".Trashes",
    ".claude/settings.local.json",
    "*.swp",
    "*~",
    ".#*",
    "desktop.ini",
    "Thumbs.db",
];

/// The Favorites folder the desktop app keeps at the top of a drive or workspace folder: links to
/// the person's starred files, on this computer only (contracts/side-panel.md, "Favorites"). A team
/// folder of that name in Otterflo syncs as any other.
pub const FAVORITES_FOLDER: &str = "Favorites";

/// Names that never sync wherever they are. `desktop.ini` and `Thumbs.db` are what Windows'
/// Explorer writes into folders (their look and thumbnails), as `.DS_Store` is the Finder's.
const EXACT: &[&str] = &[
    ".DS_Store",
    "Icon\r",
    ".localized",
    ".Trashes",
    "desktop.ini",
    "Thumbs.db",
];

/// Whether one file or folder name is on the list by itself. `settings.local.json` is only on it
/// inside a `.claude` folder, so it needs the path: see [`is_never_synced`].
pub fn is_never_synced_name(name: &str) -> bool {
    EXACT.iter().any(|exact| name.eq_ignore_ascii_case(exact))
        // AppleDouble files: macOS keeps resource forks and metadata in `._<name>`.
        || name.starts_with("._")
        // Editors' swap, backup and lock files: vim, emacs and many others.
        || name.to_ascii_lowercase().ends_with(".swp")
        || name.ends_with('~')
        || name.starts_with(".#")
}

/// Whether a file's name says it holds keys (`.env`, `.npmrc`, `dev.pem`): a new one on this
/// computer stays here, so nobody uploads their keys by keeping their code in a synced folder. One
/// that is in Otterflo already, because someone put it there, syncs as any other file: this list
/// is asked only where a new item is made, never by the rules above. A `.key` is a Keynote
/// document as often as a key, so it syncs.
pub fn is_private_name(name: &str) -> bool {
    use otterflo_policy::private_files::{is_key_document, is_private_file};
    is_private_file(name) && !is_key_document(name)
}

/// Whether a path never syncs: when any part of it is on the list (so everything inside
/// `.Trashes` stays too), or it is a `.claude/settings.local.json` at any depth. Paths are `/`
/// separated, relative to the drive or starting with `/` like storage paths
/// (`/Marketing/.claude/settings.local.json`).
pub fn is_never_synced(path: &str) -> bool {
    let parts: Vec<&str> = path.split('/').filter(|part| !part.is_empty()).collect();
    parts.iter().any(|part| is_never_synced_name(part))
        || parts.windows(2).any(|pair| {
            pair[0].eq_ignore_ascii_case(".claude")
                && pair[1].eq_ignore_ascii_case("settings.local.json")
        })
}

/// Whether a child named `name` in the folder at `parent_path` never syncs.
pub fn is_never_synced_child(parent_path: &str, name: &str) -> bool {
    is_never_synced(&join(parent_path, name))
}

/// `parent` + `/` + `name`, for storage-style paths.
pub(crate) fn join(parent: &str, name: &str) -> String {
    if parent.is_empty() || parent == "/" {
        format!("/{name}")
    } else {
        format!("{}/{name}", parent.trim_end_matches('/'))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_listed_names_never_sync() {
        for name in [
            ".DS_Store",
            ".ds_store",
            "._plan.md",
            "._",
            "Icon\r",
            ".localized",
            ".Trashes",
            "plan.md.swp",
            ".plan.md.swp",
            "PLAN.SWP",
            "plan.md~",
            "~",
            ".#plan.md",
            "desktop.ini",
            "Desktop.ini",
            "Thumbs.db",
            "thumbs.db",
        ] {
            assert!(is_never_synced_name(name), "{name:?} should never sync");
            assert!(is_never_synced(&format!("/Marketing/{name}")), "{name:?}");
            assert!(is_never_synced(name), "{name:?} without a folder");
        }
    }

    #[test]
    fn ordinary_names_sync() {
        for name in [
            "plan.md",
            "Icon",
            "Icon.png",
            "icon\r.txt",
            ".claude",
            "settings.local.json",
            ".env",
            ".gitignore",
            "swp",
            "notes.swp.md",
            "~plan.md",
            "#plan#",
            ".DS_Store.txt",
            "a._b",
            "DS_Store",
            "desktop.ini.md",
            "Thumbs.db.bak",
        ] {
            assert!(!is_never_synced_name(name), "{name:?} should sync");
            assert!(!is_never_synced(&format!("/Marketing/{name}")), "{name:?}");
        }
    }

    #[test]
    fn names_that_say_keys_are_told_from_the_list() {
        for name in [".env", ".env.local", ".npmrc", "dev.pem", "id_ed25519"] {
            assert!(is_private_name(name), "{name:?}");
            assert!(
                !is_never_synced_name(name),
                "{name:?} syncs once it is in Otterflo"
            );
        }
        for name in [".env.example", "Pitch.key", "plan.md", "id_ed25519.pub"] {
            assert!(!is_private_name(name), "{name:?}");
        }
    }

    #[test]
    fn claude_local_settings_never_sync_at_any_depth() {
        assert!(is_never_synced("/Engineering/.claude/settings.local.json"));
        assert!(is_never_synced(
            "/Engineering/site/.claude/settings.local.json"
        ));
        assert!(is_never_synced(".claude/settings.local.json"));
        assert!(is_never_synced("/Engineering/.Claude/Settings.Local.json"));
        // Claude Code's shared settings and other files in .claude do sync.
        assert!(!is_never_synced("/Engineering/.claude/settings.json"));
        assert!(!is_never_synced("/Engineering/.claude/commands/review.md"));
        assert!(!is_never_synced("/Engineering/.claude"));
        // Only directly inside a .claude folder.
        assert!(!is_never_synced("/Engineering/settings.local.json"));
        assert!(!is_never_synced(
            "/Engineering/.claude/nested/settings.local.json"
        ));
        assert!(is_never_synced_child(
            "/Engineering/.claude",
            "settings.local.json"
        ));
        assert!(!is_never_synced_child(
            "/Engineering",
            "settings.local.json"
        ));
    }

    #[test]
    fn everything_inside_a_listed_folder_stays() {
        assert!(is_never_synced("/Marketing/.Trashes/501/plan.md"));
        assert!(is_never_synced("/Marketing/._folder/plan.md"));
        assert!(!is_never_synced("/Marketing/folder/plan.md"));
    }

    #[test]
    fn paths_split_on_slashes_only() {
        assert!(!is_never_synced(""));
        assert!(!is_never_synced("/"));
        assert!(is_never_synced("//Marketing//.DS_Store"));
        assert_eq!(join("/", "a"), "/a");
        assert_eq!(join("", "a"), "/a");
        assert_eq!(join("/M/", "a"), "/M/a");
        assert_eq!(join("/M", "a"), "/M/a");
    }

    #[test]
    fn the_display_list_covers_every_rule() {
        assert_eq!(NEVER_SYNCED.len(), 11);
        for shown in [
            ".DS_Store",
            ".localized",
            ".Trashes",
            "desktop.ini",
            "Thumbs.db",
        ] {
            assert!(is_never_synced_name(shown));
        }
        assert!(is_never_synced(NEVER_SYNCED[5]));
    }
}
