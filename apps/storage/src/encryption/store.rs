//! An object store that encrypts what it writes and decrypts what it reads, in front of the real
//! one (`contracts/object-storage.md`, "Encryption"). The rest of the service uses it like any
//! store, at the usual paths: a chunk at `ws/<ws>/chunks/<hash[0..2]>/<hash>` is stored at its
//! HMAC name, sealed with its own key; other objects (the probe, key checks) keep their paths.

use std::collections::HashMap;
use std::fmt;
use std::ops::Range;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant, SystemTime};

use async_trait::async_trait;
use bytes::Bytes;
use futures::StreamExt;
use futures::stream::BoxStream;
use object_store::path::Path;
use object_store::{
    CopyOptions, GetOptions, GetRange, GetResult, GetResultPayload, ListResult, MultipartUpload,
    ObjectMeta, ObjectStore, ObjectStoreExt, PutMultipartOptions, PutOptions, PutPayload,
    PutResult,
};
use otterflo_chunk::Hash;
use uuid::Uuid;

use super::format::{self, FormatError, ObjectKey, Plan};
use super::keys::{self, StorageKey};
use crate::objects::{Objects, parse_chunk_path};

/// The `store` of this layer's errors.
pub const STORE: &str = "Encryption";

/// An object that didn't open, or bytes that may not be sealed under a name.
#[derive(Debug, thiserror::Error)]
#[error("{path}: {reason}")]
pub struct SealError {
    pub path: String,
    pub reason: SealReason,
}

#[derive(Debug, thiserror::Error)]
pub enum SealReason {
    #[error(transparent)]
    Format(#[from] FormatError),
    #[error("the bytes don't hash to the chunk's name, so they aren't sealed under it")]
    WrongHash,
    #[error(
        "the encryption layer stores chunks, storage check probes and key checks, nothing else"
    )]
    NotAChunk,
}

/// The prefixes outside `ws/` the layer seals. Their objects' bytes follow from their names (a
/// probe's from its random name, a key check's from its version), and their keys come from their
/// names, so no key ever seals two plaintexts with the same nonce.
const SEALED_PREFIXES: [&str; 2] = [crate::probe::PREFIX, crate::encryption::KEY_CHECK_PREFIX];

/// Whether `err` is this layer's: an object that didn't open (damaged, changed, another key).
pub fn sealing_error(err: &object_store::Error) -> Option<&SealError> {
    match err {
        object_store::Error::Generic { store, source } if *store == STORE => {
            source.downcast_ref::<SealError>()
        }
        _ => None,
    }
}

fn error(path: &Path, reason: impl Into<SealReason>) -> object_store::Error {
    object_store::Error::Generic {
        store: STORE,
        source: Box::new(SealError {
            path: path.to_string(),
            reason: reason.into(),
        }),
    }
}

fn not_supported(what: &str) -> object_store::Error {
    object_store::Error::NotSupported {
        source: what.to_string().into(),
    }
}

/// Where an object is stored, and which key seals it.
enum Located {
    Chunk {
        workspace: Uuid,
        hash: Hash,
        stored: Path,
    },
    Other {
        stored: Path,
    },
}

impl Located {
    fn stored(&self) -> &Path {
        match self {
            Self::Chunk { stored, .. } | Self::Other { stored } => stored,
        }
    }
}

fn locate(key: &StorageKey, path: &Path) -> Located {
    match parse_chunk_path(path) {
        Some((workspace, hash)) => {
            let name = key.chunk_name(workspace, &hash);
            Located::Chunk {
                workspace,
                hash,
                stored: Path::from(format!("ws/{workspace}/chunks/{}/{name}", &name[..2])),
            }
        }
        None => Located::Other {
            stored: path.clone(),
        },
    }
}

fn key_for(key: &StorageKey, located: &Located, version: u32) -> Option<ObjectKey> {
    match located {
        Located::Chunk {
            workspace, hash, ..
        } => key.chunk_key(version, *workspace, hash),
        Located::Other { stored } => key.object_key(version, stored.as_ref()),
    }
}

/// Chunks are listed from the storage schema, never by name: their names are HMACs.
fn lists_chunks(prefix: Option<&Path>) -> bool {
    prefix.is_none_or(|prefix| {
        prefix
            .parts()
            .next()
            .is_none_or(|first| first.as_ref() == "ws")
    })
}

/// How often writes look at the key file's modification time, so a `key rotate` takes effect
/// without a restart.
const KEY_FILE_CHECK: Duration = Duration::from_secs(10);

/// The encryption layer over `inner`.
pub struct EncryptedStore {
    inner: Objects,
    key: RwLock<Arc<StorageKey>>,
    /// Read again when it changes (looked at every [`KEY_FILE_CHECK`] on writes), and when an
    /// object needs a version `key` doesn't have.
    key_file: Option<PathBuf>,
    /// When the key file was last looked at, and its modification time then.
    checked: Mutex<(Instant, Option<SystemTime>)>,
}

fn modified(path: &std::path::Path) -> Option<SystemTime> {
    std::fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
}

impl EncryptedStore {
    pub fn new(inner: Objects, key: Arc<StorageKey>) -> Self {
        Self {
            inner,
            key: RwLock::new(key),
            key_file: None,
            checked: Mutex::new((Instant::now(), None)),
        }
    }

    /// Like [`new`](Self::new), reading `key_file` again when an object needs a version the
    /// key doesn't have.
    pub fn with_key_file(inner: Objects, key: Arc<StorageKey>, key_file: PathBuf) -> Self {
        let checked = Mutex::new((Instant::now(), modified(&key_file)));
        Self {
            key_file: Some(key_file),
            checked,
            ..Self::new(inner, key)
        }
    }

    /// Reads the key file again if it changed since it was last looked at, at most every
    /// [`KEY_FILE_CHECK`].
    fn reload_if_changed(&self) {
        let Some(path) = &self.key_file else {
            return;
        };
        let changed = {
            let mut checked = self.checked.lock().expect("not poisoned");
            if checked.0.elapsed() < KEY_FILE_CHECK {
                return;
            }
            let now = modified(path);
            let changed = now != checked.1;
            *checked = (Instant::now(), now);
            changed
        };
        if changed {
            self.reload();
        }
    }

    /// The store underneath, which sees only ciphertext.
    pub fn inner(&self) -> &Objects {
        &self.inner
    }

    pub fn key(&self) -> Arc<StorageKey> {
        self.key.read().expect("not poisoned").clone()
    }

    /// Reads the key file again. Whether it has changed (new versions to try).
    fn reload(&self) -> bool {
        let Some(path) = &self.key_file else {
            return false;
        };
        match keys::load(path) {
            Ok(fresh) if *self.key() != fresh => {
                tracing::info!(
                    versions = ?fresh.newest_first(),
                    "read STORAGE_ENCRYPTION_KEY_FILE again: it has changed"
                );
                *self.key.write().expect("not poisoned") = Arc::new(fresh);
                true
            }
            Ok(_) => false,
            Err(err) => {
                tracing::warn!(error = %err, "could not read STORAGE_ENCRYPTION_KEY_FILE again");
                false
            }
        }
    }

    /// Where `path` is kept in the store underneath.
    pub fn stored_path(&self, path: &Path) -> Path {
        locate(&self.key(), path).stored().clone()
    }

    /// The key version `path` was sealed with, from its header (a 16-byte range read).
    pub async fn stored_version(&self, path: &Path) -> object_store::Result<u32> {
        let stored = self.stored_path(path);
        let header = self
            .inner
            .get_range(&stored, 0..format::HEADER_LEN as u64)
            .await?;
        format::Header::parse(&header)
            .map(|header| header.version)
            .map_err(|err| error(path, err))
    }

    /// `plaintext` sealed for `path` with the current version, as it would be stored.
    pub fn seal(&self, path: &Path, plaintext: &[u8]) -> object_store::Result<Vec<u8>> {
        self.reload_if_changed();
        let key = self.key();
        let located = locate(&key, path);
        match &located {
            // A chunk's key comes from its hash: only its own bytes are sealed under it.
            Located::Chunk { hash, .. } if Hash::of(plaintext) != *hash => {
                return Err(error(path, SealReason::WrongHash));
            }
            Located::Chunk { .. } => {}
            Located::Other { stored } => {
                let first = stored.parts().next();
                if !first.is_some_and(|first| SEALED_PREFIXES.contains(&first.as_ref())) {
                    return Err(error(path, SealReason::NotAChunk));
                }
            }
        }
        let version = key.current();
        let key = key_for(&key, &located, version).expect("the current version is in the key");
        Ok(format::seal(&key, version, plaintext))
    }

    fn plain_meta(&self, location: &Path, meta: ObjectMeta) -> object_store::Result<ObjectMeta> {
        let size = format::plain_len(meta.size).map_err(|err| error(location, err))?;
        Ok(ObjectMeta {
            location: location.clone(),
            size,
            ..meta
        })
    }

    /// A read with `key`: whole (opened with the header's version), a range (only the segments
    /// that hold it), or a head (the plaintext size).
    async fn get_with(
        &self,
        key: &StorageKey,
        location: &Path,
        options: GetOptions,
    ) -> object_store::Result<GetResult> {
        let located = locate(key, location);
        let stored = located.stored().clone();
        let open_with = |version| key_for(key, &located, version);

        if options.head {
            let result = self.inner.get_opts(&stored, options).await?;
            let meta = self.plain_meta(location, result.meta)?;
            return Ok(GetResult {
                payload: once(Bytes::new()),
                range: 0..meta.size,
                meta,
                attributes: result.attributes,
                extensions: result.extensions,
            });
        }

        let Some(wanted) = options.range.clone() else {
            let result = self.inner.get_opts(&stored, options).await?;
            let (meta, attributes, extensions) = (
                result.meta.clone(),
                result.attributes.clone(),
                result.extensions.clone(),
            );
            let sealed = result.bytes().await?;
            let plain = format::open(open_with, &sealed).map_err(|err| error(location, err))?;
            let size = plain.len() as u64;
            return Ok(GetResult {
                payload: once(Bytes::from(plain)),
                range: 0..size,
                meta: ObjectMeta {
                    location: location.clone(),
                    size,
                    ..meta
                },
                attributes,
                extensions,
            });
        };

        let (plan, range): (Plan, Range<u64>) = match wanted {
            GetRange::Bounded(range) => {
                if range.end <= range.start {
                    return Err(object_store::Error::Generic {
                        store: STORE,
                        source: format!("an empty range ({}..{})", range.start, range.end).into(),
                    });
                }
                (Plan::bounded(&range), range)
            }
            GetRange::Offset(offset) => (Plan::from_offset(offset), offset..u64::MAX),
            GetRange::Suffix(n) => {
                // The plaintext size first: a suffix of the stored bytes doesn't say where its
                // segments start.
                let len = self.head(location).await?.size;
                let start = len.saturating_sub(n.max(1));
                (Plan::bounded(&(start..len)), start..len)
            }
        };
        let stored_range = if plan.stored.end == u64::MAX {
            GetRange::Offset(plan.stored.start)
        } else {
            GetRange::Bounded(plan.stored.clone())
        };
        let mut options = options;
        options.range = Some(stored_range);
        let result = self.inner.get_opts(&stored, options).await?;
        let (meta, attributes, extensions) = (
            result.meta.clone(),
            result.attributes.clone(),
            result.extensions.clone(),
        );
        let fetched = result.bytes().await?;
        let plain = format::open_range(
            open_with,
            &key.newest_first(),
            &plan,
            meta.size,
            &fetched,
            range.clone(),
        )
        .map_err(|err| error(location, err))?;
        let meta = self.plain_meta(location, meta)?;
        let end = range.start + plain.len() as u64;
        Ok(GetResult {
            payload: once(Bytes::from(plain)),
            range: range.start..end,
            meta,
            attributes,
            extensions,
        })
    }
}

impl fmt::Display for EncryptedStore {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Encrypted({})", self.inner)
    }
}

impl fmt::Debug for EncryptedStore {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("EncryptedStore")
            .field("inner", &self.inner)
            .field("key", &self.key())
            .finish()
    }
}

fn once(data: Bytes) -> GetResultPayload {
    GetResultPayload::Stream(futures::stream::once(async move { Ok(data) }).boxed())
}

#[async_trait]
impl ObjectStore for EncryptedStore {
    async fn put_opts(
        &self,
        location: &Path,
        payload: PutPayload,
        opts: PutOptions,
    ) -> object_store::Result<PutResult> {
        let data: Bytes = payload.into();
        let sealed = self.seal(location, &data)?;
        self.inner
            .put_opts(&self.stored_path(location), PutPayload::from(sealed), opts)
            .await
    }

    async fn put_multipart_opts(
        &self,
        _location: &Path,
        _opts: PutMultipartOptions,
    ) -> object_store::Result<Box<dyn MultipartUpload>> {
        // Chunks are at most 4 MiB, one request each.
        Err(not_supported(
            "multipart uploads through the encryption layer",
        ))
    }

    async fn get_opts(
        &self,
        location: &Path,
        options: GetOptions,
    ) -> object_store::Result<GetResult> {
        let key = self.key();
        match self.get_with(&key, location, options.clone()).await {
            // A version this service doesn't know yet: read the key file again, once.
            Err(err)
                if matches!(
                    sealing_error(&err).map(|e| &e.reason),
                    Some(SealReason::Format(
                        FormatError::UnknownVersion(_) | FormatError::Tampered(_)
                    ))
                ) && self.reload() =>
            {
                self.get_with(&self.key(), location, options).await
            }
            result => result,
        }
    }

    fn delete_stream(
        &self,
        locations: BoxStream<'static, object_store::Result<Path>>,
    ) -> BoxStream<'static, object_store::Result<Path>> {
        // The store answers with the stored names; callers get back the paths they gave.
        let names: Arc<Mutex<HashMap<Path, Path>>> = Arc::default();
        let key = self.key();
        let mapping = names.clone();
        let stored = locations
            .map(move |location| {
                location.map(|path| {
                    let stored = locate(&key, &path).stored().clone();
                    mapping
                        .lock()
                        .expect("not poisoned")
                        .insert(stored.clone(), path);
                    stored
                })
            })
            .boxed();
        self.inner
            .delete_stream(stored)
            .map(move |result| {
                result.map(|stored| {
                    names
                        .lock()
                        .expect("not poisoned")
                        .remove(&stored)
                        .unwrap_or(stored)
                })
            })
            .boxed()
    }

    fn list(&self, prefix: Option<&Path>) -> BoxStream<'static, object_store::Result<ObjectMeta>> {
        if lists_chunks(prefix) {
            return futures::stream::once(async {
                Err(not_supported(
                    "listing chunks in an encrypted store: their names are HMACs, so chunks are \
                     listed from the storage schema",
                ))
            })
            .boxed();
        }
        self.inner
            .list(prefix)
            .map(|meta| {
                meta.map(|meta| ObjectMeta {
                    size: format::plain_len(meta.size).unwrap_or(meta.size),
                    ..meta
                })
            })
            .boxed()
    }

    async fn list_with_delimiter(&self, prefix: Option<&Path>) -> object_store::Result<ListResult> {
        if lists_chunks(prefix) {
            return Err(not_supported(
                "listing chunks in an encrypted store: their names are HMACs",
            ));
        }
        self.inner.list_with_delimiter(prefix).await
    }

    async fn copy_opts(
        &self,
        _from: &Path,
        _to: &Path,
        _options: CopyOptions,
    ) -> object_store::Result<()> {
        // A chunk's key comes from its name: a copy under another name wouldn't open.
        Err(not_supported("copies through the encryption layer"))
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU64, Ordering};

    use chrono::Utc;
    use object_store::memory::InMemory;

    use super::*;
    use crate::objects::chunk_path;

    /// Counts the bytes read from the store underneath.
    #[derive(Debug)]
    struct Counted {
        inner: InMemory,
        bytes: AtomicU64,
    }

    impl fmt::Display for Counted {
        fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("Counted")
        }
    }

    #[async_trait]
    impl ObjectStore for Counted {
        async fn put_opts(
            &self,
            location: &Path,
            payload: PutPayload,
            opts: PutOptions,
        ) -> object_store::Result<PutResult> {
            self.inner.put_opts(location, payload, opts).await
        }

        async fn put_multipart_opts(
            &self,
            location: &Path,
            opts: PutMultipartOptions,
        ) -> object_store::Result<Box<dyn MultipartUpload>> {
            self.inner.put_multipart_opts(location, opts).await
        }

        async fn get_opts(
            &self,
            location: &Path,
            options: GetOptions,
        ) -> object_store::Result<GetResult> {
            let head = options.head;
            let result = self.inner.get_opts(location, options).await?;
            if !head {
                self.bytes
                    .fetch_add(result.range.end - result.range.start, Ordering::SeqCst);
            }
            Ok(result)
        }

        fn delete_stream(
            &self,
            locations: BoxStream<'static, object_store::Result<Path>>,
        ) -> BoxStream<'static, object_store::Result<Path>> {
            self.inner.delete_stream(locations)
        }

        fn list(
            &self,
            prefix: Option<&Path>,
        ) -> BoxStream<'static, object_store::Result<ObjectMeta>> {
            self.inner.list(prefix)
        }

        async fn list_with_delimiter(
            &self,
            prefix: Option<&Path>,
        ) -> object_store::Result<ListResult> {
            self.inner.list_with_delimiter(prefix).await
        }

        async fn copy_opts(
            &self,
            from: &Path,
            to: &Path,
            options: CopyOptions,
        ) -> object_store::Result<()> {
            self.inner.copy_opts(from, to, options).await
        }
    }

    fn setup() -> (Arc<Counted>, EncryptedStore) {
        let counted = Arc::new(Counted {
            inner: InMemory::new(),
            bytes: AtomicU64::new(0),
        });
        let key = Arc::new(StorageKey::with_first_version([5; 32], Utc::now()));
        let store = EncryptedStore::new(counted.clone(), key);
        (counted, store)
    }

    fn data(len: usize) -> Vec<u8> {
        let mut out = vec![0u8; len];
        blake3::Hasher::new()
            .update(b"chunk")
            .update(&(len as u64).to_le_bytes())
            .finalize_xof()
            .fill(&mut out);
        out
    }

    #[tokio::test]
    async fn chunks_are_stored_sealed_under_their_hmac_name() {
        let (counted, store) = setup();
        let workspace = Uuid::new_v4();
        let plain = data(300_000);
        let hash = Hash::of(&plain);
        let path = chunk_path(workspace, &hash);
        store.put(&path, plain.clone().into()).await.unwrap();

        // Underneath: only the HMAC name, only ciphertext.
        let listed: Vec<_> = counted
            .inner
            .list(None)
            .map(|meta| meta.unwrap())
            .collect()
            .await;
        assert_eq!(listed.len(), 1);
        let stored = &listed[0];
        assert_eq!(stored.location, store.stored_path(&path));
        assert!(!stored.location.as_ref().contains(&hash.to_hex()));
        assert!(
            stored
                .location
                .as_ref()
                .starts_with(&format!("ws/{workspace}/chunks/"))
        );
        assert_eq!(stored.size, format::sealed_len(300_000));
        let raw = counted
            .inner
            .get(&stored.location)
            .await
            .unwrap()
            .bytes()
            .await
            .unwrap();
        assert_eq!(&raw[..4], b"OFE1");
        assert!(!raw.windows(64).any(|w| w == &plain[5000..5064]));

        // Through the layer: the plaintext, its size, its path.
        let read = store.get(&path).await.unwrap();
        assert_eq!(read.meta.location, path);
        assert_eq!(read.meta.size, 300_000);
        assert_eq!(read.bytes().await.unwrap(), plain);
        let head = store.head(&path).await.unwrap();
        assert_eq!((head.location, head.size), (path.clone(), 300_000));
        assert_eq!(store.stored_version(&path).await.unwrap(), 1);
    }

    #[tokio::test]
    async fn bytes_that_dont_hash_to_the_name_are_refused() {
        let (_, store) = setup();
        let path = chunk_path(Uuid::new_v4(), &Hash::of(b"the real bytes"));
        let err = store
            .put(&path, b"other bytes".to_vec().into())
            .await
            .unwrap_err();
        assert!(
            matches!(
                sealing_error(&err).map(|e| &e.reason),
                Some(SealReason::WrongHash)
            ),
            "{err}"
        );
        // Outside ws/, only probes and key checks, whose bytes follow from their names.
        let err = store
            .put(&Path::from("ws/notes.txt"), b"x".to_vec().into())
            .await
            .unwrap_err();
        assert!(
            matches!(
                sealing_error(&err).map(|e| &e.reason),
                Some(SealReason::NotAChunk)
            ),
            "{err}"
        );
        assert!(
            store
                .put(&Path::from("backups/x"), b"x".to_vec().into())
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn range_reads_fetch_only_their_segments() {
        let (counted, store) = setup();
        let workspace = Uuid::new_v4();
        let plain = data(4 * 1024 * 1024);
        let path = chunk_path(workspace, &Hash::of(&plain));
        store.put(&path, plain.clone().into()).await.unwrap();
        let s = format::SEGMENT as u64;
        let cases: [(Range<u64>, u64); 6] = [
            // 4 KiB inside one segment: that segment and its tag.
            (3 * s + 10..3 * s + 4106, 65_552),
            // 4 KiB in segment 0: the header too.
            (100..4196, 65_568),
            // 4 KiB across a boundary: two segments.
            (5 * s - 2048..5 * s + 2048, 131_104),
            // The last byte.
            (4 * 1024 * 1024 - 1..4 * 1024 * 1024, 65_552),
            // Exactly one segment.
            (7 * s..8 * s, 65_552),
            // The whole chunk as a range: every byte once.
            (0..4 * 1024 * 1024, format::sealed_len(4 * 1024 * 1024)),
        ];
        for (range, expected) in cases {
            counted.bytes.store(0, Ordering::SeqCst);
            let part = store.get_range(&path, range.clone()).await.unwrap();
            assert_eq!(
                part,
                plain[range.start as usize..range.end as usize],
                "{range:?}"
            );
            assert_eq!(counted.bytes.load(Ordering::SeqCst), expected, "{range:?}");
        }
        // A whole read: 0.025% more than the chunk.
        counted.bytes.store(0, Ordering::SeqCst);
        store.get(&path).await.unwrap().bytes().await.unwrap();
        assert_eq!(
            counted.bytes.load(Ordering::SeqCst),
            4 * 1024 * 1024 + 1_040
        );
        // Offset and suffix ranges.
        let tail = store
            .get_opts(
                &path,
                GetOptions {
                    range: Some(GetRange::Offset(4 * 1024 * 1024 - 70_000)),
                    ..GetOptions::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(tail.range, 4 * 1024 * 1024 - 70_000..4 * 1024 * 1024);
        assert_eq!(tail.bytes().await.unwrap(), plain[plain.len() - 70_000..]);
        let suffix = store
            .get_opts(
                &path,
                GetOptions {
                    range: Some(GetRange::Suffix(10)),
                    ..GetOptions::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(suffix.bytes().await.unwrap(), plain[plain.len() - 10..]);
    }

    #[tokio::test]
    async fn after_rotation_old_and_new_objects_open() {
        let counted = Arc::new(Counted {
            inner: InMemory::new(),
            bytes: AtomicU64::new(0),
        });
        let mut key = StorageKey::with_first_version([5; 32], Utc::now());
        let workspace = Uuid::new_v4();
        let old = data(200_000);
        let old_path = chunk_path(workspace, &Hash::of(&old));
        let first = EncryptedStore::new(counted.clone(), Arc::new(key.clone()));
        first.put(&old_path, old.clone().into()).await.unwrap();
        key.rotate().unwrap();
        let store = EncryptedStore::new(counted.clone(), Arc::new(key));
        let new = data(150_000);
        let new_path = chunk_path(workspace, &Hash::of(&new));
        store.put(&new_path, new.clone().into()).await.unwrap();
        assert_eq!(store.stored_version(&old_path).await.unwrap(), 1);
        assert_eq!(store.stored_version(&new_path).await.unwrap(), 2);
        assert_eq!(
            store.get(&old_path).await.unwrap().bytes().await.unwrap(),
            old
        );
        // A range in a later segment, without the header: version 2 is tried, then 1.
        let s = format::SEGMENT as u64;
        assert_eq!(
            store.get_range(&old_path, 2 * s..2 * s + 10).await.unwrap(),
            old[2 * s as usize..2 * s as usize + 10]
        );
        assert_eq!(
            store.get_range(&new_path, s + 1..s + 9).await.unwrap(),
            new[s as usize + 1..s as usize + 9]
        );
    }

    #[tokio::test]
    async fn another_key_or_a_changed_object_reads_as_an_error() {
        let (counted, store) = setup();
        let workspace = Uuid::new_v4();
        let plain = data(100_000);
        let path = chunk_path(workspace, &Hash::of(&plain));
        store.put(&path, plain.clone().into()).await.unwrap();
        let stored = store.stored_path(&path);
        let mut raw = counted
            .inner
            .get(&stored)
            .await
            .unwrap()
            .bytes()
            .await
            .unwrap()
            .to_vec();
        raw[70_000] ^= 1;
        counted.inner.put(&stored, raw.into()).await.unwrap();
        let err = store.get(&path).await.unwrap_err();
        assert!(sealing_error(&err).is_some(), "{err}");
        assert!(err.to_string().contains("didn't open"), "{err}");
        // The first segment still opens on its own; the changed one doesn't.
        assert!(store.get_range(&path, 0..10).await.is_ok());
        assert!(store.get_range(&path, 69_000..71_000).await.is_err());

        let other = EncryptedStore::new(
            counted.clone(),
            Arc::new(StorageKey::with_first_version([6; 32], Utc::now())),
        );
        let probe = Path::from("otterflo-probe/x");
        store.put(&probe, b"probe".to_vec().into()).await.unwrap();
        assert!(sealing_error(&other.get(&probe).await.unwrap_err()).is_some());
    }

    #[tokio::test]
    async fn deletes_map_names_and_chunk_listings_are_refused() {
        let (counted, store) = setup();
        let workspace = Uuid::new_v4();
        let plain = data(70_000);
        let path = chunk_path(workspace, &Hash::of(&plain));
        store.put(&path, plain.into()).await.unwrap();
        let deleted: Vec<_> = store
            .delete_stream(futures::stream::iter([Ok(path.clone())]).boxed())
            .collect()
            .await;
        assert_eq!(deleted.len(), 1);
        assert_eq!(
            deleted[0].as_ref().unwrap(),
            &path,
            "the caller's path comes back"
        );
        assert!(
            counted.inner.list(None).next().await.is_none(),
            "gone underneath"
        );

        let mut listing = store.list(Some(&Path::from(format!("ws/{workspace}"))));
        assert!(matches!(
            listing.next().await,
            Some(Err(object_store::Error::NotSupported { .. }))
        ));
        assert!(store.list(None).next().await.unwrap().is_err());
        // Objects outside ws/ list, with their plaintext sizes.
        store
            .put(
                &Path::from("otterflo-key-check/1"),
                b"check".to_vec().into(),
            )
            .await
            .unwrap();
        let checks: Vec<_> = store
            .list(Some(&Path::from("otterflo-key-check")))
            .map(|meta| meta.unwrap())
            .collect()
            .await;
        assert_eq!(checks.len(), 1);
        assert_eq!(checks[0].size, 5);
        assert!(store.copy(&path, &Path::from("elsewhere")).await.is_err());
    }
}
