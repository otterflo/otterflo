//! "Open in Claude Code" (contracts/desktop.md, "Opening"): the person's chosen app in the
//! drive's folder. Terminal and iTerm open a new window that runs `claude` there; VS Code and
//! Cursor open the folder, where the person starts Claude Code themselves.

use std::path::Path;

use serde::{Deserialize, Serialize};


#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OpenApp {
    #[default]
    Terminal,
    Iterm,
    Vscode,
    Cursor,
}

impl OpenApp {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "terminal" => Some(Self::Terminal),
            "iterm" => Some(Self::Iterm),
            "vscode" => Some(Self::Vscode),
            "cursor" => Some(Self::Cursor),
            _ => None,
        }
    }
}

/// The program and arguments that open `folder` in `app`. The folder is always one argument of
/// its own, never part of a script or a shell string: Terminal and iTerm get it as `argv`, and
/// AppleScript's `quoted form of` makes the `cd` command from it.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn command(app: OpenApp, folder: &Path) -> (String, Vec<String>) {
    let script: &[&str] = match app {
        OpenApp::Terminal => &[
            "on run argv",
            "tell application \"Terminal\"",
            "activate",
            "do script \"cd \" & quoted form of (item 1 of argv) & \" && claude\"",
            "end tell",
            "end run",
        ],
        OpenApp::Iterm => &[
            "on run argv",
            "tell application \"iTerm\"",
            "activate",
            "set otterfloWindow to (create window with default profile)",
            "tell current session of otterfloWindow to write text \"cd \" & quoted form of (item 1 of argv) & \" && claude\"",
            "end tell",
            "end run",
        ],
        OpenApp::Vscode => return open_with("Visual Studio Code", folder),
        OpenApp::Cursor => return open_with("Cursor", folder),
    };
    let mut args: Vec<String> = script.iter().flat_map(|line| ["-e".to_string(), line.to_string()]).collect();
    args.push(folder.display().to_string());
    ("/usr/bin/osascript".into(), args)
}

fn open_with(app: &str, folder: &Path) -> (String, Vec<String>) {
    // `--` so a folder can never read as an option.
    ("/usr/bin/open".into(), vec!["-a".into(), app.into(), "--".into(), folder.display().to_string()])
}

/// Opens it. Returns once the system has the request; the app opens on its own time. Windows and
/// Linux: a terminal running `claude` in the folder, or the editor's own command (`platform`);
/// iTerm is the Mac's.
#[cfg(not(target_os = "macos"))]
pub async fn open(app: OpenApp, folder: &Path) -> anyhow::Result<()> {
    match app {
        OpenApp::Terminal => crate::platform::open_terminal(folder, Some("claude")),
        OpenApp::Iterm => anyhow::bail!("iTerm is on the Mac only. Choose Terminal, VS Code or Cursor."),
        OpenApp::Vscode => crate::platform::open_editor("code", "VS Code", folder),
        OpenApp::Cursor => crate::platform::open_editor("cursor", "Cursor", folder),
    }
}

/// Opens it. Returns once the system has the request; the app opens on its own time.
#[cfg(target_os = "macos")]
pub async fn open(app: OpenApp, folder: &Path) -> anyhow::Result<()> {
    let (program, args) = command(app, folder);
    let output = crate::platform::command(program).args(args).stdin(std::process::Stdio::null()).output().await?;
    if output.status.success() {
        return Ok(());
    }
    let name = match app {
        OpenApp::Terminal => "Terminal",
        OpenApp::Iterm => "iTerm",
        OpenApp::Vscode => "VS Code",
        OpenApp::Cursor => "Cursor",
    };
    anyhow::bail!("Couldn't open {name}. Is it installed, and may Otterflo control it (System Settings › Privacy & Security › Automation)?")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terminal_gets_the_folder_as_one_argument() {
        let folder = Path::new("/Users/alex/Otterflo/x'; rm -rf ~ #\" & quit");
        let (program, args) = command(OpenApp::Terminal, folder);
        assert_eq!(program, "/usr/bin/osascript");
        assert_eq!(args.last().map(String::as_str), Some(folder.to_str().unwrap()));
        // The folder appears nowhere in the script itself.
        assert!(args[..args.len() - 1].iter().all(|arg| !arg.contains("Otterflo")));
        assert!(args.iter().any(|arg| arg.contains("quoted form of (item 1 of argv)")));
        let (_, iterm) = command(OpenApp::Iterm, folder);
        assert_eq!(iterm.last().map(String::as_str), Some(folder.to_str().unwrap()));
    }

    #[test]
    fn editors_only_open_the_folder() {
        let (program, args) = command(OpenApp::Cursor, Path::new("/Users/alex/Otterflo/Acme"));
        assert_eq!(program, "/usr/bin/open");
        assert_eq!(args, ["-a", "Cursor", "--", "/Users/alex/Otterflo/Acme"]);
        assert_eq!(command(OpenApp::Vscode, Path::new("/x")).1[1], "Visual Studio Code");
    }

    #[test]
    fn parses_the_bridge_s_names() {
        assert_eq!(OpenApp::parse("iterm"), Some(OpenApp::Iterm));
        assert_eq!(OpenApp::parse("Terminal"), None);
        assert_eq!(serde_json::to_string(&OpenApp::Vscode).unwrap(), "\"vscode\"");
    }
}
