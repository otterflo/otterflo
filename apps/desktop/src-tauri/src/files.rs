//! Writing files so a crash never leaves half of one: a temporary file beside it, then a rename.

use std::fs;
use std::io::Write;
use std::path::Path;

/// Writes the app's own state, readable by this user only (0600), making its folder if needed.
pub fn write_private(path: &Path, bytes: &[u8]) -> anyhow::Result<()> {
    write_atomic(path, bytes, Some(0o600))
}

/// Writes `bytes` to `path` through a temporary file in the same folder. With `mode`, the file
/// gets it; otherwise it keeps the old file's permissions, or the default for a new one.
pub fn write_atomic(path: &Path, bytes: &[u8], mode: Option<u32>) -> anyhow::Result<()> {
    let dir = path.parent().ok_or_else(|| anyhow::anyhow!("{} has no folder", path.display()))?;
    fs::create_dir_all(dir)?;
    let mode = mode.or_else(|| fs::metadata(path).ok().and_then(|meta| crate::platform::mode_of(&meta)));
    let name = path.file_name().and_then(|name| name.to_str()).unwrap_or("file");
    let temp = dir.join(format!(".{name}.otterflo-{}.tmp", std::process::id()));
    let result = (|| {
        let mut file = fs::File::create(&temp)?;
        if let Some(mode) = mode {
            crate::platform::set_mode(&temp, mode)?;
        }
        file.write_all(bytes)?;
        file.sync_all()?;
        fs::rename(&temp, path)?;
        anyhow::Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

/// Moves a file or folder to the person's Trash, as Finder's Move to Trash does, so they can put
/// it back. Leaving a team folder out with "Also move its files here to the Trash" uses it.
/// Returns where it went in the Trash.
#[cfg(target_os = "macos")]
pub fn move_to_trash(path: &Path) -> anyhow::Result<Option<std::path::PathBuf>> {
    use objc2_foundation::{NSFileManager, NSString, NSURL};

    let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
    let mut moved = None;
    NSFileManager::defaultManager()
        .trashItemAtURL_resultingItemURL_error(&url, Some(&mut moved))
        .map_err(|error| anyhow::anyhow!("couldn't move {} to the Trash: {}", path.display(), error.localizedDescription()))?;
    Ok(moved.and_then(|url| url.path()).map(|path| std::path::PathBuf::from(path.to_string())))
}

/// Moves a file or folder to the Recycle Bin, as File Explorer's Delete does. Windows doesn't say
/// where it went.
#[cfg(windows)]
pub fn move_to_trash(path: &Path) -> anyhow::Result<Option<std::path::PathBuf>> {
    use windows::Win32::UI::Shell::{FO_DELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, SHFILEOPSTRUCTW, SHFileOperationW};
    // A list of paths, each ended by a NUL, the list by a second one.
    let from: Vec<u16> = crate::platform::windows::plain(path).display().to_string().encode_utf16().chain([0, 0]).collect();
    let mut operation = SHFILEOPSTRUCTW {
        wFunc: FO_DELETE,
        pFrom: windows::core::PCWSTR(from.as_ptr()),
        fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI).0 as u16,
        ..Default::default()
    };
    let status = unsafe { SHFileOperationW(&mut operation) };
    anyhow::ensure!(status == 0 && !operation.fAnyOperationsAborted.as_bool(), "couldn't move {} to the Recycle Bin ({status})", path.display());
    Ok(None)
}

/// Moves a file or folder to the person's Trash (the freedesktop.org trash in
/// `~/.local/share/Trash`, which every file manager shows), with the `.trashinfo` that lets them
/// restore it. Returns where it went.
#[cfg(target_os = "linux")]
pub fn move_to_trash(path: &Path) -> anyhow::Result<Option<std::path::PathBuf>> {
    let home = std::env::home_dir().ok_or_else(|| anyhow::anyhow!("no home folder"))?;
    let data = std::env::var_os("XDG_DATA_HOME").map(std::path::PathBuf::from).filter(|dir| dir.is_absolute()).unwrap_or_else(|| home.join(".local/share"));
    trash_into(&data.join("Trash"), path)
}

/// [`move_to_trash`] into the trash folder `trash` (tests give their own).
#[cfg(target_os = "linux")]
pub fn trash_into(trash: &Path, path: &Path) -> anyhow::Result<Option<std::path::PathBuf>> {
    let absolute = std::path::absolute(path)?;
    let name = absolute.file_name().ok_or_else(|| anyhow::anyhow!("{} has no name", path.display()))?.to_string_lossy().into_owned();
    let (files, info) = (trash.join("files"), trash.join("info"));
    fs::create_dir_all(&files)?;
    fs::create_dir_all(&info)?;
    // The first free name, claimed by making its .trashinfo first (as the spec asks).
    for n in 1..1000 {
        let candidate = if n == 1 { name.clone() } else { format!("{name}.{n}") };
        let info_file = info.join(format!("{candidate}.trashinfo"));
        let Ok(mut claimed) = fs::OpenOptions::new().write(true).create_new(true).open(&info_file) else { continue };
        let encoded: String = absolute
            .to_string_lossy()
            .bytes()
            .map(|byte| if byte.is_ascii_alphanumeric() || b"/-_.~".contains(&byte) { (byte as char).to_string() } else { format!("%{byte:02X}") })
            .collect();
        let when = chrono::Local::now().format("%Y-%m-%dT%H:%M:%S");
        claimed.write_all(format!("[Trash Info]\nPath={encoded}\nDeletionDate={when}\n").as_bytes())?;
        let to = files.join(&candidate);
        if let Err(error) = fs::rename(&absolute, &to) {
            let _ = fs::remove_file(&info_file);
            anyhow::bail!("couldn't move {} to the Trash: {error}", path.display());
        }
        return Ok(Some(to));
    }
    anyhow::bail!("couldn't move {} to the Trash: too many with that name", path.display())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    use std::os::unix::fs::PermissionsExt;

    #[cfg(unix)]
    #[test]
    fn keeps_the_old_permissions_and_leaves_no_temporary_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        fs::write(&path, b"{}").unwrap();
        crate::platform::set_mode(&path, 0o640).unwrap();
        write_atomic(&path, b"{\"a\":1}", None).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"{\"a\":1}");
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o640);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn moves_a_folder_to_the_trash_where_it_can_be_put_back() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join(format!("otterflo-trash-test-{}", std::process::id()));
        fs::create_dir_all(folder.join("notes")).unwrap();
        fs::write(folder.join("notes/plan.md"), b"# Plan").unwrap();
        let moved = move_to_trash(&folder).unwrap().expect("where it went");
        assert!(!folder.exists());
        assert_eq!(fs::read(moved.join("notes/plan.md")).unwrap(), b"# Plan");
        // Out of the person's Trash again: the test leaves nothing behind.
        fs::remove_dir_all(moved).unwrap();
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn moves_a_folder_to_the_trash_with_what_restores_it() {
        let dir = tempfile::tempdir().unwrap();
        let trash = dir.path().join("Trash");
        for _ in 0..2 {
            let folder = dir.path().join("Marketing plans");
            fs::create_dir_all(folder.join("notes")).unwrap();
            fs::write(folder.join("notes/plan.md"), b"# Plan").unwrap();
            trash_into(&trash, &folder).unwrap();
            assert!(!folder.exists());
        }
        assert_eq!(fs::read(trash.join("files/Marketing plans/notes/plan.md")).unwrap(), b"# Plan");
        assert!(trash.join("files/Marketing plans.2").is_dir());
        let info = fs::read_to_string(trash.join("info/Marketing plans.trashinfo")).unwrap();
        assert!(info.starts_with("[Trash Info]\nPath=/"), "{info}");
        assert!(info.contains("Marketing%20plans\nDeletionDate="), "{info}");
    }

    #[cfg(windows)]
    #[test]
    fn moves_a_folder_to_the_recycle_bin() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join(format!("otterflo-trash-test-{}", std::process::id()));
        fs::create_dir_all(folder.join("notes")).unwrap();
        fs::write(folder.join("notes/plan.md"), b"# Plan").unwrap();
        assert_eq!(move_to_trash(&folder).unwrap(), None);
        assert!(!folder.exists());
    }

    #[cfg(unix)]
    #[test]
    fn private_files_are_for_this_user_only() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested/accounts.json");
        write_private(&path, b"[]").unwrap();
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
    }
}
