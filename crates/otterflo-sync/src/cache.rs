//! The chunk cache: downloaded chunks kept per drive, so a new version of a file downloads only
//! the chunks it doesn't share with versions fetched before. Capped (2 GB by default), least
//! recently used first. The index is in the state database; the chunks are files in
//! `<state dir>/chunks/<hash[0..2]>/<hash>`.

use std::path::{Path, PathBuf};

use bytes::Bytes;

use crate::error::Result;
use crate::state::State;

/// The default cap: 2 GB (`contracts/desktop.md`).
pub const DEFAULT_CACHE_MAX_BYTES: u64 = 2_000_000_000;

pub(crate) struct ChunkCache {
    dir: PathBuf,
    max_bytes: u64,
}

impl ChunkCache {
    pub fn new(state_dir: &Path, max_bytes: u64) -> Self {
        Self {
            dir: state_dir.join("chunks"),
            max_bytes,
        }
    }

    pub fn max_bytes(&self) -> u64 {
        self.max_bytes
    }

    fn path(&self, hash: &str) -> PathBuf {
        self.dir.join(&hash[..2.min(hash.len())]).join(hash)
    }

    /// A cached chunk, marked as used now. The caller checks its hash: a damaged file is
    /// [`Self::remove`]d.
    pub async fn get(&self, state: &State, hash: &str) -> Result<Option<Bytes>> {
        if !state.chunk_touch(hash)? {
            return Ok(None);
        }
        match tokio::fs::read(self.path(hash)).await {
            Ok(data) => Ok(Some(Bytes::from(data))),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                state.chunk_remove(hash)?;
                Ok(None)
            }
            Err(err) => Err(err.into()),
        }
    }

    /// Keeps a chunk (already checked against its hash), then trims the cache to its cap.
    pub async fn put(&self, state: &State, hash: &str, data: &Bytes) -> Result<()> {
        let size = data.len() as u64;
        if size > self.max_bytes {
            return Ok(());
        }
        let path = self.path(hash);
        if let Some(folder) = path.parent() {
            tokio::fs::create_dir_all(folder).await?;
        }
        let partial = path.with_extension(format!("part-{}", uuid::Uuid::new_v4().simple()));
        tokio::fs::write(&partial, data).await?;
        tokio::fs::rename(&partial, &path).await?;
        state.chunk_add(hash, size)?;
        self.trim(state).await
    }

    pub async fn remove(&self, state: &State, hash: &str) -> Result<()> {
        state.chunk_remove(hash)?;
        match tokio::fs::remove_file(self.path(hash)).await {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(err) => Err(err.into()),
        }
    }

    /// Removes the least recently used chunks until the cache fits its cap.
    pub async fn trim(&self, state: &State) -> Result<()> {
        let mut total = state.chunk_bytes()?;
        while total > self.max_bytes {
            let oldest = state.chunks_oldest(64)?;
            if oldest.is_empty() {
                break;
            }
            for (hash, size) in oldest {
                if total <= self.max_bytes {
                    break;
                }
                self.remove(state, &hash).await?;
                total = total.saturating_sub(size);
            }
        }
        Ok(())
    }

    pub fn bytes(&self, state: &State) -> Result<u64> {
        state.chunk_bytes()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use otterflo_chunk::Hash;

    #[tokio::test]
    async fn least_recently_used_chunks_go_first() {
        let dir = crate::test_dir().join(format!(
            "otterflo-sync-cache-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let state = State::open(&dir).unwrap();
        let cache = ChunkCache::new(&dir, 250);
        let chunk = |byte: u8| {
            let data = Bytes::from(vec![byte; 100]);
            (Hash::of(&data).to_hex(), data)
        };
        let (a, a_data) = chunk(1);
        let (b, b_data) = chunk(2);
        let (c, c_data) = chunk(3);
        cache.put(&state, &a, &a_data).await.unwrap();
        cache.put(&state, &b, &b_data).await.unwrap();
        // Using `a` makes `b` the least recently used.
        assert_eq!(cache.get(&state, &a).await.unwrap(), Some(a_data.clone()));
        cache.put(&state, &c, &c_data).await.unwrap();
        assert_eq!(cache.bytes(&state).unwrap(), 200);
        assert!(cache.get(&state, &b).await.unwrap().is_none());
        assert!(!cache.path(&b).exists());
        assert!(cache.get(&state, &a).await.unwrap().is_some());
        assert!(cache.get(&state, &c).await.unwrap().is_some());

        // A chunk bigger than the whole cache isn't kept.
        let big = Bytes::from(vec![9u8; 300]);
        cache
            .put(&state, &Hash::of(&big).to_hex(), &big)
            .await
            .unwrap();
        assert_eq!(cache.bytes(&state).unwrap(), 200);

        // A file removed behind the cache's back is a miss, not an error.
        std::fs::remove_file(cache.path(&a)).unwrap();
        assert!(cache.get(&state, &a).await.unwrap().is_none());
        assert_eq!(cache.bytes(&state).unwrap(), 100);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
