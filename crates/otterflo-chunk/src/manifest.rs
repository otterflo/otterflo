use std::fmt;

use crate::{Hash, INLINE_MAX, MAX_CHUNK_SIZE};

/// A chunk's hash and size: `ChunkRef` in the contract.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
pub struct ChunkRef {
    pub hash: Hash,
    pub size: u64,
}

/// A chunk's place in a version: its hash, size and offset in the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
pub struct ManifestChunk {
    pub hash: Hash,
    pub size: u64,
    pub offset: u64,
}

/// Where a version's bytes live.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Layout {
    /// The bytes themselves ([`INLINE_MAX`] or fewer).
    Inline(Vec<u8>),
    /// The chunks, in file order.
    Chunks(Vec<ChunkRef>),
}

/// How one version of a file is stored.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Content {
    /// Length of the file in bytes.
    pub size: u64,
    /// BLAKE3 of the whole file (`contentHash`).
    pub hash: Hash,
    pub layout: Layout,
}

impl Content {
    /// Content stored inline. Size and hash are computed from `data`.
    pub fn inline(data: Vec<u8>) -> Self {
        Self {
            size: data.len() as u64,
            hash: Hash::of(&data),
            layout: Layout::Inline(data),
        }
    }

    /// Empty content (what a new, empty file holds).
    pub fn empty() -> Self {
        Self::inline(Vec::new())
    }

    /// The chunks with their offsets. Empty for inline content.
    pub fn manifest_chunks(&self) -> Vec<ManifestChunk> {
        match &self.layout {
            Layout::Inline(_) => Vec::new(),
            Layout::Chunks(chunks) => with_offsets(chunks),
        }
    }

    /// Checks that the layout follows the format: inline content of at most [`INLINE_MAX`]
    /// bytes, or chunks of 1 to [`MAX_CHUNK_SIZE`] bytes adding up to more than
    /// [`INLINE_MAX`], and in both cases adding up to `size`. Inline bytes are also checked
    /// against `hash`. Chunk bytes are not available here; see
    /// [`ContentVerifier`](crate::ContentVerifier).
    pub fn validate(&self) -> Result<(), ManifestError> {
        match &self.layout {
            Layout::Inline(data) => {
                let len = data.len() as u64;
                if len > INLINE_MAX as u64 {
                    return Err(ManifestError::InlineTooLarge(len));
                }
                if len != self.size {
                    return Err(ManifestError::SizeMismatch {
                        expected: self.size,
                        found: len,
                    });
                }
                if Hash::of(data) != self.hash {
                    return Err(ManifestError::InlineHashMismatch);
                }
                Ok(())
            }
            Layout::Chunks(chunks) => validate_chunks(chunks.iter().copied(), self.size),
        }
    }
}

fn with_offsets(chunks: &[ChunkRef]) -> Vec<ManifestChunk> {
    let mut offset = 0;
    chunks
        .iter()
        .map(|c| {
            let chunk = ManifestChunk {
                hash: c.hash,
                size: c.size,
                offset,
            };
            offset += c.size;
            chunk
        })
        .collect()
}

fn validate_chunks(chunks: impl Iterator<Item = ChunkRef>, size: u64) -> Result<(), ManifestError> {
    let mut total: u64 = 0;
    for (index, chunk) in chunks.enumerate() {
        if chunk.size == 0 || chunk.size > MAX_CHUNK_SIZE as u64 {
            return Err(ManifestError::BadChunkSize {
                index,
                size: chunk.size,
            });
        }
        total = total.saturating_add(chunk.size);
    }
    if total != size {
        return Err(ManifestError::SizeMismatch {
            expected: size,
            found: total,
        });
    }
    if size <= INLINE_MAX as u64 {
        return Err(ManifestError::ChunkedTooSmall(size));
    }
    Ok(())
}

/// How a stored version is laid out: the body of `GET /v1/nodes/{nodeId}/manifest`.
///
/// Exactly one of `inline` and `chunks` carries the content: `inline` holds the bytes of
/// content of [`INLINE_MAX`] bytes or less (base64 in JSON), otherwise `inline` is `null` and
/// `chunks` lists the chunks in file order.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
pub struct Manifest {
    pub node_id: String,
    pub version: u64,
    pub size: u64,
    pub content_hash: Hash,
    #[cfg_attr(feature = "serde", serde(default, with = "base64_bytes"))]
    pub inline: Option<Vec<u8>>,
    #[cfg_attr(feature = "serde", serde(default))]
    pub chunks: Vec<ManifestChunk>,
}

impl Manifest {
    /// The manifest of `content`, stored as `version` of node `node_id`.
    pub fn new(node_id: impl Into<String>, version: u64, content: &Content) -> Self {
        let (inline, chunks) = match &content.layout {
            Layout::Inline(data) => (Some(data.clone()), Vec::new()),
            Layout::Chunks(chunks) => (None, with_offsets(chunks)),
        };
        Self {
            node_id: node_id.into(),
            version,
            size: content.size,
            content_hash: content.hash,
            inline,
            chunks,
        }
    }

    /// Checks the manifest against the format (see [`Content::validate`]), including that
    /// chunk offsets are contiguous from 0.
    pub fn validate(&self) -> Result<(), ManifestError> {
        let mut expected = 0;
        for (index, chunk) in self.chunks.iter().enumerate() {
            if chunk.offset != expected {
                return Err(ManifestError::BadOffset {
                    index,
                    expected,
                    found: chunk.offset,
                });
            }
            expected = expected.saturating_add(chunk.size);
        }
        match &self.inline {
            Some(_) if !self.chunks.is_empty() => Err(ManifestError::InlineAndChunks),
            _ => self.to_content().validate(),
        }
    }

    /// The version's [`Content`]. Call [`validate`](Self::validate) first for untrusted input.
    pub fn to_content(&self) -> Content {
        let layout = match &self.inline {
            Some(data) => Layout::Inline(data.clone()),
            None => Layout::Chunks(
                self.chunks
                    .iter()
                    .map(|c| ChunkRef {
                        hash: c.hash,
                        size: c.size,
                    })
                    .collect(),
            ),
        };
        Content {
            size: self.size,
            hash: self.content_hash,
            layout,
        }
    }
}

/// A content layout or manifest that breaks the format.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ManifestError {
    /// Both inline bytes and chunks were given.
    InlineAndChunks,
    /// Inline content longer than [`INLINE_MAX`].
    InlineTooLarge(u64),
    /// Inline bytes that don't match the content hash.
    InlineHashMismatch,
    /// Chunked content of [`INLINE_MAX`] bytes or less, which must be inline.
    ChunkedTooSmall(u64),
    /// A chunk that is empty or longer than [`MAX_CHUNK_SIZE`].
    BadChunkSize { index: usize, size: u64 },
    /// A chunk that doesn't start where the previous one ended.
    BadOffset {
        index: usize,
        expected: u64,
        found: u64,
    },
    /// The bytes or chunks don't add up to the stated size.
    SizeMismatch { expected: u64, found: u64 },
}

impl fmt::Display for ManifestError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InlineAndChunks => f.write_str("content is either inline or in chunks, not both"),
            Self::InlineTooLarge(size) => {
                write!(
                    f,
                    "inline content is at most {INLINE_MAX} bytes, got {size}"
                )
            }
            Self::InlineHashMismatch => {
                f.write_str("inline content does not match the content hash")
            }
            Self::ChunkedTooSmall(size) => write!(
                f,
                "content of {INLINE_MAX} bytes or less is stored inline, not in chunks (got {size} bytes)"
            ),
            Self::BadChunkSize { index, size } => write!(
                f,
                "chunk {index} is {size} bytes; chunks are 1 to {MAX_CHUNK_SIZE} bytes"
            ),
            Self::BadOffset {
                index,
                expected,
                found,
            } => write!(f, "chunk {index} starts at {found}, expected {expected}"),
            Self::SizeMismatch { expected, found } => {
                write!(f, "content adds up to {found} bytes, expected {expected}")
            }
        }
    }
}

impl std::error::Error for ManifestError {}

#[cfg(feature = "serde")]
mod base64_bytes {
    use base64::Engine;
    use base64::engine::general_purpose::{STANDARD, STANDARD_PAD_INDIFFERENT};
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(
        value: &Option<Vec<u8>>,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        match value {
            Some(bytes) => serializer.serialize_some(&STANDARD.encode(bytes)),
            None => serializer.serialize_none(),
        }
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<Option<Vec<u8>>, D::Error> {
        Option::<String>::deserialize(deserializer)?
            .map(|text| {
                STANDARD_PAD_INDIFFERENT
                    .decode(text)
                    .map_err(serde::de::Error::custom)
            })
            .transpose()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testdata::random_bytes;
    use crate::{MIN_CHUNK_SIZE, scan};

    #[test]
    fn manifest_round_trips_content() {
        let data = random_bytes(10, 5 * 1024 * 1024);
        let content = scan(&data[..]).unwrap();
        let manifest = Manifest::new("4f0e2a77-0000-4000-8000-000000000001", 3, &content);
        manifest.validate().unwrap();
        assert_eq!(manifest.to_content(), content);
        assert_eq!(manifest.chunks[0].offset, 0);
        let last = manifest.chunks.last().unwrap();
        assert_eq!(last.offset + last.size, data.len() as u64);

        let small = Content::inline(b"plan".to_vec());
        let manifest = Manifest::new("n", 1, &small);
        manifest.validate().unwrap();
        assert_eq!(manifest.inline.as_deref(), Some(&b"plan"[..]));
        assert!(manifest.chunks.is_empty());
        Content::empty().validate().unwrap();
    }

    #[test]
    fn validation_catches_broken_layouts() {
        let chunk = |size| ChunkRef {
            hash: Hash::of(b"c"),
            size,
        };
        let chunked = |chunks: Vec<ChunkRef>, size| Content {
            size,
            hash: Hash::of(b"whole"),
            layout: Layout::Chunks(chunks),
        };
        assert_eq!(
            chunked(vec![chunk(1000)], 1000).validate(),
            Err(ManifestError::ChunkedTooSmall(1000))
        );
        assert_eq!(
            chunked(vec![chunk(MIN_CHUNK_SIZE as u64)], 1).validate(),
            Err(ManifestError::SizeMismatch {
                expected: 1,
                found: MIN_CHUNK_SIZE as u64
            })
        );
        assert!(matches!(
            chunked(
                vec![chunk(0), chunk(MIN_CHUNK_SIZE as u64)],
                MIN_CHUNK_SIZE as u64
            )
            .validate(),
            Err(ManifestError::BadChunkSize { index: 0, size: 0 })
        ));
        assert!(matches!(
            chunked(
                vec![chunk(MAX_CHUNK_SIZE as u64 + 1)],
                MAX_CHUNK_SIZE as u64 + 1
            )
            .validate(),
            Err(ManifestError::BadChunkSize { index: 0, .. })
        ));
        let big = vec![0u8; INLINE_MAX + 1];
        assert_eq!(
            Content::inline(big).validate(),
            Err(ManifestError::InlineTooLarge(INLINE_MAX as u64 + 1))
        );
        let mut wrong_hash = Content::inline(b"abc".to_vec());
        wrong_hash.hash = Hash::of(b"abd");
        assert_eq!(
            wrong_hash.validate(),
            Err(ManifestError::InlineHashMismatch)
        );

        let data = random_bytes(11, 3 * 1024 * 1024);
        let mut manifest = Manifest::new("n", 1, &scan(&data[..]).unwrap());
        manifest.chunks[0].offset = 5;
        assert!(matches!(
            manifest.validate(),
            Err(ManifestError::BadOffset { index: 0, .. })
        ));
        manifest.chunks[0].offset = 0;
        manifest.inline = Some(Vec::new());
        assert_eq!(manifest.validate(), Err(ManifestError::InlineAndChunks));
    }

    #[cfg(feature = "serde")]
    #[test]
    fn json_wire_format() {
        let small = Content::inline(b"hello".to_vec());
        let manifest = Manifest::new("node-1", 2, &small);
        let json = serde_json::to_value(&manifest).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "nodeId": "node-1",
                "version": 2,
                "size": 5,
                "contentHash": Hash::of(b"hello").to_hex(),
                "inline": "aGVsbG8=",
                "chunks": [],
            })
        );
        let back: Manifest = serde_json::from_value(json).unwrap();
        assert_eq!(back, manifest);

        let data = random_bytes(12, 2 * 1024 * 1024);
        let manifest = Manifest::new("node-2", 1, &scan(&data[..]).unwrap());
        let json = serde_json::to_value(&manifest).unwrap();
        assert_eq!(json["inline"], serde_json::Value::Null);
        assert_eq!(json["chunks"][0]["offset"], 0);
        assert_eq!(json["chunks"][0]["hash"].as_str().unwrap().len(), 64);
        let back: Manifest = serde_json::from_value(json).unwrap();
        assert_eq!(back, manifest);

        // Unpadded base64 is accepted too; uppercase hex is not.
        let unpadded: Manifest = serde_json::from_value(serde_json::json!({
            "nodeId": "n", "version": 1, "size": 5,
            "contentHash": Hash::of(b"hello").to_hex(), "inline": "aGVsbG8",
        }))
        .unwrap();
        assert_eq!(unpadded.inline.as_deref(), Some(&b"hello"[..]));
        let upper = serde_json::from_value::<ChunkRef>(serde_json::json!({
            "hash": Hash::of(b"x").to_hex().to_uppercase(), "size": 1,
        }));
        assert!(upper.is_err());
    }
}
