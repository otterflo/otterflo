//! File names: the storage service's rules, and the name of the local copy a conflict keeps.

/// The longest name, in bytes of UTF-8 (`contracts/storage-api.yaml`).
pub const MAX_NAME_BYTES: usize = 255;

/// Whether the storage service takes `name`: 1 to 255 bytes, no `/` or NUL, not `.` or `..`.
pub fn is_valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= MAX_NAME_BYTES
        && !name.contains(['/', '\0'])
        && name != "."
        && name != ".."
}

/// Names Otterflo keeps at the top of a drive and a workspace folder for its own folders
/// (`contracts/product-api.md`, "Private"; the side panel's Favorites and Shared with you; the
/// workspace's own skills, `contracts/skills.md`, "On a Mac"). A team folder can't take one now;
/// one that did before shows on the Mac with [`TEAM_SUFFIX`].
pub const KEPT_TOP_NAMES: [&str; 3] = ["Favorites", "Shared with you", "Skills"];

/// What a team folder named like one of [`KEPT_TOP_NAMES`] shows after its name on the Mac:
/// `Favorites (team)`.
pub const TEAM_SUFFIX: &str = " (team)";

/// The name without every [`TEAM_SUFFIX`] at its end.
fn without_suffixes(name: &str) -> &str {
    let mut base = name;
    while let Some(rest) = base.strip_suffix(TEAM_SUFFIX) {
        base = rest;
    }
    base
}

fn is_kept_base(name: &str) -> bool {
    let base = without_suffixes(name);
    KEPT_TOP_NAMES
        .iter()
        .any(|kept| kept.eq_ignore_ascii_case(base))
}

/// How a team folder's name shows at the top of a drive or a workspace folder: a name kept for
/// Otterflo's own folders, in any case, gets [`TEAM_SUFFIX`] (`Favorites` is `Favorites (team)`,
/// and a team named `Favorites (team)` is `Favorites (team) (team)`, so the two never meet);
/// every other name is as storage has it.
pub fn local_top_name(storage_name: &str) -> String {
    if is_kept_base(storage_name) {
        format!("{storage_name}{TEAM_SUFFIX}")
    } else {
        storage_name.to_string()
    }
}

/// The storage name of a folder at the top of a drive or a workspace folder, [`local_top_name`]
/// read back. `None` for a kept name without the suffix (`Favorites`): Otterflo's own folder,
/// never a team's, and never synced.
pub fn storage_top_name(local_name: &str) -> Option<String> {
    if let Some(base) = local_name.strip_suffix(TEAM_SUFFIX)
        && is_kept_base(base)
    {
        return Some(base.to_string());
    }
    (!is_kept_base(local_name)).then(|| local_name.to_string())
}

/// A storage path (`/Favorites/plan.md`) as its place on the Mac, relative to the drive or the
/// workspace folder, with its team folder named by [`local_top_name`] (`/Favorites (team)/plan.md`).
pub fn local_top_path(storage_path: &str) -> String {
    let rest = storage_path.trim_start_matches('/');
    let (top, below) = match rest.split_once('/') {
        Some((top, below)) => (top, Some(below)),
        None => (rest, None),
    };
    if top.is_empty() {
        return storage_path.to_string();
    }
    let top = local_top_name(top);
    match below {
        Some(below) => format!("/{top}/{below}"),
        None => format!("/{top}"),
    }
}

/// A path on the Mac (`/Favorites (team)/plan.md`, relative to the drive or the workspace
/// folder) as its storage path, [`local_top_path`] read back. `None` inside Otterflo's own
/// folders at the top (`/Favorites/…`).
pub fn storage_top_path(local_path: &str) -> Option<String> {
    let rest = local_path.trim_start_matches('/');
    let (top, below) = match rest.split_once('/') {
        Some((top, below)) => (top, Some(below)),
        None => (rest, None),
    };
    if top.is_empty() {
        return Some(local_path.to_string());
    }
    let top = storage_top_name(top)?;
    Some(match below {
        Some(below) => format!("/{top}/{below}"),
        None => format!("/{top}"),
    })
}

/// The name "Keep both" saves the local copy under: `<name> (<device>).<ext>`, so `plan.md`
/// edited on "Alex's Mac" becomes `plan (Alex's Mac).md`. `attempt` 2 and up add a number,
/// `plan (Alex's Mac 2).md`, for when that name is taken too. A name without an extension
/// (`Makefile`, `.env`) gets the suffix at the end. Long names are shortened to fit in 255 bytes.
pub fn conflict_copy_name(name: &str, device: &str, attempt: u32) -> String {
    let device: String = device
        .chars()
        .map(|c| if c == '/' || c == '\0' { '-' } else { c })
        .collect();
    let device = device.trim();
    let device = if device.is_empty() {
        "this device"
    } else {
        device
    };
    let label = if attempt <= 1 {
        format!(" ({device})")
    } else {
        format!(" ({device} {attempt})")
    };
    let (stem, ext) = split_extension(name);
    let budget = MAX_NAME_BYTES.saturating_sub(label.len() + ext.len());
    let stem = truncate(stem, budget);
    let mut out = format!("{stem}{label}{ext}");
    if out.len() > MAX_NAME_BYTES {
        out = truncate(&out, MAX_NAME_BYTES).to_string();
    }
    out
}

/// `("plan", ".md")` for `plan.md`; no extension for `Makefile`, `.env` or `notes.`.
fn split_extension(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(dot) if dot > 0 && dot + 1 < name.len() => name.split_at(dot),
        _ => (name, ""),
    }
}

/// At most `max` bytes, cut at a character boundary.
fn truncate(text: &str, max: usize) -> &str {
    if text.len() <= max {
        return text;
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

/// The media type a file gets from its name, like the web app's uploads.
pub fn media_type_for(name: &str) -> String {
    // TypeScript's endings are a video's too. In a workspace they are code.
    let extension = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase());
    if matches!(extension.as_deref(), Some("ts" | "mts" | "cts")) {
        return "text/typescript".to_string();
    }
    mime_guess::from_path(name)
        .first()
        .map(|mime| mime.essence_str().to_string())
        .unwrap_or_else(|| "application/octet-stream".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copies_keep_the_extension() {
        assert_eq!(
            conflict_copy_name("plan.md", "Alex's Mac", 1),
            "plan (Alex's Mac).md"
        );
        assert_eq!(
            conflict_copy_name("plan.md", "Alex's Mac", 2),
            "plan (Alex's Mac 2).md"
        );
        assert_eq!(
            conflict_copy_name("archive.tar.gz", "Mac", 1),
            "archive.tar (Mac).gz"
        );
        assert_eq!(conflict_copy_name("Makefile", "Mac", 1), "Makefile (Mac)");
        assert_eq!(conflict_copy_name(".env", "Mac", 1), ".env (Mac)");
        assert_eq!(conflict_copy_name("notes.", "Mac", 1), "notes. (Mac)");
    }

    #[test]
    fn device_names_are_made_safe() {
        assert_eq!(conflict_copy_name("a.md", "A/B", 1), "a (A-B).md");
        assert_eq!(conflict_copy_name("a.md", "  ", 1), "a (this device).md");
    }

    #[test]
    fn long_names_fit() {
        let long = format!("{}.md", "é".repeat(200));
        let copy = conflict_copy_name(&long, "Alex's Mac", 3);
        assert!(copy.len() <= MAX_NAME_BYTES, "{}", copy.len());
        assert!(copy.ends_with(" (Alex's Mac 3).md"));
        assert!(is_valid_name(&copy));
    }

    #[test]
    fn valid_names() {
        assert!(is_valid_name("plan.md"));
        assert!(is_valid_name(".env"));
        assert!(!is_valid_name(""));
        assert!(!is_valid_name("."));
        assert!(!is_valid_name(".."));
        assert!(!is_valid_name("a/b"));
        assert!(!is_valid_name("a\0b"));
        assert!(!is_valid_name(&"a".repeat(256)));
        assert!(is_valid_name(&"a".repeat(255)));
    }

    #[test]
    fn media_types() {
        assert_eq!(media_type_for("plan.md"), "text/markdown");
        assert_eq!(media_type_for("photo.PNG"), "image/png");
        assert_eq!(media_type_for("Makefile"), "application/octet-stream");
        assert_eq!(media_type_for("app.ts"), "text/typescript");
        assert_eq!(media_type_for("vite.config.mts"), "text/typescript");
    }
}

#[cfg(test)]
mod top_name_tests {
    use super::*;

    #[test]
    fn a_team_named_like_otterflos_own_folders_shows_with_a_suffix_and_maps_back() {
        assert_eq!(local_top_name("Favorites"), "Favorites (team)");
        assert_eq!(local_top_name("shared WITH you"), "shared WITH you (team)");
        assert_eq!(
            local_top_name("Favorites (team)"),
            "Favorites (team) (team)"
        );
        assert_eq!(local_top_name("Marketing"), "Marketing");
        assert_eq!(local_top_name("Favorites 2"), "Favorites 2");
        for name in [
            "Favorites",
            "Shared with you",
            "Favorites (team)",
            "Marketing",
            "Marketing (team)",
        ] {
            assert_eq!(
                storage_top_name(&local_top_name(name)).as_deref(),
                Some(name),
                "{name}"
            );
        }
        // Otterflo's own folders at the top are no team's: the workspace's skills' too.
        assert_eq!(local_top_name("Skills"), "Skills (team)");
        assert_eq!(storage_top_name("Skills"), None);
        assert_eq!(storage_top_name("Skills (team)").as_deref(), Some("Skills"));
        assert_eq!(storage_top_name("Favorites"), None);
        assert_eq!(storage_top_name("favorites"), None);
        assert_eq!(storage_top_name("Shared with you"), None);
        assert_eq!(
            storage_top_name("Marketing (team)").as_deref(),
            Some("Marketing (team)")
        );

        assert_eq!(
            local_top_path("/Favorites/plan.md"),
            "/Favorites (team)/plan.md"
        );
        assert_eq!(local_top_path("/Favorites"), "/Favorites (team)");
        assert_eq!(
            local_top_path("/Marketing/Favorites/x"),
            "/Marketing/Favorites/x"
        );
        assert_eq!(local_top_path("/"), "/");
        assert_eq!(
            storage_top_path("/Favorites (team)/plan.md").as_deref(),
            Some("/Favorites/plan.md")
        );
        assert_eq!(storage_top_path("/Favorites/link").as_deref(), None);
        assert_eq!(
            storage_top_path("/Marketing/Favorites").as_deref(),
            Some("/Marketing/Favorites")
        );
    }
}
