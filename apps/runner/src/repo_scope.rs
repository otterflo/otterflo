//! A helper's scope in a repo (contracts/github.md, "Agents a run starts", "Inside the scope"):
//! which files of a push a helper may change. One rule, kept alike on every side that checks it:
//! this runner's git proxy for its own runs and the deployment's git proxy for a server's run
//! (`git_proxy.rs`), and the API's check of a server's push that asks
//! (`apps/api/src/github/lib/repo-scope.ts`). Both sides' tests read the same cases,
//! `testdata/repo-scope.json`: a change to the rule changes both sides, and the cases with them.
//!
//! - A path splits at `/` into names. Empty names and `.` are dropped, so a leading `/` or `./`, a
//!   trailing `/` and `//` change nothing.
//! - Names compare whole, as the workspace compares them (`name_key`): regardless of case and of
//!   composed or decomposed accents. `src/pricing` holds `src/Pricing/table.tsx`, never
//!   `src/pricing-old.ts`.
//! - Nothing is decoded or resolved. A path with a name that is `..`, or that holds a backslash, a
//!   control character or a percent-escape of `/`, `\`, `.` or `%`, is never inside a scope, and
//!   as a scope path holds nothing; so does a path with no names. A layer that decodes or resolves
//!   paths can't read one of them as a path inside the scope.

use unicode_normalization::UnicodeNormalization;

/// Percent-escapes of `/`, `\`, `.` and `%`, in lower case.
const ESCAPES: [&str; 4] = ["%2f", "%5c", "%2e", "%25"];

/// A path's names, or None when the rule never reads it as a path.
pub fn names(path: &str) -> Option<Vec<&str>> {
    let mut names = Vec::new();
    for name in path.split('/') {
        if name.is_empty() || name == "." {
            continue;
        }
        if name == ".."
            || name.contains('\\')
            || name.chars().any(is_control)
            || escapes_a_separator(name)
        {
            return None;
        }
        names.push(name);
    }
    Some(names)
}

/// U+0000 to U+001F and U+007F to U+009F.
fn is_control(c: char) -> bool {
    c <= '\u{1f}' || ('\u{7f}'..='\u{9f}').contains(&c)
}

fn escapes_a_separator(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    ESCAPES.iter().any(|escape| lower.contains(escape))
}

/// The form two names compare in, the workspace's (`name_key` in `apps/storage/src/names.rs`):
/// composed, upper-cased, then lower-cased, which folds Greek final sigma and `ß` too.
pub fn name_key(name: &str) -> String {
    let composed: String = name.nfc().collect();
    composed.to_uppercase().to_lowercase().nfc().collect()
}

/// Whether `names` begins with every name of `prefix`.
fn starts_with(names: &[&str], prefix: &[&str]) -> bool {
    prefix.len() <= names.len()
        && prefix
            .iter()
            .zip(names)
            .all(|(a, b)| a == b || name_key(a) == name_key(b))
}

/// Whether `path`, a file in a repo, is inside `scope`, a path in the same repo.
pub fn is_inside(path: &str, scope: &str) -> bool {
    match (names(path), names(scope)) {
        (Some(path), Some(scope)) => !scope.is_empty() && starts_with(&path, &scope),
        _ => false,
    }
}

/// A helper's `write` paths (workspace paths) in the repo mounted at `repo` (a workspace path):
/// None when one of them is the repo's folder or holds it (the whole repo); otherwise the names
/// below the repo's folder of those inside it, as they spell them, each once, in order. Empty:
/// nothing in the repo.
pub fn in_repo(write: &[String], repo: &str) -> Option<Vec<String>> {
    let Some(repo) = names(repo).filter(|names| !names.is_empty()) else {
        return Some(Vec::new());
    };
    let mut inside: Vec<Vec<&str>> = Vec::new();
    for path in write {
        let Some(path) = names(path).filter(|names| !names.is_empty()) else {
            continue;
        };
        if starts_with(&repo, &path) {
            return None;
        }
        if !starts_with(&path, &repo) {
            continue;
        }
        let below = &path[repo.len()..];
        if !inside
            .iter()
            .any(|known| known.len() == below.len() && starts_with(known, below))
        {
            inside.push(below.to_vec());
        }
    }
    Some(inside.iter().map(|names| names.join("/")).collect())
}

/// The files outside a helper's scope in a repo (`in_repo`'s paths), in their order.
pub fn outside<'a>(files: &'a [String], scope: &[String]) -> Vec<&'a str> {
    files
        .iter()
        .map(String::as_str)
        .filter(|file| !scope.iter().any(|root| is_inside(file, root)))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Cases {
        inside: Vec<InsideCase>,
        repo_scope: Vec<RepoScopeCase>,
    }

    #[derive(Deserialize)]
    struct InsideCase {
        path: String,
        scope: String,
        inside: bool,
    }

    #[derive(Deserialize)]
    struct RepoScopeCase {
        write: Vec<String>,
        repo: String,
        scope: Option<Vec<String>>,
    }

    /// The cases the API's tests read too (apps/api/src/github/lib/__tests__/repo-scope.spec.ts).
    fn cases() -> Cases {
        serde_json::from_str(include_str!("testdata/repo-scope.json")).unwrap()
    }

    #[test]
    fn decides_what_is_inside_a_scope_as_the_shared_cases_say() {
        let cases = cases().inside;
        assert!(cases.len() > 40);
        for case in cases {
            assert_eq!(
                is_inside(&case.path, &case.scope),
                case.inside,
                "{:?} inside {:?}",
                case.path,
                case.scope
            );
        }
    }

    #[test]
    fn maps_write_paths_into_a_repo_as_the_shared_cases_say() {
        let cases = cases().repo_scope;
        assert!(cases.len() > 20);
        for case in cases {
            assert_eq!(
                in_repo(&case.write, &case.repo),
                case.scope,
                "{:?} in the repo at {:?}",
                case.write,
                case.repo
            );
        }
    }

    #[test]
    fn lists_the_files_outside_in_their_order() {
        let files: Vec<String> = [
            "src/pricing/table.tsx",
            "README.md",
            "./src/Pricing/copy.md",
            "src/pricing/../app.ts",
            "docs/pricing.md",
        ]
        .map(String::from)
        .to_vec();
        let scope = ["src/pricing".to_string(), "docs/pricing.md".to_string()];
        assert_eq!(
            outside(&files, &scope),
            ["README.md", "src/pricing/../app.ts"]
        );
        assert_eq!(outside(&files, &[]).len(), files.len());
    }

    /// The workspace's own key (apps/storage/src/names.rs): the same name in a folder.
    #[test]
    fn keys_names_as_the_workspace_does() {
        assert_eq!(name_key("Plan.md"), name_key("plan.MD"));
        assert_eq!(name_key("cafe\u{301}"), name_key("Caf\u{e9}"));
        assert_eq!(
            name_key("\u{3a3}\u{39f}\u{3a6}\u{39f}\u{3a3}"),
            "\u{3c3}\u{3bf}\u{3c6}\u{3bf}\u{3c2}"
        );
        assert_eq!(name_key("Stra\u{df}e"), name_key("STRASSE"));
        assert_ne!(name_key("pricing"), name_key("pricing-old"));
    }
}
