//! What `otterflo-hook` (src/main.rs) and the app agree on: where the socket and the list of drive
//! folders are, how to read Claude Code's hook input, and the one line the helper sends. Standard
//! library, serde and serde_json only.

use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The hook's folder, under the person's home: outside any App Group container, which macOS
/// protects from other programs, so the helper (signed with no entitlements) reaches it without
/// a privacy prompt. The app makes it 0700.
pub const HOOK_DIR: &str = "Library/Application Support/Otterflo";
/// The app listens here while it runs (mode 0600).
pub const SOCKET_NAME: &str = "hook.sock";
/// The drives' folders, one absolute path a line: `~/Otterflo/<Workspace>` and the folder it
/// links to. The app rewrites it whenever drives change.
pub const ROOTS_NAME: &str = "drive-roots";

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
        let cwd = input.get("cwd").and_then(Value::as_str).filter(|cwd| cwd.starts_with('/'))?;
        path = Path::new(cwd).join(path);
    }
    Some(Edit {
        path: normalize(&path).display().to_string(),
        tool: tool.to_string(),
        session: input.get("session_id").and_then(Value::as_str).map(str::to_string),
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

/// Whether `path` is inside one of the drive folders (not the folder itself).
pub fn inside_a_drive(path: &Path, roots: &[PathBuf]) -> bool {
    roots.iter().any(|root| path != root.as_path() && path.starts_with(root))
}

/// The roots file's lines, ignoring blanks and anything not absolute.
pub fn parse_roots(text: &str) -> Vec<PathBuf> {
    text.lines().map(str::trim).filter(|line| line.starts_with('/')).map(PathBuf::from).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_each_file_tool() {
        let edit = edit_from_hook_input(&json!({
            "session_id": "s1", "cwd": "/Users/priya/Otterflo/Fernway", "hook_event_name": "PostToolUse",
            "tool_name": "Edit", "tool_input": { "file_path": "/Users/priya/Otterflo/Fernway/Marketing/plan.md", "old_string": "a", "new_string": "b" }
        }))
        .unwrap();
        assert_eq!(edit.path, "/Users/priya/Otterflo/Fernway/Marketing/plan.md");
        assert_eq!(edit.tool, "Edit");
        assert_eq!(edit.session.as_deref(), Some("s1"));

        let notebook = edit_from_hook_input(&json!({
            "cwd": "/Users/priya/Otterflo/Fernway", "tool_name": "NotebookEdit", "tool_input": { "notebook_path": "Data/a.ipynb" }
        }))
        .unwrap();
        assert_eq!(notebook.path, "/Users/priya/Otterflo/Fernway/Data/a.ipynb");

        let relative_up = edit_from_hook_input(&json!({
            "cwd": "/Users/priya/Otterflo/Fernway/Sales", "tool_name": "Write", "tool_input": { "file_path": "../Marketing/./x.md" }
        }))
        .unwrap();
        assert_eq!(relative_up.path, "/Users/priya/Otterflo/Fernway/Marketing/x.md");
    }

    #[test]
    fn ignores_other_tools_and_missing_paths() {
        assert_eq!(edit_from_hook_input(&json!({ "tool_name": "Bash", "tool_input": { "command": "ls" } })), None);
        assert_eq!(edit_from_hook_input(&json!({ "tool_name": "Write", "tool_input": {} })), None);
        assert_eq!(edit_from_hook_input(&json!({ "tool_name": "Write", "tool_input": { "file_path": "x.md" } })), None);
        assert_eq!(edit_from_hook_input(&json!("not an object")), None);
    }

    #[test]
    fn only_paths_inside_a_drive_count() {
        let roots = parse_roots("/Users/priya/Otterflo/Fernway\n\nrelative/ignored\n/Users/priya/Library/CloudStorage/Otterflo-Fernway\n");
        assert_eq!(roots.len(), 2);
        assert!(inside_a_drive(Path::new("/Users/priya/Otterflo/Fernway/Marketing/plan.md"), &roots));
        assert!(inside_a_drive(Path::new("/Users/priya/Library/CloudStorage/Otterflo-Fernway/a.md"), &roots));
        assert!(!inside_a_drive(Path::new("/Users/priya/Otterflo/Fernway"), &roots));
        assert!(!inside_a_drive(Path::new("/Users/priya/Otterflo/FernwayOther/a.md"), &roots));
        assert!(!inside_a_drive(Path::new("/Users/priya/code/app.ts"), &roots));
    }
}
