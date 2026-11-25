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

/// The name "Keep both" saves the local copy under: `<name> (<device>).<ext>`, so `plan.md`
/// edited on "Priya's Mac" becomes `plan (Priya's Mac).md`. `attempt` 2 and up add a number,
/// `plan (Priya's Mac 2).md`, for when that name is taken too. A name without an extension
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
            conflict_copy_name("plan.md", "Priya's Mac", 1),
            "plan (Priya's Mac).md"
        );
        assert_eq!(
            conflict_copy_name("plan.md", "Priya's Mac", 2),
            "plan (Priya's Mac 2).md"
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
        let copy = conflict_copy_name(&long, "Priya's Mac", 3);
        assert!(copy.len() <= MAX_NAME_BYTES, "{}", copy.len());
        assert!(copy.ends_with(" (Priya's Mac 3).md"));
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
    }
}
