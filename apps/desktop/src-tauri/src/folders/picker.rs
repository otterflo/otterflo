//! D18a's "Choose…": the OS's folder picker (`NSOpenPanel` on a Mac, `IFileOpenDialog` on
//! Windows, GTK's chooser on Linux), on the main thread, starting at the folder shown or its
//! nearest existing parent. It can make a new folder. The same window picks one of a repo's private
//! files (src/private_files), with hidden files shown: `.env.local` is one.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Runtime};

/// What the window picks, and its words.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pick {
    WorkspaceFolder,
    PrivateFile,
}

impl Pick {
    pub fn title(self) -> &'static str {
        match self {
            Self::WorkspaceFolder => "Choose a folder for the workspace",
            Self::PrivateFile => "Choose a private file",
        }
    }
}

/// The nearest folder that exists at or above `path`.
pub fn start_at(path: &Path) -> Option<PathBuf> {
    path.ancestors().find(|dir| dir.is_dir()).map(Path::to_path_buf)
}

/// Shows the picker; resolves with the folder picked, or none.
pub async fn choose<R: Runtime>(app: &AppHandle<R>, start: Option<PathBuf>) -> anyhow::Result<Option<PathBuf>> {
    pick(app, start, Pick::WorkspaceFolder).await
}

/// Shows the picker for a file in `start`; resolves with the file picked, or none.
pub async fn choose_file<R: Runtime>(app: &AppHandle<R>, start: PathBuf) -> anyhow::Result<Option<PathBuf>> {
    pick(app, Some(start), Pick::PrivateFile).await
}

async fn pick<R: Runtime>(app: &AppHandle<R>, start: Option<PathBuf>, what: Pick) -> anyhow::Result<Option<PathBuf>> {
    let (send, receive) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = send.send(show(start, what));
    })?;
    Ok(receive.await.unwrap_or(None))
}

#[cfg(target_os = "macos")]
fn show(start: Option<PathBuf>, what: Pick) -> Option<PathBuf> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSModalResponseOK, NSOpenPanel};
    use objc2_foundation::{NSString, NSURL};

    let main = MainThreadMarker::new()?;
    NSApplication::sharedApplication(main).activate();
    let panel = NSOpenPanel::openPanel(main);
    let folder = what == Pick::WorkspaceFolder;
    panel.setCanChooseDirectories(folder);
    panel.setCanChooseFiles(!folder);
    panel.setCanCreateDirectories(folder);
    panel.setShowsHiddenFiles(!folder);
    panel.setAllowsMultipleSelection(false);
    panel.setPrompt(Some(&NSString::from_str("Choose")));
    let message = match what {
        Pick::WorkspaceFolder => "Pick an empty folder for the workspace, or its folder from before.",
        Pick::PrivateFile => "Pick a file in this repo that git skips. It stays on this computer.",
    };
    panel.setMessage(Some(&NSString::from_str(message)));
    if let Some(start) = start.as_deref().and_then(start_at) {
        let url = NSURL::fileURLWithPath(&NSString::from_str(&start.to_string_lossy()));
        panel.setDirectoryURL(Some(&url));
    }
    if panel.runModal() != NSModalResponseOK {
        return None;
    }
    let url = panel.URL()?;
    let path = url.path()?;
    Some(PathBuf::from(path.to_string()))
}

/// File Explorer's folder picker (`IFileOpenDialog`).
#[cfg(windows)]
fn show(start: Option<PathBuf>, what: Pick) -> Option<PathBuf> {
    crate::platform::windows::pick(start.as_deref().and_then(start_at).as_deref(), what)
}

/// GTK's folder chooser, the desktop's own through its portal when there is one.
#[cfg(target_os = "linux")]
fn show(start: Option<PathBuf>, what: Pick) -> Option<PathBuf> {
    crate::platform::linux::pick(start.as_deref().and_then(start_at).as_deref(), what)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn starts_at_the_nearest_folder_that_exists() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(start_at(&dir.path().join("Code/acme")), Some(dir.path().to_path_buf()));
        assert_eq!(start_at(dir.path()), Some(dir.path().to_path_buf()));
    }
}
