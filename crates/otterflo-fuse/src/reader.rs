//! Reads by chunk (`contracts/workspace-view.md`, "Reads"). A read fetches only the chunks its
//! range touches: from memory, then the engine's chunk cache on disk, then storage, one
//! download per chunk at a time. Small files (stored inline) come from the chunk cache under
//! their content hash, or from their manifest.

use std::collections::{BTreeMap, HashMap};
use std::hash::Hash as StdHash;
use std::os::unix::fs::FileExt;
use std::sync::{Arc, Mutex};

use bytes::{Bytes, BytesMut};
use otterflo_chunk::{ContentVerifier, Hash, INLINE_MAX, Manifest};
use otterflo_sync::Engine;

use crate::error::{Result, ViewError};
use crate::stats::Counters;

/// One version of a file in storage.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct FileRef {
    pub id: String,
    pub version: Option<u64>,
    pub hash: Option<Hash>,
    pub size: u64,
}

/// Least recently used first, bounded by the weight of what it holds.
pub(crate) struct Lru<K, V> {
    entries: HashMap<K, (V, u64, u64)>,
    order: BTreeMap<u64, K>,
    tick: u64,
    weight: u64,
    max_weight: u64,
}

impl<K: StdHash + Eq + Clone, V: Clone> Lru<K, V> {
    pub fn new(max_weight: u64) -> Self {
        Self {
            entries: HashMap::new(),
            order: BTreeMap::new(),
            tick: 0,
            weight: 0,
            max_weight,
        }
    }

    pub fn get(&mut self, key: &K) -> Option<V> {
        let (value, tick, _) = self.entries.get_mut(key)?;
        self.order.remove(tick);
        self.tick += 1;
        *tick = self.tick;
        self.order.insert(self.tick, key.clone());
        Some(value.clone())
    }

    pub fn put(&mut self, key: K, value: V, weight: u64) {
        if weight > self.max_weight {
            return;
        }
        if let Some((_, tick, old)) = self.entries.remove(&key) {
            self.order.remove(&tick);
            self.weight -= old;
        }
        self.tick += 1;
        self.order.insert(self.tick, key.clone());
        self.entries.insert(key, (value, self.tick, weight));
        self.weight += weight;
        while self.weight > self.max_weight {
            let Some((_, oldest)) = self.order.pop_first() else {
                break;
            };
            if let Some((_, _, w)) = self.entries.remove(&oldest) {
                self.weight -= w;
            }
        }
    }
}

/// A node and a version (`None`: the latest).
type VersionKey = (String, Option<u64>);

pub(crate) struct Reader {
    engine: Arc<Engine>,
    manifests: Mutex<Lru<VersionKey, Arc<Manifest>>>,
    memory: Mutex<Lru<Hash, Bytes>>,
    /// One fetch per chunk or manifest at a time.
    inflight: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    counters: Arc<Counters>,
}

impl Reader {
    pub fn new(
        engine: Arc<Engine>,
        memory_bytes: u64,
        manifests_kept: usize,
        counters: Arc<Counters>,
    ) -> Self {
        Self {
            engine,
            manifests: Mutex::new(Lru::new(manifests_kept as u64)),
            memory: Mutex::new(Lru::new(memory_bytes)),
            inflight: Mutex::new(HashMap::new()),
            counters,
        }
    }

    fn lock_for(&self, key: String) -> Arc<tokio::sync::Mutex<()>> {
        let mut inflight = self.inflight.lock().unwrap_or_else(|p| p.into_inner());
        // Locks nobody holds or waits on: only the map has them.
        if inflight.len() > 256 {
            inflight.retain(|_, lock| Arc::strong_count(lock) > 1);
        }
        inflight.entry(key).or_default().clone()
    }

    fn remembered(&self, hash: &Hash) -> Option<Bytes> {
        self.memory
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .get(hash)
    }

    fn remember(&self, hash: Hash, bytes: &Bytes) {
        self.memory.lock().unwrap_or_else(|p| p.into_inner()).put(
            hash,
            bytes.clone(),
            bytes.len() as u64,
        );
    }

    pub async fn manifest(&self, file: &FileRef) -> Result<Arc<Manifest>> {
        let key = (file.id.clone(), file.version);
        let cached = |reader: &Self| {
            reader
                .manifests
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .get(&key)
        };
        if let Some(manifest) = cached(self) {
            return Ok(manifest);
        }
        let lock = self.lock_for(format!("m:{}:{:?}", file.id, file.version));
        let _one = lock.lock().await;
        if let Some(manifest) = cached(self) {
            return Ok(manifest);
        }
        Counters::one(&self.counters.manifests);
        let manifest = Arc::new(self.engine.manifest(&file.id, file.version).await?);
        if let Some(hash) = file.hash
            && file.version.is_some()
            && manifest.content_hash != hash
        {
            return Err(ViewError::io(
                "storage's manifest doesn't match the listing",
            ));
        }
        self.manifests
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .put(key, manifest.clone(), 1);
        Ok(manifest)
    }

    /// A chunk, from memory, the cache on disk or storage.
    pub async fn chunk(&self, hash: &Hash) -> Result<Bytes> {
        if let Some(bytes) = self.remembered(hash) {
            Counters::one(&self.counters.chunk_memory_hits);
            return Ok(bytes);
        }
        let lock = self.lock_for(format!("c:{}", hash.to_hex()));
        let _one = lock.lock().await;
        if let Some(bytes) = self.remembered(hash) {
            Counters::one(&self.counters.chunk_memory_hits);
            return Ok(bytes);
        }
        let read = self.engine.chunk(hash).await?;
        if read.cached {
            Counters::one(&self.counters.chunk_disk_hits);
        } else {
            Counters::one(&self.counters.chunk_downloads);
            Counters::add(&self.counters.bytes_downloaded, read.bytes.len() as u64);
        }
        self.remember(*hash, &read.bytes);
        Ok(read.bytes)
    }

    /// A small file's whole content: from the cache by its content hash, else its manifest.
    async fn small(&self, file: &FileRef) -> Result<Bytes> {
        if file.size == 0 {
            return Ok(Bytes::new());
        }
        if let Some(hash) = file.hash {
            if let Some(bytes) = self.remembered(&hash) {
                Counters::one(&self.counters.small_file_cache_hits);
                return Ok(bytes);
            }
            if let Some(bytes) = self.engine.cached_chunk(&hash).await? {
                Counters::one(&self.counters.small_file_cache_hits);
                self.remember(hash, &bytes);
                return Ok(bytes);
            }
        }
        let manifest = self.manifest(file).await?;
        let Some(inline) = &manifest.inline else {
            return Err(ViewError::io("a small file came without its content"));
        };
        let bytes = Bytes::from(inline.clone());
        // The engine checked the manifest: its inline bytes match its content hash.
        Counters::add(&self.counters.bytes_downloaded, bytes.len() as u64);
        if let Err(err) = self.engine.keep_chunk(&manifest.content_hash, &bytes).await {
            tracing::debug!(error = %err, "a small file couldn't be cached");
        }
        self.remember(manifest.content_hash, &bytes);
        Ok(bytes)
    }

    /// `len` bytes from `offset` (fewer at the end of the file).
    pub async fn read(&self, file: &FileRef, offset: u64, len: usize) -> Result<Bytes> {
        if offset >= file.size || len == 0 {
            return Ok(Bytes::new());
        }
        let end = file.size.min(offset + len as u64);
        if file.size <= INLINE_MAX as u64 {
            let all = self.small(file).await?;
            let end = (end as usize).min(all.len());
            return Ok(all.slice((offset as usize).min(end)..end));
        }
        let manifest = self.manifest(file).await?;
        if let Some(inline) = &manifest.inline {
            let end = (end as usize).min(inline.len());
            return Ok(Bytes::copy_from_slice(
                &inline[(offset as usize).min(end)..end],
            ));
        }
        let chunks = &manifest.chunks;
        // The first chunk that ends after `offset`.
        let first = chunks.partition_point(|c| c.offset + c.size <= offset);
        let touched: Vec<_> = chunks[first..]
            .iter()
            .take_while(|c| c.offset < end)
            .copied()
            .collect();
        let fetched =
            futures::future::try_join_all(touched.iter().map(|c| self.chunk(&c.hash))).await?;
        let mut out = BytesMut::with_capacity((end - offset) as usize);
        for (chunk, bytes) in touched.iter().zip(fetched) {
            let from = offset.max(chunk.offset) - chunk.offset;
            let to = end.min(chunk.offset + chunk.size) - chunk.offset;
            if to as usize > bytes.len() {
                return Err(ViewError::io("a chunk is shorter than its manifest says"));
            }
            out.extend_from_slice(&bytes[from as usize..to as usize]);
        }
        Ok(out.freeze())
    }

    /// Writes a whole version into `dest` (a draft's copy-up), checking it against its
    /// manifest as it goes.
    pub async fn copy_into(&self, file: &FileRef, dest: &std::fs::File) -> Result<u64> {
        if file.size <= INLINE_MAX as u64 {
            let bytes = self.small(file).await?;
            dest.write_all_at(&bytes, 0)?;
            return Ok(bytes.len() as u64);
        }
        let manifest = self.manifest(file).await?;
        let mut verifier = ContentVerifier::new(&manifest.to_content());
        let mut written = 0u64;
        if let Some(inline) = &manifest.inline {
            verifier
                .update(inline)
                .map_err(|err| ViewError::io(err.to_string()))?;
            dest.write_all_at(inline, 0)?;
            written = inline.len() as u64;
        } else {
            for chunk in &manifest.chunks {
                let bytes = self.chunk(&chunk.hash).await?;
                verifier
                    .update(&bytes)
                    .map_err(|err| ViewError::io(format!("downloaded content: {err}")))?;
                dest.write_all_at(&bytes, chunk.offset)?;
                written += bytes.len() as u64;
            }
        }
        verifier
            .finish()
            .map_err(|err| ViewError::io(format!("downloaded content: {err}")))?;
        Ok(written)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_least_recently_used_goes_first() {
        let mut lru = Lru::new(30);
        lru.put("a", 1, 10);
        lru.put("b", 2, 10);
        lru.put("c", 3, 10);
        assert_eq!(lru.get(&"a"), Some(1));
        lru.put("d", 4, 10);
        assert_eq!(lru.get(&"b"), None);
        assert_eq!(lru.get(&"a"), Some(1));
        assert_eq!(lru.get(&"c"), Some(3));
        lru.put("big", 9, 31);
        assert_eq!(lru.get(&"big"), None);
        lru.put("a", 5, 20);
        assert_eq!(lru.get(&"a"), Some(5));
        assert_eq!(lru.weight, 30);
    }
}
