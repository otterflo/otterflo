//! Finding the person's own Claude Code (contracts/desktop.md, "Claude Code"): `claude` on the
//! login shell's `PATH`, then the usual install places, and its version from `claude --version`.
//! Nothing else runs `claude` here except its `mcp` subcommands (./mcp.rs), `claude auth status`
//! (./account.rs), and, for a run the person sent to this Mac, its ACP adapter (src/mac_runs).

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    pub installed: bool,
    /// `2.1.323`, from `claude --version`.
    pub version: Option<String>,
    /// Where it is: `/Users/alex/.local/bin/claude`.
    pub path: Option<String>,
}

const PATH_START: &str = "__OTTERFLO_PATH_START__";
const PATH_END: &str = "__OTTERFLO_PATH_END__";

/// Where Claude Code's installers put it, beside whatever the login shell's `PATH` says: on
/// Windows its native installer's `%USERPROFILE%\.local\bin\claude.exe` and npm's
/// `%APPDATA%\npm\claude.cmd`.
pub fn usual_places(home: &Path) -> Vec<PathBuf> {
    if crate::platform::OS == crate::platform::Os::Windows {
        let mut places = vec![home.join(".local").join("bin").join("claude.exe")];
        if let Some(appdata) = std::env::var_os("APPDATA").map(PathBuf::from).filter(|dir| dir.is_absolute()) {
            places.push(appdata.join("npm").join("claude.cmd"));
        }
        places.extend([home.join(".bun").join("bin").join("claude.exe"), home.join(".volta").join("bin").join("claude.exe")]);
        return places;
    }
    vec![
        home.join(".local/bin/claude"),
        home.join(".claude/local/claude"),
        PathBuf::from("/opt/homebrew/bin/claude"),
        PathBuf::from("/usr/local/bin/claude"),
        home.join(".npm-global/bin/claude"),
        home.join(".bun/bin/claude"),
        home.join(".volta/bin/claude"),
    ]
}

/// The `PATH` a login shell printed between our markers, ignoring whatever else its profile printed.
pub fn path_from_shell_output(output: &str) -> Option<String> {
    let start = output.rfind(PATH_START)? + PATH_START.len();
    let end = start + output[start..].find(PATH_END)?;
    let path = output[start..end].trim();
    (!path.is_empty()).then(|| path.to_string())
}

/// `2.1.323 (Claude Code)` → `2.1.323`. The first word that starts with a digit and has a dot.
pub fn parse_version(output: &str) -> Option<String> {
    output
        .split_whitespace()
        .map(|word| word.trim_start_matches('v').trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '.'))
        .find(|word| word.starts_with(|c: char| c.is_ascii_digit()) && word.contains('.'))
        .map(str::to_string)
}

/// The first `claude` that is a file and executable: each `PATH` folder in order, then the usual places.
pub fn find_in(path_var: Option<&str>, usual: &[PathBuf], is_executable: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    find_named_in(path_var, "claude", usual, is_executable)
}

/// The first `name` that is a file and executable: each absolute `PATH` folder in order, then the
/// usual places (src/codex/detect.rs looks for `codex` this way).
pub fn find_named_in(path_var: Option<&str>, name: &str, usual: &[PathBuf], is_executable: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    crate::platform::find_program(path_var, name, usual, is_executable)
}

/// `<program> --version`'s version, with the login shell's `PATH`, at most 10 seconds.
pub async fn version_of(program: &Path, path_var: Option<&str>) -> Option<String> {
    let mut command = crate::platform::command(program);
    command.arg("--version").stdin(std::process::Stdio::null()).kill_on_drop(true);
    if let Some(path) = path_var {
        command.env("PATH", path);
    }
    match tokio::time::timeout(Duration::from_secs(10), command.output()).await {
        Ok(Ok(output)) if output.status.success() => parse_version(&String::from_utf8_lossy(&output.stdout)),
        _ => None,
    }
}

pub fn executable(path: &Path) -> bool {
    crate::platform::is_executable(path)
}

/// The login shell's `PATH`, the way a terminal would see it. Profiles that print, prompt or hang
/// are cut off after a few seconds.
pub async fn login_shell_path() -> Option<String> {
    // Windows has no login shell: the app gets the person's `PATH` from Windows itself.
    if crate::platform::OS == crate::platform::Os::Windows {
        return None;
    }
    let shell = std::env::var("SHELL").ok().filter(|shell| shell.starts_with('/')).unwrap_or_else(|| "/bin/zsh".into());
    let script = format!("printf '\\n{PATH_START}%s{PATH_END}\\n' \"$PATH\"");
    // Interactive too, as Terminal starts it, so a PATH set in ~/.zshrc counts.
    for flags in [["-i", "-l", "-c"].as_slice(), ["-l", "-c"].as_slice()] {
        let mut command = crate::platform::command(&shell);
        command.args(flags).arg(&script).stdin(std::process::Stdio::null()).kill_on_drop(true);
        if let Ok(Ok(output)) = tokio::time::timeout(Duration::from_secs(8), command.output()).await
            && let Some(path) = path_from_shell_output(&String::from_utf8_lossy(&output.stdout))
        {
            return Some(path);
        }
    }
    None
}

/// Finds Claude Code and asks it its version (`claude --version` only).
pub async fn detect(home: &Path) -> Installed {
    let path_var = login_shell_path().await.or_else(|| std::env::var("PATH").ok());
    let Some(found) = find_in(path_var.as_deref(), &usual_places(home), executable) else {
        return Installed::default();
    };
    let version = version_of(&found, path_var.as_deref()).await;
    Installed { installed: true, version, path: Some(found.display().to_string()) }
}

/// The login shell's `PATH`, for running `claude mcp …` the way a terminal would.
pub async fn shell_path_or_default() -> String {
    login_shell_path()
        .await
        .or_else(|| std::env::var("PATH").ok())
        .unwrap_or_else(|| "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_version_line() {
        assert_eq!(parse_version("2.1.323 (Claude Code)\n").as_deref(), Some("2.1.323"));
        assert_eq!(parse_version("claude v2.0.1").as_deref(), Some("2.0.1"));
        assert_eq!(parse_version("Claude Code 1.0.98 (build abc)").as_deref(), Some("1.0.98"));
        assert_eq!(parse_version("command not found"), None);
        assert_eq!(parse_version(""), None);
    }

    #[test]
    fn finds_the_path_between_the_markers() {
        let noisy = format!("Welcome back!\nnvm is loaded\n{PATH_START}/opt/homebrew/bin:/usr/bin{PATH_END}\nbye\n");
        assert_eq!(path_from_shell_output(&noisy).as_deref(), Some("/opt/homebrew/bin:/usr/bin"));
        assert_eq!(path_from_shell_output("no markers"), None);
        assert_eq!(path_from_shell_output(&format!("{PATH_START}{PATH_END}")), None);
        // A profile that echoes the marker itself: the last one wins.
        let twice = format!("{PATH_START}junk\n{PATH_START}/bin{PATH_END}");
        assert_eq!(path_from_shell_output(&twice).as_deref(), Some("/bin"));
    }

    #[cfg(unix)]
    #[test]
    fn path_folders_come_before_the_usual_places() {
        let usual = usual_places(Path::new("/Users/alex"));
        let exists = |found: &[&str]| {
            let found: Vec<PathBuf> = found.iter().map(PathBuf::from).collect();
            move |path: &Path| found.iter().any(|f| f == path)
        };
        assert_eq!(
            find_in(Some("/usr/bin:/opt/homebrew/bin"), &usual, exists(&["/opt/homebrew/bin/claude", "/Users/alex/.local/bin/claude"])),
            Some(PathBuf::from("/opt/homebrew/bin/claude"))
        );
        assert_eq!(
            find_in(Some("/usr/bin"), &usual, exists(&["/Users/alex/.local/bin/claude"])),
            Some(PathBuf::from("/Users/alex/.local/bin/claude"))
        );
        // Relative PATH entries are skipped: they depend on where the app was started.
        assert_eq!(find_in(Some("bin:"), &usual, exists(&["bin/claude"])), None);
        assert_eq!(find_in(None, &usual, exists(&[])), None);
    }
}
