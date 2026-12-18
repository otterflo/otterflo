//! A repo folder's files on local disk (`contracts/workspace-view.md`, "Repo folders"), reached
//! without following a link. The folder's root (the runner made it) is opened by its path, every
//! name below it with `O_NOFOLLOW`, and the last step is made relative to the folder found: a link
//! in a worktree, or a folder swapped for one between two operations, never takes the daemon
//! outside it, whatever its own user may open there.

use std::ffi::{CStr, CString};
use std::fs::File;
use std::io;
use std::os::fd::{AsRawFd, FromRawFd, IntoRawFd, OwnedFd, RawFd};
use std::os::unix::ffi::OsStrExt;
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::view::Kind;

/// How a folder on the way is opened: for search only where the platform has it (Linux's
/// `O_PATH`), so a folder without read permission is crossed as a path would cross it.
#[cfg(target_os = "linux")]
const WALK: libc::c_int = libc::O_PATH | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC;
#[cfg(not(target_os = "linux"))]
const WALK: libc::c_int = libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC;

/// Whether `name` names one entry in a folder: not empty, `.` or `..`, without `/` or NUL.
pub(crate) fn is_entry_name(name: &str) -> bool {
    !name.is_empty() && name != "." && name != ".." && !name.contains(['/', '\0'])
}

/// What `stat` says of an entry, its last link not followed.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Meta {
    pub kind: Kind,
    pub size: u64,
    pub perm: u16,
    pub mtime: SystemTime,
    pub nlink: u32,
}

/// An entry in a repo folder: the folder's local root and the names below it.
#[derive(Debug, Clone)]
pub(crate) struct LocalPath {
    root: PathBuf,
    names: Vec<String>,
}

/// The folder an operation's last name is in, or the root itself (`AT_FDCWD` and its path).
struct At {
    dir: Option<OwnedFd>,
    name: CString,
}

impl At {
    fn fd(&self) -> RawFd {
        self.dir
            .as_ref()
            .map_or(libc::AT_FDCWD, |dir| dir.as_raw_fd())
    }

    /// `AT_SYMLINK_NOFOLLOW` below the root; the root's own path is followed, as the runner gave it.
    fn nofollow(&self) -> libc::c_int {
        if self.dir.is_some() {
            libc::AT_SYMLINK_NOFOLLOW
        } else {
            0
        }
    }
}

impl LocalPath {
    pub fn new(root: PathBuf, names: Vec<String>) -> Self {
        Self { root, names }
    }

    /// The entry `name` in this folder.
    pub fn join(&self, name: &str) -> io::Result<Self> {
        if !is_entry_name(name) {
            return Err(invalid());
        }
        let mut names = self.names.clone();
        names.push(name.to_string());
        Ok(Self {
            root: self.root.clone(),
            names,
        })
    }

    /// The folder holding `names[..len]`: the root, then each name, never through a link.
    fn walk(&self, len: usize) -> io::Result<OwnedFd> {
        let root = path_c(&self.root)?;
        // SAFETY: a NUL-terminated path; the descriptor is checked before it is owned.
        let mut dir = owned(unsafe { libc::open(root.as_ptr(), WALK & !libc::O_NOFOLLOW) })?;
        for name in &self.names[..len] {
            let name = name_c(name)?;
            // SAFETY: `dir` is an open folder and `name` one NUL-terminated name.
            dir = owned(unsafe { libc::openat(dir.as_raw_fd(), name.as_ptr(), WALK) })?;
        }
        Ok(dir)
    }

    /// Where the last name is: its folder, opened without following a link, and the name.
    fn at(&self) -> io::Result<At> {
        match self.names.split_last() {
            None => Ok(At {
                dir: None,
                name: path_c(&self.root)?,
            }),
            Some((last, _)) => Ok(At {
                dir: Some(self.walk(self.names.len() - 1)?),
                name: name_c(last)?,
            }),
        }
    }

    /// The entry's folder and name; the root itself has neither.
    fn entry(&self) -> io::Result<At> {
        if self.names.is_empty() {
            return Err(io::Error::from_raw_os_error(libc::EISDIR));
        }
        self.at()
    }

    pub fn metadata(&self) -> io::Result<Meta> {
        let at = self.at()?;
        // SAFETY: an all-zero `stat` is valid, and fstatat fills it.
        let mut st: libc::stat = unsafe { std::mem::zeroed() };
        // SAFETY: a folder descriptor (or AT_FDCWD), a NUL-terminated name and a `stat` to fill.
        check(unsafe {
            libc::fstatat(
                at.fd(),
                at.name.as_ptr(),
                &mut st,
                libc::AT_SYMLINK_NOFOLLOW,
            )
        })?;
        Ok(meta_of(&st))
    }

    /// The file, opened to read, write or both; a link there is refused (`ELOOP`), never followed.
    pub fn open(&self, read: bool, write: bool) -> io::Result<File> {
        let access = match (read, write) {
            (true, false) => libc::O_RDONLY,
            (false, true) => libc::O_WRONLY,
            (true, true) => libc::O_RDWR,
            (false, false) => return Err(invalid()),
        };
        self.open_with(access | libc::O_NOFOLLOW | libc::O_CLOEXEC, 0)
    }

    /// A new file, open to read and write; refused when the name is taken (a link too).
    pub fn create_new(&self, mode: u32) -> io::Result<File> {
        let flags =
            libc::O_RDWR | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC;
        self.open_with(flags, mode & 0o7777)
    }

    fn open_with(&self, flags: libc::c_int, mode: u32) -> io::Result<File> {
        let at = self.entry()?;
        let mode: libc::c_uint = mode;
        // SAFETY: a folder descriptor, a NUL-terminated name, and the mode `O_CREAT` reads.
        let fd = owned(unsafe { libc::openat(at.fd(), at.name.as_ptr(), flags, mode) })?;
        Ok(File::from(fd))
    }

    pub fn mkdir(&self, mode: u32) -> io::Result<()> {
        let at = self.entry()?;
        // SAFETY: a folder descriptor and a NUL-terminated name.
        check(unsafe { libc::mkdirat(at.fd(), at.name.as_ptr(), mode_t(mode)?) })
    }

    pub fn symlink(&self, target: &str) -> io::Result<()> {
        let target = CString::new(target).map_err(|_| invalid())?;
        let at = self.entry()?;
        // SAFETY: two NUL-terminated strings and a folder descriptor.
        check(unsafe { libc::symlinkat(target.as_ptr(), at.fd(), at.name.as_ptr()) })
    }

    /// A link's own target, as written.
    pub fn read_link(&self) -> io::Result<Vec<u8>> {
        let at = self.entry()?;
        let mut buf = vec![0u8; 256];
        loop {
            // SAFETY: a folder descriptor, a NUL-terminated name and a buffer of `buf.len()` bytes.
            let n = unsafe {
                libc::readlinkat(
                    at.fd(),
                    at.name.as_ptr(),
                    buf.as_mut_ptr().cast(),
                    buf.len(),
                )
            };
            if n < 0 {
                return Err(io::Error::last_os_error());
            }
            let n = n as usize;
            if n < buf.len() {
                buf.truncate(n);
                return Ok(buf);
            }
            buf.resize(buf.len() * 2, 0);
        }
    }

    pub fn remove_file(&self) -> io::Result<()> {
        let at = self.entry()?;
        // SAFETY: a folder descriptor and a NUL-terminated name.
        check(unsafe { libc::unlinkat(at.fd(), at.name.as_ptr(), 0) })
    }

    pub fn remove_dir(&self) -> io::Result<()> {
        let at = self.entry()?;
        // SAFETY: a folder descriptor and a NUL-terminated name.
        check(unsafe { libc::unlinkat(at.fd(), at.name.as_ptr(), libc::AT_REMOVEDIR) })
    }

    pub fn rename(&self, to: &LocalPath) -> io::Result<()> {
        let (from, to) = (self.entry()?, to.entry()?);
        // SAFETY: two folder descriptors and two NUL-terminated names.
        check(unsafe { libc::renameat(from.fd(), from.name.as_ptr(), to.fd(), to.name.as_ptr()) })
    }

    /// The names in this folder (without `.` and `..`), those that are UTF-8.
    pub fn read_dir(&self) -> io::Result<Vec<String>> {
        let at = self.at()?;
        let mut flags = libc::O_RDONLY | libc::O_DIRECTORY | libc::O_CLOEXEC;
        if at.dir.is_some() {
            flags |= libc::O_NOFOLLOW;
        }
        // SAFETY: a folder descriptor (or AT_FDCWD) and a NUL-terminated name.
        let fd = owned(unsafe { libc::openat(at.fd(), at.name.as_ptr(), flags) })?;
        // SAFETY: an open folder; fdopendir takes the descriptor over, and closedir closes it.
        let dir = unsafe { libc::fdopendir(fd.as_raw_fd()) };
        if dir.is_null() {
            return Err(io::Error::last_os_error());
        }
        let _ = fd.into_raw_fd();
        let mut names = Vec::new();
        loop {
            // SAFETY: `dir` is open until closedir below.
            let entry = unsafe { libc::readdir(dir) };
            if entry.is_null() {
                break;
            }
            // SAFETY: readdir's entry holds a NUL-terminated name until the next call.
            let name = unsafe { CStr::from_ptr((*entry).d_name.as_ptr()) };
            if let Ok(name) = name.to_str()
                && name != "."
                && name != ".."
            {
                names.push(name.to_string());
            }
        }
        // SAFETY: opened by fdopendir above, closed once.
        unsafe { libc::closedir(dir) };
        Ok(names)
    }

    pub fn set_len(&self, size: u64) -> io::Result<()> {
        self.open(false, true)?.set_len(size)
    }

    /// Changes the entry's own mode: a link's own, or refused where the system can't, never its
    /// target's.
    pub fn set_mode(&self, mode: u32) -> io::Result<()> {
        let at = self.at()?;
        // SAFETY: a folder descriptor (or AT_FDCWD) and a NUL-terminated name.
        check(unsafe { libc::fchmodat(at.fd(), at.name.as_ptr(), mode_t(mode)?, at.nofollow()) })
    }

    /// Changes the entry's own modification time: a link's own, never its target's.
    pub fn set_mtime(&self, mtime: SystemTime) -> io::Result<()> {
        let at = self.at()?;
        let since = mtime.duration_since(UNIX_EPOCH).unwrap_or_default();
        let times = [
            libc::timespec {
                tv_sec: 0,
                tv_nsec: libc::UTIME_OMIT,
            },
            libc::timespec {
                tv_sec: since.as_secs() as libc::time_t,
                tv_nsec: libc::c_long::from(since.subsec_nanos()),
            },
        ];
        // SAFETY: a folder descriptor (or AT_FDCWD), a NUL-terminated name and two timespecs.
        check(unsafe { libc::utimensat(at.fd(), at.name.as_ptr(), times.as_ptr(), at.nofollow()) })
    }
}

// `mode_t` and `nlink_t` are narrower on macOS than on Linux: the conversions are for macOS.
#[allow(clippy::useless_conversion)]
fn meta_of(st: &libc::stat) -> Meta {
    let mode = u32::from(st.st_mode);
    let kind = match mode & u32::from(libc::S_IFMT) {
        format if format == u32::from(libc::S_IFDIR) => Kind::Dir,
        format if format == u32::from(libc::S_IFLNK) => Kind::Symlink,
        _ => Kind::File,
    };
    let mtime = if st.st_mtime >= 0 {
        UNIX_EPOCH
            + Duration::new(
                st.st_mtime as u64,
                st.st_mtime_nsec.clamp(0, 999_999_999) as u32,
            )
    } else {
        UNIX_EPOCH
    };
    Meta {
        kind,
        size: st.st_size.max(0) as u64,
        perm: (mode & 0o7777) as u16,
        mtime,
        nlink: u64::from(st.st_nlink).min(u64::from(u32::MAX)) as u32,
    }
}

fn mode_t(mode: u32) -> io::Result<libc::mode_t> {
    libc::mode_t::try_from(mode & 0o7777).map_err(|_| invalid())
}

fn path_c(path: &std::path::Path) -> io::Result<CString> {
    CString::new(path.as_os_str().as_bytes()).map_err(|_| invalid())
}

fn name_c(name: &str) -> io::Result<CString> {
    if !is_entry_name(name) {
        return Err(invalid());
    }
    CString::new(name).map_err(|_| invalid())
}

fn invalid() -> io::Error {
    io::Error::from_raw_os_error(libc::EINVAL)
}

fn owned(fd: libc::c_int) -> io::Result<OwnedFd> {
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: a descriptor just returned by open or openat, owned by nobody else.
    Ok(unsafe { OwnedFd::from_raw_fd(fd) })
}

fn check(ret: libc::c_int) -> io::Result<()> {
    if ret < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_entry_name_is_one_name() {
        for name in ["a", "README.md", ".git", "..a", "a b", "aux:1"] {
            assert!(is_entry_name(name), "{name}");
        }
        for name in ["", ".", "..", "a/b", "/", "a\0b"] {
            assert!(!is_entry_name(name), "{name:?}");
        }
        let root = LocalPath::new(PathBuf::from("/tmp"), Vec::new());
        assert_eq!(
            root.join("..").unwrap_err().raw_os_error(),
            Some(libc::EINVAL)
        );
        assert_eq!(
            root.join("a/b").unwrap_err().raw_os_error(),
            Some(libc::EINVAL)
        );
    }
}
