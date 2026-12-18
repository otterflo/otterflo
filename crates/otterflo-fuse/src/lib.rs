//! A lazy, per-person view of an Otterflo workspace as a folder (`contracts/workspace-view.md`).
//!
//! The view shows the whole tree its person's storage tokens can list. Nothing is downloaded up
//! front: a folder is listed the first time something looks in it, a file's bytes are fetched
//! chunk by chunk when they are first read, and every change goes to a draft on local disk
//! that [`View::save_back`] turns into versions, with the runs' conflict rule.
//!
//! - [`View`]: the view, its operations by inode (no FUSE types), and save-back.
//! - `fs` (Linux): the FUSE front end, through `fuser`.
//! - [`credentials`]: storage tokens from a local HTTP endpoint or a file.
//! - [`control`]: the daemon's control socket (save-back, changes, holes, unmount).
//!
//! It works over the sync engine (`otterflo-sync`): its storage client, its tokens and its chunk
//! cache. The README has the daemon's flags and the mount tests.

mod access;
pub mod config;
pub mod control;
pub mod credentials;
mod error;
#[cfg(target_os = "linux")]
pub mod fs;
mod local;
mod reader;
mod save;
mod stats;
mod view;

#[cfg(test)]
mod testing;

pub use config::{Hole, Limits, SaveLimits, ViewConfig, VirtualFile, VirtualSource};
pub use error::{Result, ViewError};
pub use save::{Change, ChangeKind, SaveResult};
pub use stats::Stats;
pub use view::{Attr, DirEntry, Ino, Kind, OpenMode, Opened, ROOT_INO, SetAttr, StatFs, View};
