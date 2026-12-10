//! How Otterflo compares file and folder names. Two names are the same name in a folder when their
//! keys are equal (`name_key`): regardless of case, and of composed or decomposed accents (macOS
//! file names arrive decomposed). The storage service keeps names unique by this key
//! (`apps/storage/src/names.rs`), so every check that asks whether two names are the same, or
//! whether a path is inside a folder, compares by it too: the runner's repo scopes and git proxy,
//! and the product API's scopes, paths and folder moves (`nameKey` in
//! `apps/api/src/common/lib/name-key.ts`). Both languages' tests read the same cases, `cases.json`.
//!
//! A path's key is its names' keys joined by `/`: `name_key` of a whole path compares it name by
//! name, since neither normalization nor case reaches across a `/`.

use unicode_normalization::UnicodeNormalization;

/// The form two names are compared in: "Plan.md" and "plan.MD" are the same name in a folder,
/// as are the composed and decomposed spellings of "é".
///
/// Composed (NFC), upper-cased, lower-cased, then composed again. Upper-casing before
/// lower-casing folds characters whose lower case depends on context (Greek final sigma), that
/// have several lower-case partners (the Kelvin sign) or that upper-case to more than one
/// (`ß` is `SS`, `ﬁ` is `FI`). Compatibility forms stay apart: `Ａ` is not `A`.
pub fn name_key(name: &str) -> String {
    let composed: String = name.nfc().collect();
    composed.to_uppercase().to_lowercase().nfc().collect()
}

/// Whether two names (or two paths) are the same in a folder: equal, or of the same `name_key`.
pub fn same_name(a: &str, b: &str) -> bool {
    a == b || name_key(a) == name_key(b)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize)]
    struct Cases {
        same: Vec<(String, String)>,
        different: Vec<(String, String)>,
        keys: Vec<KeyCase>,
    }

    #[derive(Deserialize)]
    struct KeyCase {
        name: String,
        key: String,
    }

    /// The cases the API's tests read too (apps/api/src/common/lib/__tests__/name-key.spec.ts).
    fn cases() -> Cases {
        serde_json::from_str(include_str!("../cases.json")).unwrap()
    }

    #[test]
    fn keys_names_as_the_shared_cases_say() {
        let cases = cases();
        assert!(cases.same.len() > 10 && cases.different.len() > 5 && cases.keys.len() > 5);
        for (a, b) in &cases.same {
            assert!(same_name(a, b), "{a:?} and {b:?} are the same name");
            assert_eq!(name_key(a), name_key(b), "{a:?} and {b:?}");
        }
        for (a, b) in &cases.different {
            assert!(!same_name(a, b), "{a:?} and {b:?} are different names");
        }
        for case in &cases.keys {
            assert_eq!(name_key(&case.name), case.key, "the key of {:?}", case.name);
            // A key is its own key.
            assert_eq!(name_key(&case.key), case.key);
        }
    }

    #[test]
    fn keys_a_path_name_by_name() {
        for (a, b) in cases().same {
            let joined = |path: &str| path.split('/').map(name_key).collect::<Vec<_>>().join("/");
            assert_eq!(name_key(&a), joined(&a), "{a:?}");
            assert_eq!(name_key(&b), joined(&b), "{b:?}");
        }
    }
}
