//! Labeling Claude Code's edits (contracts/desktop.md): a `PostToolUse` hook in the person's own
//! `~/.claude/settings.json`, added only with their OK.
//!
//! The file is the person's. It is parsed, the one entry is merged in (or taken out) and
//! everything else is kept as it was, key order included. A file that isn't a JSON object, or
//! whose `hooks` isn't shaped the way Claude Code reads it, is left alone and the person is told.
//! A copy of the file goes beside it before every change.

use std::path::{Path, PathBuf};

use serde_json::{Map, Value, json};

/// Claude Code's file tools, the ones that change files in a drive.
pub const MATCHER: &str = "Edit|Write|MultiEdit|NotebookEdit";
/// How we recognize our own entry: its command runs the helper.
pub const MARKER: &str = "otterflo-hook";
/// Seconds Claude Code waits for the hook; the helper exits in milliseconds.
const TIMEOUT_SECONDS: u64 = 5;

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum MergeError {
    #[error("Your Claude Code settings file isn't valid JSON, so Otterflo left it alone. Fix it, then try again.")]
    NotJson,
    #[error("Your Claude Code settings file isn't a JSON object, so Otterflo left it alone.")]
    NotAnObject,
    #[error("\"{0}\" in your Claude Code settings isn't shaped the way Claude Code reads it, so Otterflo left the file alone.")]
    Unexpected(&'static str),
}

/// The hook command: the helper's path, quoted for the shell, and `|| true` so a missing helper
/// (the app moved or was deleted) never fails a tool call. On Windows, no shell syntax at all
/// ([`windows_command`]).
pub fn command_for(helper: &Path) -> String {
    if cfg!(windows) {
        return windows_command(&helper.display().to_string());
    }
    format!("{} || true", shell_quote(&helper.display().to_string()))
}

/// Windows: the helper's path in double quotes, with forward slashes, and nothing else. Claude
/// Code runs hook commands through Git Bash there, but nothing here may depend on it: this one
/// form runs the same in Git Bash (where an unquoted backslash would be an escape), in cmd, and
/// started directly (the quoted program alone). Without `|| true`, a missing helper is a hook
/// error Claude Code shows and goes on from (only exit code 2 blocks), and the helper itself always
/// exits 0.
pub fn windows_command(helper: &str) -> String {
    format!("\"{}\"", helper.replace('\\', "/"))
}

pub fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

fn is_ours(hook: &Value) -> bool {
    hook.get("command").and_then(Value::as_str).is_some_and(|command| command.contains(MARKER))
}

fn our_hook(command: &str) -> Value {
    json!({ "type": "command", "command": command, "timeout": TIMEOUT_SECONDS })
}

fn post_tool_use(settings: &mut Value, create: bool) -> Result<Option<&mut Vec<Value>>, MergeError> {
    let root = settings.as_object_mut().ok_or(MergeError::NotAnObject)?;
    if !root.contains_key("hooks") {
        if !create {
            return Ok(None);
        }
        root.insert("hooks".into(), Value::Object(Map::new()));
    }
    let hooks = root.get_mut("hooks").and_then(Value::as_object_mut).ok_or(MergeError::Unexpected("hooks"))?;
    if !hooks.contains_key("PostToolUse") {
        if !create {
            return Ok(None);
        }
        hooks.insert("PostToolUse".into(), Value::Array(Vec::new()));
    }
    let groups = hooks.get_mut("PostToolUse").and_then(Value::as_array_mut).ok_or(MergeError::Unexpected("hooks.PostToolUse"))?;
    // Each group is `{ matcher, hooks: [...] }`; anything else means a format we don't know.
    for group in groups.iter() {
        if !group.is_object() || group.get("hooks").is_some_and(|hooks| !hooks.is_array()) {
            return Err(MergeError::Unexpected("hooks.PostToolUse"));
        }
    }
    Ok(Some(groups))
}

/// Whether the settings already run our hook.
pub fn has_hook(settings: &Value) -> bool {
    settings
        .pointer("/hooks/PostToolUse")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|group| group.get("hooks").and_then(Value::as_array))
        .flatten()
        .any(is_ours)
}

/// Adds our hook, or brings an older one up to date (one copy, in the first group that had one).
/// Returns whether anything changed.
pub fn add_hook(settings: &mut Value, command: &str) -> Result<bool, MergeError> {
    let groups = post_tool_use(settings, true)?.expect("created");
    let wanted = our_hook(command);
    let first = groups
        .iter()
        .position(|group| group.get("hooks").and_then(Value::as_array).is_some_and(|hooks| hooks.iter().any(is_ours)));
    let Some(first) = first else {
        groups.push(json!({ "matcher": MATCHER, "hooks": [wanted] }));
        return Ok(true);
    };
    let mut changed = false;
    let mut kept = false;
    let mut index = 0;
    groups.retain_mut(|group| {
        let here = index;
        index += 1;
        let Some(hooks) = group.get_mut("hooks").and_then(Value::as_array_mut) else { return true };
        let before = hooks.len();
        hooks.retain_mut(|hook| {
            if !is_ours(hook) {
                return true;
            }
            if here == first && !kept {
                kept = true;
                if *hook != wanted {
                    *hook = wanted.clone();
                    changed = true;
                }
                return true;
            }
            changed = true;
            false
        });
        // The matcher is ours to set only when the group holds nothing but our hook.
        if here == first && hooks.len() == 1 && group.get("matcher").and_then(Value::as_str) != Some(MATCHER) {
            group["matcher"] = Value::String(MATCHER.into());
            changed = true;
        }
        let emptied = before > 0 && group.get("hooks").and_then(Value::as_array).is_some_and(Vec::is_empty);
        !emptied
    });
    Ok(changed)
}

/// Takes our hook out, and the group and keys it leaves empty. Returns whether anything changed.
pub fn remove_hook(settings: &mut Value) -> Result<bool, MergeError> {
    let Some(groups) = post_tool_use(settings, false)? else { return Ok(false) };
    let mut changed = false;
    groups.retain_mut(|group| {
        let Some(hooks) = group.get_mut("hooks").and_then(Value::as_array_mut) else { return true };
        let before = hooks.len();
        hooks.retain(|hook| !is_ours(hook));
        if hooks.len() == before {
            return true;
        }
        changed = true;
        !hooks.is_empty()
    });
    if changed && groups.is_empty() {
        let hooks = settings["hooks"].as_object_mut().expect("checked");
        hooks.remove("PostToolUse");
        if hooks.is_empty() {
            settings.as_object_mut().expect("checked").remove("hooks");
        }
    }
    Ok(changed)
}

/// `~/.claude/settings.json`, or where `CLAUDE_CONFIG_DIR` puts Claude Code's settings.
pub fn settings_path(home: &Path) -> PathBuf {
    std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .filter(|dir| dir.is_absolute())
        .unwrap_or_else(|| home.join(".claude"))
        .join("settings.json")
}

/// What the file holds now: missing (an empty object) or parsed.
fn read(path: &Path) -> anyhow::Result<(Value, Option<Vec<u8>>)> {
    match std::fs::read(path) {
        Ok(bytes) if bytes.iter().all(u8::is_ascii_whitespace) => Ok((json!({}), Some(bytes))),
        Ok(bytes) => {
            let value: Value = serde_json::from_slice(&bytes).map_err(|_| MergeError::NotJson)?;
            Ok((value, Some(bytes)))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok((json!({}), None)),
        Err(error) => Err(error.into()),
    }
}

/// Whether Claude Code's settings run our hook. A missing or unreadable file doesn't.
pub fn installed(path: &Path) -> bool {
    read(path).map(|(value, _)| has_hook(&value)).unwrap_or(false)
}

/// Adds the hook to the file, after backing it up. Returns the backup's path, if one was made.
pub fn install(path: &Path, helper: &Path) -> anyhow::Result<Option<PathBuf>> {
    change(path, |settings| add_hook(settings, &command_for(helper)))
}

/// Takes the hook out of the file, after backing it up.
pub fn uninstall(path: &Path) -> anyhow::Result<Option<PathBuf>> {
    change(path, remove_hook)
}

fn change(path: &Path, edit: impl FnOnce(&mut Value) -> Result<bool, MergeError>) -> anyhow::Result<Option<PathBuf>> {
    let (mut settings, original) = read(path)?;
    if !edit(&mut settings)? {
        return Ok(None);
    }
    let backup = match &original {
        Some(bytes) => {
            let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            let backup = path.with_file_name(format!("settings.json.otterflo-backup-{stamp}"));
            crate::files::write_atomic(&backup, bytes, Some(0o600))?;
            Some(backup)
        }
        None => None,
    };
    let mut text = serde_json::to_string_pretty(&settings)?;
    text.push('\n');
    crate::files::write_atomic(path, text.as_bytes(), None)?;
    Ok(backup)
}

#[cfg(test)]
mod tests {
    use super::*;

    const CMD: &str = "'/Users/alex/Library/Application Support/com.otterflo.desktop/otterflo-hook' || true";

    #[test]
    fn adds_to_an_empty_file_and_reads_back() {
        let mut settings = json!({});
        assert!(add_hook(&mut settings, CMD).unwrap());
        assert_eq!(
            settings,
            json!({ "hooks": { "PostToolUse": [{ "matcher": MATCHER, "hooks": [{ "type": "command", "command": CMD, "timeout": 5 }] }] } })
        );
        assert!(has_hook(&settings));
        // A second time changes nothing.
        assert!(!add_hook(&mut settings, CMD).unwrap());
    }

    #[test]
    fn keeps_everything_else_in_order() {
        let text = r#"{
  "model": "opus",
  "permissions": { "allow": ["Bash(npm test)"], "deny": [] },
  "hooks": {
    "PreToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": "echo pre" }] }],
    "PostToolUse": [{ "matcher": "Write", "hooks": [{ "type": "command", "command": "prettier --write" }] }]
  },
  "env": { "FOO": "1" }
}"#;
        let mut settings: Value = serde_json::from_str(text).unwrap();
        let original = settings.clone();
        assert!(add_hook(&mut settings, CMD).unwrap());
        let keys: Vec<&String> = settings.as_object().unwrap().keys().collect();
        assert_eq!(keys, ["model", "permissions", "hooks", "env"]);
        let post = settings.pointer("/hooks/PostToolUse").unwrap().as_array().unwrap();
        assert_eq!(post.len(), 2);
        assert_eq!(post[0], original.pointer("/hooks/PostToolUse/0").cloned().unwrap());
        assert_eq!(settings.pointer("/hooks/PreToolUse"), original.pointer("/hooks/PreToolUse"));

        assert!(remove_hook(&mut settings).unwrap());
        assert_eq!(settings, original);
        assert_eq!(
            serde_json::to_string(&settings).unwrap(),
            serde_json::to_string(&original).unwrap(),
            "key order survives the round trip"
        );
    }

    #[test]
    fn updates_an_older_entry_in_place() {
        let mut settings = json!({ "hooks": { "PostToolUse": [
            { "matcher": "Edit|Write", "hooks": [{ "type": "command", "command": "'/Applications/Old.app/otterflo-hook'" }] },
            { "matcher": "Edit|Write", "hooks": [{ "type": "command", "command": "'/x/otterflo-hook'" }] }
        ] } });
        assert!(add_hook(&mut settings, CMD).unwrap());
        let post = settings.pointer("/hooks/PostToolUse").unwrap().as_array().unwrap();
        assert_eq!(post.len(), 1, "one copy of ours, the second group dropped once empty");
        assert_eq!(post[0]["matcher"], MATCHER);
        assert_eq!(post[0]["hooks"][0]["command"], CMD);
    }

    #[test]
    fn leaves_a_shared_group_s_matcher_alone() {
        let mut settings = json!({ "hooks": { "PostToolUse": [
            { "matcher": "Write", "hooks": [{ "type": "command", "command": "prettier" }, { "type": "command", "command": "old otterflo-hook" }] }
        ] } });
        assert!(add_hook(&mut settings, CMD).unwrap());
        assert_eq!(settings.pointer("/hooks/PostToolUse/0/matcher").unwrap(), "Write");
        assert!(remove_hook(&mut settings).unwrap());
        assert_eq!(
            settings,
            json!({ "hooks": { "PostToolUse": [{ "matcher": "Write", "hooks": [{ "type": "command", "command": "prettier" }] }] } })
        );
    }

    #[test]
    fn removing_cleans_up_only_what_it_emptied() {
        let mut settings = json!({ "theme": "dark" });
        assert!(!remove_hook(&mut settings).unwrap());
        assert_eq!(settings, json!({ "theme": "dark" }));

        add_hook(&mut settings, CMD).unwrap();
        assert!(remove_hook(&mut settings).unwrap());
        assert_eq!(settings, json!({ "theme": "dark" }));

        let mut with_other_events = json!({ "hooks": { "Stop": [] } });
        add_hook(&mut with_other_events, CMD).unwrap();
        remove_hook(&mut with_other_events).unwrap();
        assert_eq!(with_other_events, json!({ "hooks": { "Stop": [] } }));

        // An empty PostToolUse the person had stays.
        let mut empty = json!({ "hooks": { "PostToolUse": [] } });
        assert!(!remove_hook(&mut empty).unwrap());
        assert_eq!(empty, json!({ "hooks": { "PostToolUse": [] } }));
    }

    #[test]
    fn refuses_shapes_it_does_not_know() {
        assert_eq!(add_hook(&mut json!([]), CMD), Err(MergeError::NotAnObject));
        assert_eq!(add_hook(&mut json!({ "hooks": [] }), CMD), Err(MergeError::Unexpected("hooks")));
        assert_eq!(
            add_hook(&mut json!({ "hooks": { "PostToolUse": {} } }), CMD),
            Err(MergeError::Unexpected("hooks.PostToolUse"))
        );
        assert_eq!(
            add_hook(&mut json!({ "hooks": { "PostToolUse": [{ "hooks": "x" }] } }), CMD),
            Err(MergeError::Unexpected("hooks.PostToolUse"))
        );
        assert_eq!(remove_hook(&mut json!("x")), Err(MergeError::NotAnObject));
    }

    #[test]
    fn quotes_paths_for_the_shell() {
        if !cfg!(windows) {
            assert_eq!(command_for(Path::new("/A B/otterflo-hook")), "'/A B/otterflo-hook' || true");
        }
        assert_eq!(shell_quote("it's"), "'it'\\''s'");
    }

    #[test]
    fn a_windows_hook_command_needs_no_shell() {
        let command = windows_command(r"C:\Users\Alex Morgan\AppData\Local\Otterflo\otterflo-hook.exe");
        assert_eq!(command, r#""C:/Users/Alex Morgan/AppData/Local/Otterflo/otterflo-hook.exe""#);
        // No shell operators, no single quotes (cmd has none), still recognized as ours.
        assert!(!command.contains(['|', '&', ';', '\'', '\\']));
        assert!(command.contains(MARKER));
    }

    /// What really runs it on Windows: cmd (`cmd /c`, as a hook runner without Git Bash would),
    /// and Git Bash's `bash -c` when it is there, each with the helper's command as Claude Code
    /// stores it. The helper is a stand-in (Windows' own `hostname.exe`, copied) under a path with
    /// a space; it ran when its output came back.
    #[cfg(windows)]
    #[test]
    fn the_windows_hook_command_runs_under_cmd_and_git_bash() {
        use std::os::windows::process::CommandExt;
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("Alex Morgan");
        std::fs::create_dir_all(&folder).unwrap();
        let helper = folder.join("otterflo-hook.exe");
        std::fs::copy(crate::platform::system32("hostname.exe"), &helper).unwrap();
        let expected = String::from_utf8(std::process::Command::new(&helper).output().unwrap().stdout).unwrap();
        assert!(!expected.trim().is_empty());
        let command = windows_command(&crate::platform::canonical(&helper).unwrap().display().to_string());
        // cmd reads its own command line: the command goes as it is, after /c.
        let ran = std::process::Command::new(crate::platform::system32("cmd.exe")).raw_arg("/c").raw_arg(&command).output().unwrap();
        assert!(ran.status.success(), "cmd /c {command}: {}", String::from_utf8_lossy(&ran.stderr));
        assert_eq!(String::from_utf8_lossy(&ran.stdout).trim(), expected.trim(), "cmd /c {command}");
        let bash = ["ProgramFiles", "ProgramW6432"]
            .iter()
            .filter_map(std::env::var_os)
            .map(|dir| PathBuf::from(dir).join("Git").join("bin").join("bash.exe"))
            .find(|bash| bash.is_file());
        if let Some(bash) = bash {
            let ran = std::process::Command::new(&bash).arg("-c").arg(&command).output().unwrap();
            assert!(ran.status.success(), "bash -c {command}: {}", String::from_utf8_lossy(&ran.stderr));
            assert_eq!(String::from_utf8_lossy(&ran.stdout).trim(), expected.trim(), "bash -c {command}");
        } else {
            // GitHub's Windows runners have Git for Windows: there, Git Bash must have been tried.
            assert!(std::env::var_os("GITHUB_ACTIONS").is_none(), "no Git Bash on this runner");
            eprintln!("no Git Bash here: checked cmd only");
        }
    }

    #[test]
    fn installs_with_a_backup_and_never_touches_a_broken_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let helper = Path::new("/Applications/Otterflo.app/Contents/MacOS/otterflo-hook");

        // No file yet: made, nothing to back up.
        assert_eq!(install(&path, helper).unwrap(), None);
        assert!(installed(&path));
        assert!(std::fs::read_to_string(&path).unwrap().ends_with("}\n"));

        // An existing file is backed up byte for byte first.
        std::fs::write(&path, "{\n    \"model\": \"opus\"\n}").unwrap();
        let backup = install(&path, helper).unwrap().expect("a backup");
        assert_eq!(std::fs::read_to_string(&backup).unwrap(), "{\n    \"model\": \"opus\"\n}");
        let now: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(now["model"], "opus");
        assert!(has_hook(&now));
        // Already there: no write, no backup.
        assert_eq!(install(&path, helper).unwrap(), None);

        uninstall(&path).unwrap();
        let after: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(after, json!({ "model": "opus" }));

        std::fs::write(&path, "{ \"model\": ").unwrap();
        let error = install(&path, helper).unwrap_err();
        assert_eq!(error.downcast_ref::<MergeError>(), Some(&MergeError::NotJson));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{ \"model\": ");
        assert!(!installed(&path));
    }
}
