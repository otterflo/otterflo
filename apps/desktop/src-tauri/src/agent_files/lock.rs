//! Locking a generated file (contracts/agents-anywhere.md, "Locking and restoring"): `0444` and the
//! user-immutable flag (`chflags uchg`), so editors, agents and the Finder can't change, rename or
//! delete it. The app clears its own flag to rewrite or remove one. Off macOS there is no flag:
//! only the mode.

use std::os::unix::fs::PermissionsExt;
use std::path::Path;

/// `UF_IMMUTABLE` in `<sys/stat.h>`.
#[cfg(target_os = "macos")]
const UF_IMMUTABLE: u32 = 0x0000_0002;

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn chflags(path: *const std::ffi::c_char, flags: std::ffi::c_uint) -> std::ffi::c_int;
}

/// The file's flags, without following a link.
#[cfg(target_os = "macos")]
fn flags_of(path: &Path) -> std::io::Result<u32> {
    use std::os::macos::fs::MetadataExt;
    Ok(path.symlink_metadata()?.st_flags())
}

#[cfg(target_os = "macos")]
fn set_flags(path: &Path, flags: u32) -> std::io::Result<()> {
    use std::os::unix::ffi::OsStrExt;
    let name = std::ffi::CString::new(path.as_os_str().as_bytes()).map_err(|_| std::io::Error::other("a path with a NUL"))?;
    // SAFETY: `name` is a valid NUL-terminated path for the length of the call.
    if unsafe { chflags(name.as_ptr(), flags) } == 0 { Ok(()) } else { Err(std::io::Error::last_os_error()) }
}

/// Whether the file has the user-immutable flag. Always false off macOS.
pub fn is_immutable(path: &Path) -> bool {
    #[cfg(target_os = "macos")]
    {
        flags_of(path).is_ok_and(|flags| flags & UF_IMMUTABLE != 0)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
        false
    }
}

/// `chflags nouchg`: the app's own flag off, so it can change or remove the file. Missing is fine.
pub fn unlock(path: &Path) -> std::io::Result<()> {
    if path.symlink_metadata().is_err() {
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        let flags = flags_of(path)?;
        if flags & UF_IMMUTABLE != 0 {
            set_flags(path, flags & !UF_IMMUTABLE)?;
        }
    }
    // A file the app wrote is 0444: the owner may write it again.
    let mode = path.symlink_metadata()?.permissions().mode();
    if path.is_file() && mode & 0o200 == 0 {
        std::fs::set_permissions(path, std::fs::Permissions::from_mode((mode & 0o7777) | 0o200))?;
    }
    Ok(())
}

/// `0444`, then `chflags uchg`.
pub fn lock(path: &Path) -> std::io::Result<()> {
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o444))?;
    #[cfg(target_os = "macos")]
    {
        let flags = flags_of(path)?;
        if flags & UF_IMMUTABLE == 0 {
            set_flags(path, flags | UF_IMMUTABLE)?;
        }
    }
    Ok(())
}

/// Whether a file is locked as the app leaves it: `0444`, and on macOS the flag.
pub fn is_locked(path: &Path) -> bool {
    let Ok(meta) = path.symlink_metadata() else { return false };
    let read_only = meta.permissions().mode() & 0o222 == 0;
    if cfg!(target_os = "macos") { read_only && is_immutable(path) } else { read_only }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn locks_and_unlocks_a_file() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("AGENTS.md");
        std::fs::write(&file, "x").unwrap();
        lock(&file).unwrap();
        assert!(is_locked(&file));
        assert_eq!(file.metadata().unwrap().permissions().mode() & 0o777, 0o444);
        // Nothing, not even its owner, writes or deletes it while the flag is on.
        if cfg!(target_os = "macos") {
            assert!(std::fs::write(&file, "y").is_err());
            assert!(std::fs::remove_file(&file).is_err());
            assert!(std::fs::rename(&file, dir.path().join("moved.md")).is_err());
        }
        unlock(&file).unwrap();
        assert!(!is_locked(&file));
        std::fs::write(&file, "y").unwrap();
        std::fs::remove_file(&file).unwrap();
        // Unlocking what isn't there is fine.
        unlock(&file).unwrap();
    }
}
