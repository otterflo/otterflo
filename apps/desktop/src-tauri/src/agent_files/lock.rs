//! Locking a generated file (contracts/agents-anywhere.md, "Locking and restoring"): `0444` and the
//! user-immutable flag (`chflags uchg`), so editors, agents and the Finder can't change, rename or
//! delete it. The app clears its own flag to rewrite or remove one. The sync engine keeps the code
//! (`otterflo_sync::lock`), since a workspace folder's mirror locks a design's own files the same
//! way (contracts/desktop.md, "Marks and locks on the drive"). The root's AGENTS.md and CLAUDE.md
//! are also hidden (`chflags hidden`) on a Mac, so they stay out of Finder.

pub use otterflo_sync::lock::{is_hidden, is_locked, lock, set_hidden, unlock};
