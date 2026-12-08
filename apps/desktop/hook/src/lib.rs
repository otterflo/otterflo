//! What `otterflo-hook` (src/main.rs) and the app agree on: where the socket and the list of drive
//! folders are, how to read Claude Code's hook input, and the one line the helper sends. Standard
//! library, serde and serde_json only.

use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The hook's folder on a Mac, under the person's home: outside any App Group container, which
/// macOS protects from other programs, so the helper (signed with no entitlements) reaches it
/// without a privacy prompt. The app makes it 0700. [`helper_dir`] gives it on every OS.
pub const HOOK_DIR: &str = "Library/Application Support/Otterflo";
/// The app listens here while it runs (mode 0600). On Windows, a named pipe instead: see [`Endpoint`].
pub const SOCKET_NAME: &str = "hook.sock";
/// The drives' folders, one absolute path a line: `~/Otterflo/<Workspace>` and the folder it
/// links to. The app rewrites it whenever drives change.
pub const ROOTS_NAME: &str = "drive-roots";

/// The folder the app shares with its helpers (`otterflo-hook`, `otterflo-mcp`): their sockets,
/// the roots file and, off the Mac, where the app is (`app-path`).
///
/// - macOS: `~/Library/Application Support/Otterflo`.
/// - Windows: `%LOCALAPPDATA%\Otterflo`, which only this user can open.
/// - Linux: `$XDG_DATA_HOME/otterflo`, else `~/.local/share/otterflo`.
pub fn helper_dir(home: &Path) -> PathBuf {
    helper_dir_with(home, |name| std::env::var_os(name).filter(|value| !value.is_empty()).map(PathBuf::from))
}

/// [`helper_dir`], with the environment given (tests).
pub fn helper_dir_with(home: &Path, var: impl Fn(&str) -> Option<PathBuf>) -> PathBuf {
    if cfg!(target_os = "macos") {
        home.join(HOOK_DIR)
    } else if cfg!(windows) {
        var("LOCALAPPDATA").filter(|dir| dir.is_absolute()).unwrap_or_else(|| home.join("AppData").join("Local")).join("Otterflo")
    } else {
        var("XDG_DATA_HOME").filter(|dir| dir.is_absolute()).unwrap_or_else(|| home.join(".local").join("share")).join("otterflo")
    }
}

/// Where a helper reaches the app: a Unix socket in [`helper_dir`] on macOS and Linux; on Windows,
/// a named pipe whose name the app writes to a file in [`helper_dir`] each time it starts
/// (`hook.pipe` holds `\\.\pipe\otterflo-hook-<random>`). The folder is this user's own, so only
/// this user learns the name, and nobody can take it before the app does.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Endpoint {
    /// The socket (macOS, Linux), or the file naming the pipe (Windows).
    pub path: PathBuf,
}

impl Endpoint {
    /// `hook`: `<dir>/hook.sock`, or `<dir>/hook.pipe` on Windows.
    pub fn in_dir(dir: &Path, name: &str) -> Self {
        let file = if cfg!(windows) { format!("{name}.pipe") } else { format!("{name}.sock") };
        Self { path: dir.join(file) }
    }

    /// The pipe's name, from the file the app wrote (Windows): `\\.\pipe\…` only.
    pub fn pipe_name(&self) -> std::io::Result<String> {
        let name = std::fs::read_to_string(&self.path)?;
        let name = name.trim();
        if !name.starts_with(r"\\.\pipe\otterflo-") || name.len() > 200 {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "not an Otterflo pipe"));
        }
        Ok(name.to_string())
    }
}

/// `otterflo-hook`'s endpoint.
pub const HOOK_ENDPOINT: &str = "hook";

/// The file holding the app's own path, off the Mac, which `otterflo-mcp` starts when the app isn't
/// running (an AppImage's path changes when the person moves it; the app writes it at each start).
pub const APP_PATH_NAME: &str = "app-path";

/// One file Claude Code changed, as the helper tells the app. One JSON object a line.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Edit {
    /// Absolute and normalized, as Claude Code named it.
    pub path: String,
    /// `Edit`, `Write`, `MultiEdit` or `NotebookEdit`.
    pub tool: String,
    /// Claude Code's session id, so edits of one session group together.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session: Option<String>,
    /// Whose edit it is, when the app records a run's (`codex` for a Codex run on this Mac). The
    /// helper never sends one: its edits are Claude Code's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
}

/// The file a `PostToolUse` hook's input names: `tool_input.file_path`, or `notebook_path` for
/// `NotebookEdit`. A relative path is taken from the session's `cwd`.
pub fn edit_from_hook_input(input: &Value) -> Option<Edit> {
    let tool = input.get("tool_name")?.as_str()?;
    if !matches!(tool, "Edit" | "Write" | "MultiEdit" | "NotebookEdit") {
        return None;
    }
    let tool_input = input.get("tool_input")?;
    let named = tool_input
        .get("file_path")
        .or_else(|| tool_input.get("notebook_path"))
        .and_then(Value::as_str)
        .filter(|path| !path.is_empty())?;
    let mut path = PathBuf::from(named);
    if path.is_relative() {
        let cwd = input.get("cwd").and_then(Value::as_str).filter(|cwd| Path::new(cwd).is_absolute())?;
        path = Path::new(cwd).join(path);
    }
    Some(Edit {
        path: normalize(&path).display().to_string(),
        tool: tool.to_string(),
        session: input.get("session_id").and_then(Value::as_str).map(str::to_string),
        agent: None,
    })
}

/// `/a/./b/../c` → `/a/c`, without touching the disk.
pub fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other),
        }
    }
    out
}

/// Whether `path` is inside one of the drive folders (not the folder itself). On Windows, letter
/// case doesn't count, as it doesn't for the disk (`c:\users\…` is `C:\Users\…`).
pub fn inside_a_drive(path: &Path, roots: &[PathBuf]) -> bool {
    if cfg!(windows) {
        let fold = |path: &Path| PathBuf::from(path.to_string_lossy().to_lowercase());
        let path = fold(path);
        return roots.iter().map(|root| fold(root)).any(|root| path != root && path.starts_with(&root));
    }
    roots.iter().any(|root| path != root.as_path() && path.starts_with(root))
}

/// The roots file's lines, ignoring blanks and anything not absolute.
pub fn parse_roots(text: &str) -> Vec<PathBuf> {
    text.lines().map(str::trim).filter(|line| Path::new(line).is_absolute()).map(PathBuf::from).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[cfg(unix)]
    #[test]
    fn reads_each_file_tool() {
        let edit = edit_from_hook_input(&json!({
            "session_id": "s1", "cwd": "/Users/alex/Otterflo/Acme", "hook_event_name": "PostToolUse",
            "tool_name": "Edit", "tool_input": { "file_path": "/Users/alex/Otterflo/Acme/Marketing/plan.md", "old_string": "a", "new_string": "b" }
        }))
        .unwrap();
        assert_eq!(edit.path, "/Users/alex/Otterflo/Acme/Marketing/plan.md");
        assert_eq!(edit.tool, "Edit");
        assert_eq!(edit.session.as_deref(), Some("s1"));

        let notebook = edit_from_hook_input(&json!({
            "cwd": "/Users/alex/Otterflo/Acme", "tool_name": "NotebookEdit", "tool_input": { "notebook_path": "Data/a.ipynb" }
        }))
        .unwrap();
        assert_eq!(notebook.path, "/Users/alex/Otterflo/Acme/Data/a.ipynb");

        let relative_up = edit_from_hook_input(&json!({
            "cwd": "/Users/alex/Otterflo/Acme/Sales", "tool_name": "Write", "tool_input": { "file_path": "../Marketing/./x.md" }
        }))
        .unwrap();
        assert_eq!(relative_up.path, "/Users/alex/Otterflo/Acme/Marketing/x.md");
    }

    #[test]
    fn ignores_other_tools_and_missing_paths() {
        assert_eq!(edit_from_hook_input(&json!({ "tool_name": "Bash", "tool_input": { "command": "ls" } })), None);
        assert_eq!(edit_from_hook_input(&json!({ "tool_name": "Write", "tool_input": {} })), None);
        assert_eq!(edit_from_hook_input(&json!({ "tool_name": "Write", "tool_input": { "file_path": "x.md" } })), None);
        assert_eq!(edit_from_hook_input(&json!("not an object")), None);
    }

    #[cfg(unix)]
    #[test]
    fn only_paths_inside_a_drive_count() {
        let roots = parse_roots("/Users/alex/Otterflo/Acme\n\nrelative/ignored\n/Users/alex/Library/CloudStorage/Otterflo-Acme\n");
        assert_eq!(roots.len(), 2);
        assert!(inside_a_drive(Path::new("/Users/alex/Otterflo/Acme/Marketing/plan.md"), &roots));
        assert!(inside_a_drive(Path::new("/Users/alex/Library/CloudStorage/Otterflo-Acme/a.md"), &roots));
        assert!(!inside_a_drive(Path::new("/Users/alex/Otterflo/Acme"), &roots));
        assert!(!inside_a_drive(Path::new("/Users/alex/Otterflo/AcmeOther/a.md"), &roots));
        assert!(!inside_a_drive(Path::new("/Users/alex/code/app.ts"), &roots));
    }

    #[cfg(windows)]
    #[test]
    fn windows_paths_count_in_any_case() {
        let edit = edit_from_hook_input(&json!({
            "cwd": r"C:\Users\alex\Otterflo\acme", "tool_name": "Write", "tool_input": { "file_path": r"Marketing\.\plan.md" }
        }))
        .unwrap();
        assert_eq!(edit.path, r"C:\Users\alex\Otterflo\acme\Marketing\plan.md");
        let roots = parse_roots("C:\\Users\\alex\\Otterflo\\acme\r\n/not/absolute/here\r\n");
        assert_eq!(roots.len(), 1);
        assert!(inside_a_drive(Path::new(r"c:\users\alex\otterflo\acme\plan.md"), &roots));
        assert!(!inside_a_drive(Path::new(r"C:\Users\alex\Otterflo\acme"), &roots));
    }

    #[test]
    fn the_helpers_folder_on_each_os() {
        let home = if cfg!(windows) { PathBuf::from(r"C:\Users\alex") } else { PathBuf::from("/home/alex") };
        let none = |_: &str| None;
        let dir = helper_dir_with(&home, none);
        if cfg!(target_os = "macos") {
            assert_eq!(dir, home.join("Library/Application Support/Otterflo"));
        } else if cfg!(windows) {
            assert_eq!(dir, PathBuf::from(r"C:\Users\alex\AppData\Local\Otterflo"));
            let set = |name: &str| (name == "LOCALAPPDATA").then(|| PathBuf::from(r"D:\Local"));
            assert_eq!(helper_dir_with(&home, set), PathBuf::from(r"D:\Local\Otterflo"));
        } else {
            assert_eq!(dir, PathBuf::from("/home/alex/.local/share/otterflo"));
            let set = |name: &str| (name == "XDG_DATA_HOME").then(|| PathBuf::from("/data/alex"));
            assert_eq!(helper_dir_with(&home, set), PathBuf::from("/data/alex/otterflo"));
            let relative = |name: &str| (name == "XDG_DATA_HOME").then(|| PathBuf::from("data"));
            assert_eq!(helper_dir_with(&home, relative), dir);
        }
    }

    #[test]
    fn a_pipe_name_is_read_only_when_it_is_ours() {
        let dir = std::env::temp_dir().join(format!("otterflo-hook-endpoint-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let endpoint = Endpoint::in_dir(&dir, HOOK_ENDPOINT);
        assert_eq!(endpoint.path.file_name().unwrap(), if cfg!(windows) { "hook.pipe" } else { "hook.sock" });
        std::fs::write(&endpoint.path, "\\\\.\\pipe\\otterflo-hook-0a1b2c\n").unwrap();
        assert_eq!(endpoint.pipe_name().unwrap(), r"\\.\pipe\otterflo-hook-0a1b2c");
        std::fs::write(&endpoint.path, r"\\.\pipe\someone-else").unwrap();
        assert!(endpoint.pipe_name().is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
