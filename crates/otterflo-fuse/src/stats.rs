//! Counters, for the control socket's `status` and the tests that count requests.

use std::sync::atomic::{AtomicU64, Ordering};

use serde::Serialize;

#[derive(Debug, Default)]
pub(crate) struct Counters {
    pub listings: AtomicU64,
    pub manifests: AtomicU64,
    pub chunk_downloads: AtomicU64,
    pub bytes_downloaded: AtomicU64,
    pub chunk_disk_hits: AtomicU64,
    pub chunk_memory_hits: AtomicU64,
    pub small_file_cache_hits: AtomicU64,
    pub access_checks: AtomicU64,
    pub copy_ups: AtomicU64,
}

impl Counters {
    pub fn add(counter: &AtomicU64, n: u64) {
        counter.fetch_add(n, Ordering::Relaxed);
    }

    pub fn one(counter: &AtomicU64) {
        counter.fetch_add(1, Ordering::Relaxed);
    }
}

/// What a view has done so far.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    /// Inodes the view knows: what was listed or made.
    pub inodes: u64,
    /// Folder listings asked of storage.
    pub listings: u64,
    /// Manifests asked of storage.
    pub manifests: u64,
    /// Chunks downloaded, and their bytes.
    pub chunk_downloads: u64,
    pub bytes_downloaded: u64,
    /// Chunks read from the cache on disk, and from memory.
    pub chunk_disk_hits: u64,
    pub chunk_memory_hits: u64,
    /// Small files read from the chunk cache by content hash, without a request.
    pub small_file_cache_hits: u64,
    /// Fresh tokens asked for, to check access.
    pub access_checks: u64,
    /// Files downloaded into the draft before a write.
    pub copy_ups: u64,
    /// Files in the draft, and their bytes.
    pub draft_files: u64,
    pub draft_bytes: u64,
}

impl Counters {
    pub fn snapshot(&self) -> Stats {
        let get = |c: &AtomicU64| c.load(Ordering::Relaxed);
        Stats {
            listings: get(&self.listings),
            manifests: get(&self.manifests),
            chunk_downloads: get(&self.chunk_downloads),
            bytes_downloaded: get(&self.bytes_downloaded),
            chunk_disk_hits: get(&self.chunk_disk_hits),
            chunk_memory_hits: get(&self.chunk_memory_hits),
            small_file_cache_hits: get(&self.small_file_cache_hits),
            access_checks: get(&self.access_checks),
            copy_ups: get(&self.copy_ups),
            ..Stats::default()
        }
    }
}
