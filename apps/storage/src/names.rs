//! Node names and paths.

use crate::error::ApiError;

/// Longest name, in bytes of UTF-8.
pub const MAX_NAME_BYTES: usize = 255;

/// Deepest a file or folder may be: levels below its share root (the root is level 0).
pub const MAX_DEPTH: i32 = 100;

/// Names are 1–255 bytes of UTF-8, with no `/` or NUL, and not `.` or `..`.
pub fn validate(name: &str) -> Result<(), ApiError> {
    if name.is_empty() || name.len() > MAX_NAME_BYTES {
        return Err(ApiError::invalid("A name is 1 to 255 bytes long"));
    }
    if name.contains(['/', '\0']) {
        return Err(ApiError::invalid("A name can't contain \"/\" or NUL"));
    }
    if name == "." || name == ".." {
        return Err(ApiError::invalid("A name can't be \".\" or \"..\""));
    }
    Ok(())
}

/// The form two names are compared in, which names are unique by in a folder (`name_key` in
/// `storage.nodes`): "Plan.md" and "plan.MD" are the same name, as are the composed and
/// decomposed spellings of "é" (macOS file names arrive decomposed). One rule for every side that
/// compares names: crates/otterflo-names, with the runner's and the API's.
pub use otterflo_names::name_key;

/// Every person's own root's name since 2026-12-08 (contracts/product-api.md, "Private").
pub const PRIVATE_ROOT_NAME: &str = "Private";
/// Its name before: paths written then (`/My files/plan.md`) still find it ([`private_alias`]).
pub const OLD_PRIVATE_ROOT_NAME: &str = "My files";

/// Names kept for Otterflo's own folders (contracts/product-api.md, "Private" and "From chats";
/// the side panel's Favorites and Shared with you): a share root that isn't private can't take
/// one, so `/Private/…` (and `/My files/…`, its name before) is always the person's own. A team
/// folder that took one before it was kept keeps it: for "Private", its workspace's own roots
/// keep "My files" (the API decides); "Favorites" and "Shared with you" show on the Mac as
/// "<name> (team)" (the sync engine's `names::local_top_name`).
pub const RESERVED_ROOT_NAMES: [&str; 5] = [
    PRIVATE_ROOT_NAME,
    OLD_PRIVATE_ROOT_NAME,
    "From chats",
    "Favorites",
    "Shared with you",
];

/// The other name a person's own root goes by, for a path's first name: "Private" for
/// "My files" and back, compared as names are. `None` for any other name.
pub fn private_alias(first: &str) -> Option<&'static str> {
    let key = name_key(first);
    if key == name_key(OLD_PRIVATE_ROOT_NAME) {
        Some(PRIVATE_ROOT_NAME)
    } else if key == name_key(PRIVATE_ROOT_NAME) {
        Some(OLD_PRIVATE_ROOT_NAME)
    } else {
        None
    }
}

/// Refuses a reserved name for a share root that isn't private.
pub fn check_root_name(name: &str, private: bool) -> Result<(), ApiError> {
    let key = name_key(name);
    if !private && RESERVED_ROOT_NAMES.iter().any(|kept| name_key(kept) == key) {
        return Err(ApiError::invalid(
            "That name is kept for Otterflo's own folders: Private, Favorites, Shared with you and From chats.",
        ));
    }
    Ok(())
}

/// Splits `/Marketing/plan.md` into its names. A trailing `/` is allowed.
pub fn split_path(path: &str) -> Result<Vec<&str>, ApiError> {
    let Some(rest) = path.strip_prefix('/') else {
        return Err(ApiError::invalid("A path starts with \"/\""));
    };
    let rest = rest.strip_suffix('/').unwrap_or(rest);
    if rest.is_empty() {
        return Err(ApiError::invalid("A path names at least a team folder"));
    }
    let names: Vec<&str> = rest.split('/').collect();
    if names.iter().any(|n| n.is_empty()) {
        return Err(ApiError::invalid("A path has no empty names"));
    }
    Ok(names)
}

/// `name` with a number, for when it is taken: `report.pdf` is `report 2.pdf`, then `report 3.pdf`.
/// The number goes before the ending, for files and folders alike, as in the web app
/// (`nextFreeName` in `apps/web/src/lib/tree/names.ts`), so `Hero.design` stays a design. A name
/// that would grow too long loses the end of what stands before the number.
pub fn numbered(name: &str, number: u32) -> String {
    let number = format!(" {number}");
    let (stem, ending) = match name.rfind('.') {
        // What is longer than half a name isn't an ending: cutting there would leave nothing.
        Some(dot) if dot > 0 && name.len() - dot <= MAX_NAME_BYTES / 2 => name.split_at(dot),
        _ => (name, ""),
    };
    let room = MAX_NAME_BYTES - number.len() - ending.len();
    format!(
        "{}{number}{ending}",
        &stem[..stem.floor_char_boundary(room)]
    )
}

/// `parent` + `/` + `name`.
pub fn join(parent: &str, name: &str) -> String {
    let mut path = String::with_capacity(parent.len() + 1 + name.len());
    path.push_str(parent);
    path.push('/');
    path.push_str(name);
    path
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn valid_names() {
        for name in [
            "plan.md",
            "a",
            "...",
            ".hidden",
            "Q3 plan (final).docx",
            "日本語",
            &"x".repeat(255),
        ] {
            assert!(validate(name).is_ok(), "{name}");
        }
        for name in [
            "",
            ".",
            "..",
            "a/b",
            "a\0b",
            &"x".repeat(256),
            &"é".repeat(128),
        ] {
            assert!(validate(name).is_err(), "{name:?}");
        }
    }

    #[test]
    fn private_roots_answer_to_both_names() {
        assert_eq!(private_alias("My files"), Some("Private"));
        assert_eq!(private_alias("my FILES"), Some("Private"));
        assert_eq!(private_alias("private"), Some("My files"));
        assert_eq!(private_alias("Marketing"), None);
        for kept in [
            "Private",
            "PRIVATE",
            "My files",
            "From chats",
            "Favorites",
            "shared WITH you",
        ] {
            assert!(check_root_name(kept, false).is_err(), "{kept}");
            assert!(check_root_name(kept, true).is_ok(), "{kept}");
        }
        assert!(check_root_name("Private notes", false).is_ok());
    }

    #[test]
    fn case_and_normalization_insensitive() {
        assert_eq!(name_key("Plan.MD"), name_key("plan.md"));
        assert_eq!(name_key("Caf\u{e9}"), name_key("cafe\u{301}"));
        assert_eq!(name_key("ΟΔΟΣ"), name_key("οδοσ"));
        assert_eq!(name_key("οδος"), name_key("οδοσ"));
        assert_eq!(name_key("\u{212a}elvin"), name_key("kelvin"));
        assert_ne!(name_key("plan.md"), name_key("plan.mdx"));
    }

    #[test]
    fn a_number_goes_before_the_ending() {
        for (name, second) in [
            ("report.pdf", "report 2.pdf"),
            ("a.tar.gz", "a.tar 2.gz"),
            ("README", "README 2"),
            (".env", ".env 2"),
            (".env.local", ".env 2.local"),
            ("Hero.design", "Hero 2.design"),
            ("plan 2.md", "plan 2 2.md"),
            ("ends in a dot.", "ends in a dot 2."),
        ] {
            assert_eq!(numbered(name, 2), second);
        }
        assert_eq!(numbered("report.pdf", 117), "report 117.pdf");

        // Whatever the name, every number of it is a name of its own.
        for name in [
            &"x".repeat(255),
            &format!("{}.md", "x".repeat(252)),
            &format!("{}.md", "\u{1f9a6}".repeat(63)),
            &format!("a.{}", "x".repeat(253)),
            &format!("{}.{}", "\u{e9}".repeat(64), "x".repeat(126)),
            &format!(".{}", "\u{e9}".repeat(127)),
        ] {
            assert!(validate(name).is_ok(), "{name}");
            let mut seen = std::collections::HashSet::from([name_key(name)]);
            for number in [2, 3, 10, 999, u32::MAX] {
                let numbered = numbered(name, number);
                assert!(validate(&numbered).is_ok(), "{numbered}");
                assert!(!numbered.starts_with(' '), "{numbered}");
                assert!(seen.insert(name_key(&numbered)), "{numbered}");
            }
        }
        let long = format!("{}.md", "x".repeat(252));
        assert_eq!(numbered(&long, 2), format!("{} 2.md", "x".repeat(250)));
    }

    #[test]
    fn paths() {
        assert_eq!(
            split_path("/Marketing/plan.md").unwrap(),
            ["Marketing", "plan.md"]
        );
        assert_eq!(split_path("/Marketing/").unwrap(), ["Marketing"]);
        assert!(split_path("Marketing").is_err());
        assert!(split_path("/").is_err());
        assert!(split_path("//x").is_err());
        assert!(split_path("/a//b").is_err());
        assert_eq!(join("/Marketing", "plan.md"), "/Marketing/plan.md");
    }
}
