//! Writing files so a crash never leaves half of one: a temporary file beside it, then a rename.

use std::fs;
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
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
    let mode = mode.or_else(|| fs::metadata(path).ok().map(|meta| meta.permissions().mode() & 0o7777));
    let name = path.file_name().and_then(|name| name.to_str()).unwrap_or("file");
    let temp = dir.join(format!(".{name}.otterflo-{}.tmp", std::process::id()));
    let result = (|| {
        let mut file = fs::File::create(&temp)?;
        if let Some(mode) = mode {
            file.set_permissions(fs::Permissions::from_mode(mode))?;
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

#[cfg(not(target_os = "macos"))]
pub fn move_to_trash(path: &Path) -> anyhow::Result<Option<std::path::PathBuf>> {
    anyhow::bail!("couldn't move {} to the Trash on this system", path.display())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_old_permissions_and_leaves_no_temporary_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        fs::write(&path, b"{}").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();
        write_atomic(&path, b"{\"a\":1}", None).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"{\"a\":1}");
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o640);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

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

    #[test]
    fn private_files_are_for_this_user_only() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested/accounts.json");
        write_private(&path, b"[]").unwrap();
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
    }
}
