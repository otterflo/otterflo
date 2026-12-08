//! Where the helpers are (`otterflo-hook`, Claude Code's hook; `otterflo-mcp`, every agent's MCP
//! server), and where the app is for them, on every OS.
//!
//! - **macOS:** `Otterflo.app/Contents/Helpers/`, signed without the app's entitlements.
//! - **Windows:** beside `Otterflo.exe` in the folder the installer made (`%LOCALAPPDATA%\Otterflo`).
//! - **Linux (.deb, .rpm):** beside the app in `/usr/bin`.
//! - **Linux (AppImage):** inside the AppImage, which is mounted somewhere new at each start and gone
//!   once it quits, while Claude Code's settings and the agents' pointer files name the helper by
//!   path. So the app copies them to `~/.local/share/otterflo/bin` at each start (when they
//!   changed), and names those.
//! - **A build folder** (`cargo build --workspace`): beside the app's binary.
//!
//! Off the Mac the app also writes its own path to `app-path` in the helpers' folder, which
//! `otterflo-mcp` starts when the app isn't running.

use std::path::{Path, PathBuf};

pub const HOOK: &str = "otterflo-hook";
pub const MCP: &str = "otterflo-mcp";

/// The file a helper is: `otterflo-mcp`, or `otterflo-mcp.exe` on Windows.
pub fn file_name(helper: &str) -> String {
    if cfg!(windows) { format!("{helper}.exe") } else { helper.to_string() }
}

/// Where `helper` is for the app running from `exe` (before any AppImage copy).
pub fn beside(exe: &Path, helper: &str) -> PathBuf {
    let folder = exe.parent().map(Path::to_path_buf).unwrap_or_default();
    if folder.ends_with("Contents/MacOS") {
        crate::hook_protocol::normalize(&folder.join("../Helpers").join(helper))
    } else {
        folder.join(file_name(helper))
    }
}

/// Where `helper` is for the app running now.
pub fn path(helper: &str) -> PathBuf {
    let exe = std::env::current_exe().unwrap_or_default();
    match appimage_bin() {
        Some(bin) => bin.join(file_name(helper)),
        None => beside(&exe, helper),
    }
}

/// `~/.local/share/otterflo/bin` while running as an AppImage.
fn appimage_bin() -> Option<PathBuf> {
    if !cfg!(target_os = "linux") {
        return None;
    }
    std::env::var_os("APPIMAGE")?;
    Some(crate::hook_protocol::helper_dir(&std::env::home_dir()?).join("bin"))
}

/// At each start (Windows and Linux): the AppImage's helpers copied out of its mount, and the app's
/// path written for `otterflo-mcp`.
pub fn settle() {
    let Some(home) = std::env::home_dir() else { return };
    let dir = crate::hook_protocol::helper_dir(&home);
    if let Some(bin) = appimage_bin() {
        let exe = std::env::current_exe().unwrap_or_default();
        for helper in [HOOK, MCP] {
            if let Err(error) = copy_if_changed(&beside(&exe, helper), &bin.join(file_name(helper))) {
                tracing::warn!("{helper}: couldn't copy it out of the AppImage: {error}");
            }
        }
    }
    if let Some(app) = crate::platform::login::app_path()
        && let Err(error) = crate::files::write_private(&dir.join(crate::hook_protocol::APP_PATH_NAME), app.display().to_string().as_bytes())
    {
        tracing::warn!("app-path: {error}");
    }
}

/// Copies `from` to `to` (executable) unless `to` already has the same bytes; through a temporary
/// file, so an agent starting the helper meanwhile never runs half of one.
pub fn copy_if_changed(from: &Path, to: &Path) -> anyhow::Result<bool> {
    let bytes = std::fs::read(from)?;
    if std::fs::read(to).is_ok_and(|old| old == bytes) {
        return Ok(false);
    }
    crate::files::write_atomic(to, &bytes, Some(0o755))?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn helpers_are_beside_the_app_or_in_its_bundle() {
        assert_eq!(beside(Path::new("/Applications/Otterflo.app/Contents/MacOS/otterflo-desktop"), MCP), PathBuf::from("/Applications/Otterflo.app/Contents/Helpers/otterflo-mcp"));
        assert_eq!(beside(Path::new("/usr/bin/otterflo-desktop"), HOOK), PathBuf::from("/usr/bin").join(file_name(HOOK)));
        assert_eq!(file_name(MCP), if cfg!(windows) { "otterflo-mcp.exe" } else { "otterflo-mcp" });
    }

    #[test]
    fn copies_only_what_changed() {
        let dir = tempfile::tempdir().unwrap();
        let (from, to) = (dir.path().join("in/otterflo-mcp"), dir.path().join("bin/otterflo-mcp"));
        std::fs::create_dir_all(from.parent().unwrap()).unwrap();
        std::fs::write(&from, b"v1").unwrap();
        assert!(copy_if_changed(&from, &to).unwrap());
        assert!(!copy_if_changed(&from, &to).unwrap());
        std::fs::write(&from, b"v2").unwrap();
        assert!(copy_if_changed(&from, &to).unwrap());
        assert_eq!(std::fs::read(&to).unwrap(), b"v2");
        #[cfg(unix)]
        assert!(crate::platform::is_executable(&to));
    }
}
