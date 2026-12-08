//! Claude Code's `otterflo` entry for a folder below a root (contracts/agents-anywhere.md, "Start
//! at the root", "Through the Otterflo app on this Mac"): `claude mcp add --scope local otterflo --
//! <otterflo-mcp> --user … --workspace … --agent claude-code` run in that folder, which Claude Code
//! keeps in `~/.claude.json` for that folder: the same helper the root's `.mcp.json` starts. A
//! drive's clones get it, named `otterflo` as at the root (the generated CLAUDE.md above them names
//! the tools `mcp__otterflo__*`), whenever Claude Code's switch is on for the workspace
//! (contracts/desktop.md, "Repo folders on a drive"), since an agent started in a clone works in
//! `~/Otterflo/.repos/…` and never sees the drive root's `.mcp.json`.

use std::path::{Path, PathBuf};

use super::upgrade;

/// Adds and removes the entry. The app's own runs Claude Code; tests record what was asked.
#[async_trait::async_trait]
pub trait LocalMcp: Send + Sync {
    /// `command`: the helper and its arguments.
    async fn add(&self, folder: &Path, name: &str, command: &[String]) -> anyhow::Result<()>;
    async fn remove(&self, folder: &Path, name: &str) -> anyhow::Result<()>;
}

/// The person's own Claude Code, found as the Claude Code card finds it.
pub struct ClaudeLocalMcp {
    pub home: PathBuf,
}

impl ClaudeLocalMcp {
    async fn claude(&self) -> anyhow::Result<(PathBuf, String)> {
        let installed = crate::claude_code::detect::detect(&self.home).await;
        let path = installed.path.filter(|_| installed.installed).ok_or_else(|| anyhow::anyhow!("Claude Code isn't installed on this computer."))?;
        Ok((PathBuf::from(path), crate::claude_code::detect::shell_path_or_default().await))
    }
}

#[async_trait::async_trait]
impl LocalMcp for ClaudeLocalMcp {
    async fn add(&self, folder: &Path, name: &str, command: &[String]) -> anyhow::Result<()> {
        let (claude, path_var) = self.claude().await?;
        upgrade::add_local_server(&claude, folder, &path_var, name, command).await
    }

    async fn remove(&self, folder: &Path, name: &str) -> anyhow::Result<()> {
        let (claude, path_var) = self.claude().await?;
        upgrade::remove_key_connection(&claude, folder, &path_var, name).await
    }
}

/// Tests: what was asked, in order, as `add <folder> <name> <command…>` and `remove <folder> <name>`.
#[cfg(test)]
#[derive(Default)]
pub struct Recorded {
    pub calls: std::sync::Mutex<Vec<String>>,
}

#[cfg(test)]
#[async_trait::async_trait]
impl LocalMcp for Recorded {
    async fn add(&self, folder: &Path, name: &str, command: &[String]) -> anyhow::Result<()> {
        self.calls.lock().unwrap().push(format!("add {} {name} {}", folder.display(), command.join(" ")));
        Ok(())
    }

    async fn remove(&self, folder: &Path, name: &str) -> anyhow::Result<()> {
        self.calls.lock().unwrap().push(format!("remove {} {name}", folder.display()));
        Ok(())
    }
}
