//! Finding the person's own Codex (contracts/desktop.md, "Codex"): `codex` on the login shell's
//! `PATH`, then where OpenAI's installers put it (npm's global bin, Homebrew's cask, the Codex
//! app), and its version from `codex --version` ("codex-cli 0.171.0"). The app's own adapter
//! folder holds a `codex` launcher of `@openai/codex` without its binary: it is never looked at.

use std::path::{Path, PathBuf};

use crate::claude_code::detect::{executable, find_named_in, version_of};

/// The Codex app's own CLI, which the person's sign-in in the app also uses.
pub const CODEX_APP_CLI: &str = "/Applications/Codex.app/Contents/Resources/codex";

/// Where Codex's installers put it, after whatever the login shell's `PATH` says.
pub fn usual_places(home: &Path) -> Vec<PathBuf> {
    if crate::platform::OS == crate::platform::Os::Windows {
        let mut places = Vec::new();
        if let Some(appdata) = std::env::var_os("APPDATA").map(PathBuf::from).filter(|dir| dir.is_absolute()) {
            places.push(appdata.join("npm").join("codex.cmd"));
        }
        places.extend([home.join(".bun").join("bin").join("codex.exe"), home.join(".volta").join("bin").join("codex.exe")]);
        return places;
    }
    vec![
        PathBuf::from("/opt/homebrew/bin/codex"),
        PathBuf::from("/usr/local/bin/codex"),
        home.join(".npm-global/bin/codex"),
        home.join(".local/bin/codex"),
        home.join(".bun/bin/codex"),
        home.join(".volta/bin/codex"),
        PathBuf::from(CODEX_APP_CLI),
    ]
}

/// The first `codex` that is a file and executable: each `PATH` folder, then the usual places.
pub fn find_in(path_var: Option<&str>, home: &Path, is_executable: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    find_named_in(path_var, "codex", &usual_places(home), is_executable)
}

/// The person's `codex` and its version, with the login shell's `PATH`.
pub async fn detect(home: &Path, path_var: &str) -> (Option<PathBuf>, Option<String>) {
    let Some(found) = find_in(Some(path_var), home, executable) else { return (None, None) };
    let version = version_of(&found, Some(path_var)).await;
    (Some(found), version)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::claude_code::detect::parse_version;

    #[cfg(unix)]
    #[test]
    fn finds_codex_on_the_path_then_where_its_installers_put_it() {
        let home = Path::new("/Users/alex");
        let has = |found: &'static [&'static str]| move |path: &Path| found.iter().any(|f| Path::new(f) == path);
        assert_eq!(
            find_in(Some("/usr/bin:/Users/alex/.nvm/versions/node/v24.0.0/bin"), home, has(&["/Users/alex/.nvm/versions/node/v24.0.0/bin/codex", "/opt/homebrew/bin/codex"])),
            Some(PathBuf::from("/Users/alex/.nvm/versions/node/v24.0.0/bin/codex"))
        );
        assert_eq!(find_in(Some("/usr/bin"), home, has(&["/opt/homebrew/bin/codex"])), Some(PathBuf::from("/opt/homebrew/bin/codex")));
        // The Codex app's own comes last.
        assert_eq!(find_in(Some("/usr/bin"), home, has(&[CODEX_APP_CLI])), Some(PathBuf::from(CODEX_APP_CLI)));
        assert_eq!(find_in(Some("bin:"), home, has(&["bin/codex"])), None);
        assert_eq!(find_in(None, home, has(&[])), None);
        // Its version line.
        assert_eq!(parse_version("codex-cli 0.171.0\n").as_deref(), Some("0.171.0"));
    }
}
