//! Locking a file Otterflo owns on this computer (`contracts/agents-anywhere.md`, "Locking and
//! restoring"; `contracts/desktop.md`, "Marks and locks on the drive"): `0444` and the
//! user-immutable flag (`chflags uchg`), so editors, agents and the Finder can't change, rename or
//! delete it. Whoever locked it clears its own flag to rewrite or remove it: the desktop app for
//! the generated files, the mirror for a design's `design.json` and `index.html` in a workspace
//! folder. Off macOS there is no flag: only the mode.
//!
//! The desktop app also hides the generated `AGENTS.md` and `CLAUDE.md` at a workspace folder's
//! top (`set_hidden`, `chflags hidden`), so they stay out of Finder; agents open them by name.
//! Off macOS nothing is hidden: Windows has no seam for its hidden attribute here yet, and on
//! Linux the names can't take a leading dot.

use std::path::Path;

/// `UF_IMMUTABLE` in `<sys/stat.h>`.
#[cfg(target_os = "macos")]
const UF_IMMUTABLE: u32 = 0x0000_0002;
/// `UF_HIDDEN` in `<sys/stat.h>`.
#[cfg(target_os = "macos")]
const UF_HIDDEN: u32 = 0x0000_8000;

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
    let name = std::ffi::CString::new(path.as_os_str().as_bytes())
        .map_err(|_| std::io::Error::other("a path with a NUL"))?;
    // SAFETY: `name` is a valid NUL-terminated path for the length of the call.
    if unsafe { chflags(name.as_ptr(), flags) } == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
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

/// `chflags nouchg`, and the owner's write bit back on a file: the flag's owner can change or
/// remove it. Missing is fine.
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
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        // A locked file is 0444: the owner may write it again.
        let mode = path.symlink_metadata()?.permissions().mode();
        if path.is_file() && mode & 0o200 == 0 {
            std::fs::set_permissions(
                path,
                std::fs::Permissions::from_mode((mode & 0o7777) | 0o200),
            )?;
        }
    }
    // Windows: the read-only attribute off again.
    #[cfg(not(unix))]
    {
        let mut permissions = path.symlink_metadata()?.permissions();
        if path.is_file() && permissions.readonly() {
            #[allow(clippy::permissions_set_readonly_false)]
            permissions.set_readonly(false);
            std::fs::set_permissions(path, permissions)?;
        }
    }
    Ok(())
}

/// `0444`, then `chflags uchg`.
pub fn lock(path: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o444))?;
    }
    #[cfg(not(unix))]
    {
        let mut permissions = path.metadata()?.permissions();
        permissions.set_readonly(true);
        std::fs::set_permissions(path, permissions)?;
    }
    #[cfg(target_os = "macos")]
    {
        let flags = flags_of(path)?;
        if flags & UF_IMMUTABLE == 0 {
            set_flags(path, flags | UF_IMMUTABLE)?;
        }
    }
    Ok(())
}

/// Whether the file has the hidden flag (`chflags hidden`). Always false off macOS.
pub fn is_hidden(path: &Path) -> bool {
    #[cfg(target_os = "macos")]
    {
        flags_of(path).is_ok_and(|flags| flags & UF_HIDDEN != 0)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
        false
    }
}

/// `chflags hidden` (or `nohidden`), whether or not the file is locked: the owner may change a
/// user flag of an immutable file. Off macOS nothing happens.
pub fn set_hidden(path: &Path, hidden: bool) -> std::io::Result<()> {
    #[cfg(target_os = "macos")]
    {
        let flags = flags_of(path)?;
        let next = if hidden {
            flags | UF_HIDDEN
        } else {
            flags & !UF_HIDDEN
        };
        if next != flags {
            set_flags(path, next)?;
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (path, hidden);
    }
    Ok(())
}

/// Whether a file is locked as [`lock`] leaves it: `0444`, and on macOS the flag.
pub fn is_locked(path: &Path) -> bool {
    let Ok(meta) = path.symlink_metadata() else {
        return false;
    };
    #[cfg(unix)]
    let read_only = {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o222 == 0
    };
    #[cfg(not(unix))]
    let read_only = meta.permissions().readonly();
    if cfg!(target_os = "macos") {
        read_only && is_immutable(path)
    } else {
        read_only
    }
}

#[cfg(all(test, unix))]
mod tests {
    use std::os::unix::fs::PermissionsExt;

    use super::*;

    #[test]
    fn locks_and_unlocks_a_file() {
        let dir = crate::test_dir().join(format!("lock-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("AGENTS.md");
        std::fs::write(&file, "x").unwrap();
        lock(&file).unwrap();
        assert!(is_locked(&file));
        assert_eq!(file.metadata().unwrap().permissions().mode() & 0o777, 0o444);
        // Nothing, not even its owner, writes or deletes it while the flag is on.
        if cfg!(target_os = "macos") {
            assert!(std::fs::write(&file, "y").is_err());
            assert!(std::fs::remove_file(&file).is_err());
            assert!(std::fs::rename(&file, dir.join("moved.md")).is_err());
        }
        unlock(&file).unwrap();
        assert!(!is_locked(&file));
        std::fs::write(&file, "y").unwrap();
        std::fs::remove_file(&file).unwrap();
        // Unlocking what isn't there is fine.
        unlock(&file).unwrap();
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn hides_a_locked_file_and_shows_it_again() {
        let dir = crate::test_dir().join(format!("hide-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("CLAUDE.md");
        std::fs::write(&file, "x").unwrap();
        lock(&file).unwrap();
        set_hidden(&file, true).unwrap();
        // Hidden on a Mac only; the lock stays as it was.
        assert_eq!(is_hidden(&file), cfg!(target_os = "macos"));
        assert!(is_locked(&file));
        set_hidden(&file, true).unwrap();
        set_hidden(&file, false).unwrap();
        assert!(!is_hidden(&file));
        assert!(is_locked(&file));
        unlock(&file).unwrap();
        std::fs::remove_file(&file).unwrap();
        let _ = std::fs::remove_dir_all(dir);
    }
}

#[cfg(all(test, not(unix)))]
mod windows_tests {
    use super::*;

    #[test]
    fn locks_and_unlocks_a_file_with_the_read_only_attribute() {
        let dir = crate::test_dir().join(format!("lock-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("AGENTS.md");
        std::fs::write(&file, "x").unwrap();
        lock(&file).unwrap();
        assert!(is_locked(&file));
        assert!(std::fs::write(&file, "y").is_err());
        unlock(&file).unwrap();
        assert!(!is_locked(&file));
        std::fs::write(&file, "y").unwrap();
        std::fs::remove_file(&file).unwrap();
        unlock(&file).unwrap();
        let _ = std::fs::remove_dir_all(dir);
    }
}
