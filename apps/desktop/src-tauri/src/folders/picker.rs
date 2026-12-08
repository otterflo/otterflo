//! D18a's "Choose…": the OS's folder picker (`NSOpenPanel` on a Mac, `IFileOpenDialog` on
//! Windows, GTK's chooser on Linux), on the main thread, starting at the folder shown or its
//! nearest existing parent. It can make a new folder.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Runtime};

/// The nearest folder that exists at or above `path`.
pub fn start_at(path: &Path) -> Option<PathBuf> {
    path.ancestors().find(|dir| dir.is_dir()).map(Path::to_path_buf)
}

/// Shows the picker; resolves with the folder picked, or none.
pub async fn choose<R: Runtime>(app: &AppHandle<R>, start: Option<PathBuf>) -> anyhow::Result<Option<PathBuf>> {
    let (send, receive) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = send.send(show(start));
    })?;
    Ok(receive.await.unwrap_or(None))
}

#[cfg(target_os = "macos")]
fn show(start: Option<PathBuf>) -> Option<PathBuf> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSModalResponseOK, NSOpenPanel};
    use objc2_foundation::{NSString, NSURL};

    let main = MainThreadMarker::new()?;
    NSApplication::sharedApplication(main).activate();
    let panel = NSOpenPanel::openPanel(main);
    panel.setCanChooseDirectories(true);
    panel.setCanChooseFiles(false);
    panel.setCanCreateDirectories(true);
    panel.setAllowsMultipleSelection(false);
    panel.setPrompt(Some(&NSString::from_str("Choose")));
    panel.setMessage(Some(&NSString::from_str("Pick an empty folder for the workspace, or its folder from before.")));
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
fn show(start: Option<PathBuf>) -> Option<PathBuf> {
    crate::platform::windows::pick_folder(start.as_deref().and_then(start_at).as_deref())
}

/// GTK's folder chooser, the desktop's own through its portal when there is one.
#[cfg(target_os = "linux")]
fn show(start: Option<PathBuf>) -> Option<PathBuf> {
    crate::platform::linux::pick_folder(start.as_deref().and_then(start_at).as_deref())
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
