//! fuser's hello example, cut down for the E2B spike: a read-only file system whose one file,
//! `hello.txt`, says "Hello World!". It runs in the foreground until the file system is unmounted.
//!
//! Usage: `e2b-fuse-hello <mount point> [--allow-other]`. `--allow-other` lets every user of the
//! machine read it (FUSE's `allow_other`), not only the user that mounted it.

use fuser::{
    Config, Errno, FileAttr, FileHandle, FileType, Filesystem, INodeNo, LockOwner, MountOption,
    OpenFlags, ReplyAttr, ReplyData, ReplyDirectory, ReplyEntry, Request, SessionACL,
};
use std::ffi::OsStr;
use std::os::unix::fs::MetadataExt;
use std::time::{Duration, UNIX_EPOCH};

const TTL: Duration = Duration::from_secs(1);
const HELLO: &[u8] = b"Hello World!\n";

struct Hello {
    uid: u32,
    gid: u32,
}

impl Hello {
    fn attr(&self, ino: u64) -> FileAttr {
        let folder = ino == 1;
        FileAttr {
            ino: INodeNo(ino),
            size: if folder { 0 } else { HELLO.len() as u64 },
            blocks: if folder { 0 } else { 1 },
            atime: UNIX_EPOCH,
            mtime: UNIX_EPOCH,
            ctime: UNIX_EPOCH,
            crtime: UNIX_EPOCH,
            kind: if folder {
                FileType::Directory
            } else {
                FileType::RegularFile
            },
            perm: if folder { 0o555 } else { 0o444 },
            nlink: if folder { 2 } else { 1 },
            uid: self.uid,
            gid: self.gid,
            rdev: 0,
            flags: 0,
            blksize: 512,
        }
    }
}

impl Filesystem for Hello {
    fn lookup(&self, _req: &Request, parent: INodeNo, name: &OsStr, reply: ReplyEntry) {
        if u64::from(parent) == 1 && name.to_str() == Some("hello.txt") {
            reply.entry(&TTL, &self.attr(2), fuser::Generation(0));
        } else {
            reply.error(Errno::ENOENT);
        }
    }

    fn getattr(&self, _req: &Request, ino: INodeNo, _fh: Option<FileHandle>, reply: ReplyAttr) {
        match u64::from(ino) {
            1 | 2 => reply.attr(&TTL, &self.attr(u64::from(ino))),
            _ => reply.error(Errno::ENOENT),
        }
    }

    fn read(
        &self,
        _req: &Request,
        ino: INodeNo,
        _fh: FileHandle,
        offset: u64,
        _size: u32,
        _flags: OpenFlags,
        _lock_owner: Option<LockOwner>,
        reply: ReplyData,
    ) {
        if u64::from(ino) == 2 {
            reply.data(&HELLO[(offset as usize).min(HELLO.len())..]);
        } else {
            reply.error(Errno::ENOENT);
        }
    }

    fn readdir(
        &self,
        _req: &Request,
        ino: INodeNo,
        _fh: FileHandle,
        offset: u64,
        mut reply: ReplyDirectory,
    ) {
        if u64::from(ino) != 1 {
            reply.error(Errno::ENOENT);
            return;
        }
        let entries = [
            (1, FileType::Directory, "."),
            (1, FileType::Directory, ".."),
            (2, FileType::RegularFile, "hello.txt"),
        ];
        for (i, (ino, kind, name)) in entries.into_iter().enumerate().skip(offset as usize) {
            if reply.add(INodeNo(ino), (i + 1) as u64, kind, name) {
                break;
            }
        }
        reply.ok();
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(mount_point) = args.iter().find(|a| !a.starts_with("--")) else {
        eprintln!("Usage: e2b-fuse-hello <mount point> [--allow-other]");
        std::process::exit(2);
    };
    // The files belong to whoever runs it, as /proc/self says.
    let me = std::fs::metadata("/proc/self").expect("/proc/self");
    let mut config = Config::default();
    config
        .mount_options
        .extend([MountOption::RO, MountOption::FSName("hello".to_string())]);
    if args.iter().any(|a| a == "--allow-other") {
        config.acl = SessionACL::All;
    }
    let hello = Hello {
        uid: me.uid(),
        gid: me.gid(),
    };
    if let Err(error) = fuser::mount(hello, mount_point, &config) {
        eprintln!("mount failed: {error}");
        std::process::exit(1);
    }
}
