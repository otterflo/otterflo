//! How a view is set up (`contracts/workspace-view.md`).

use std::path::PathBuf;
use std::time::Duration;

use bytes::Bytes;

/// A save-back's limits: a run's (`otterflo_save_rules::SAVE_LIMITS`).
pub use otterflo_save_rules::SaveLimits;
/// Whether `path` is at or under one of a write scope's paths, names compared exactly; an empty
/// scope holds every path (`otterflo_save_rules::in_write_scope`).
pub use otterflo_save_rules::in_write_scope as in_scope;

/// The root's virtual files: the workspace map (`contracts/workspace-view.md`, "Virtual files").
pub const VIRTUAL_NAMES: [&str; 2] = ["AGENTS.md", "CLAUDE.md"];

/// A file is at most 16 GiB (`contracts/storage-api.yaml`).
pub const MAX_FILE_BYTES: u64 = 16 * 1024 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct ViewConfig {
    /// Where the draft's files go: a folder on the sandbox's own disk, outside the mount.
    pub draft_dir: PathBuf,
    /// The owner every entry shows (the agent's user).
    pub uid: u32,
    pub gid: u32,
    /// A folder is listed again once its listing is this old.
    pub folder_ttl: Duration,
    /// The person's roots are checked again (a token minted for it) once the last check is
    /// this old: a revoked root's opens are refused within it.
    pub access_ttl: Duration,
    /// Names that never show from storage and are never saved (Claude Code's sandbox:
    /// `.claude`, `.mcp.json`).
    pub hidden: Vec<String>,
    /// Names never saved back, though storage's show (`otterflo_save_rules::NEVER_SAVED`).
    pub never_saved: Vec<String>,
    /// Repo folders: holes where a git worktree is (`contracts/workspace-view.md`, "Repo
    /// folders").
    pub holes: Vec<Hole>,
    /// Files at the root that come from elsewhere, read-only.
    pub virtual_files: Vec<VirtualFile>,
    /// Where changes may go, as view paths (`contracts/workspace-view.md`, "Write scope"): at
    /// or under one of them. Empty: wherever the token has `write`.
    pub write_under: Vec<String>,
    pub limits: Limits,
}

impl ViewConfig {
    /// A view with the contract's defaults, its draft in `draft_dir`, owned by this process's
    /// user.
    pub fn new(draft_dir: impl Into<PathBuf>) -> Self {
        // SAFETY: getuid and getgid can't fail.
        let (uid, gid) = unsafe { (libc::getuid(), libc::getgid()) };
        Self {
            draft_dir: draft_dir.into(),
            uid,
            gid,
            folder_ttl: Duration::from_secs(30),
            access_ttl: Duration::from_secs(30),
            hidden: Vec::new(),
            never_saved: otterflo_save_rules::NEVER_SAVED
                .iter()
                .map(|s| s.to_string())
                .collect(),
            holes: Vec::new(),
            virtual_files: Vec::new(),
            write_under: Vec::new(),
            limits: Limits::default(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    /// Most bytes the draft holds; past it writes fail with `ENOSPC`.
    pub max_draft_bytes: u64,
    /// Recently read chunks kept in memory, in front of the chunk cache on disk.
    pub memory_cache_bytes: u64,
    /// Manifests kept in memory.
    pub manifests_kept: usize,
    pub save: SaveLimits,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_draft_bytes: 1024 * 1024 * 1024,
            memory_cache_bytes: 64 * 1024 * 1024,
            manifests_kept: 4096,
            save: SaveLimits::default(),
        }
    }
}

/// A repo folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hole {
    /// Its path in the view, such as `/Engineering/api`.
    pub path: String,
    /// The local folder shown there, passed through (a git worktree). `None`: an empty,
    /// read-only folder, to mount a worktree over.
    pub local: Option<PathBuf>,
}

/// A read-only file at the root of the view.
#[derive(Debug, Clone)]
pub struct VirtualFile {
    pub name: String,
    pub source: VirtualSource,
}

#[derive(Debug, Clone)]
pub enum VirtualSource {
    Bytes(Bytes),
    /// Read again whenever it changes. Without the file, the virtual file isn't there.
    File(PathBuf),
}

/// `/` and names joined by `/`, without `.` or `..` or empty names.
pub fn normalize_path(input: &str) -> Result<String, String> {
    if input.contains('\0') {
        return Err("paths can't contain NUL".into());
    }
    let segments: Vec<&str> = input.split('/').filter(|s| !s.is_empty()).collect();
    if segments.iter().any(|s| *s == "." || *s == "..") {
        return Err(format!("{input:?} has . or .. in it"));
    }
    Ok(format!("/{}", segments.join("/")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_normalize() {
        assert_eq!(
            normalize_path("Engineering//api/").unwrap(),
            "/Engineering/api"
        );
        assert_eq!(normalize_path("/").unwrap(), "/");
        assert!(normalize_path("/a/../b").is_err());
        let config = ViewConfig::new("/tmp/draft");
        assert_eq!(config.limits.save, otterflo_save_rules::SAVE_LIMITS);
        assert!(config.never_saved.iter().any(|n| n == "node_modules"));
        assert!(config.write_under.is_empty());
    }
}
