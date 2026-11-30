use std::fmt;

use crate::manifest::{Content, Layout};
use crate::{ChunkRef, Hash, Hasher};

/// Checks a file's bytes, in order and in pieces of any size, against its stored [`Content`]:
/// each chunk's hash, the total size and the content hash.
///
/// ```
/// use otterflo_chunk::{Content, ContentVerifier};
///
/// let content = Content::inline(b"hello".to_vec());
/// let mut verifier = ContentVerifier::new(&content);
/// verifier.update(b"hel").unwrap();
/// verifier.update(b"lo").unwrap();
/// verifier.finish().unwrap();
/// ```
#[derive(Debug)]
pub struct ContentVerifier {
    size: u64,
    hash: Hash,
    chunks: Vec<ChunkRef>,
    seen: u64,
    whole: Hasher,
    /// Index of the chunk being received and how much of it has arrived.
    index: usize,
    in_chunk: u64,
    chunk: Hasher,
}

impl ContentVerifier {
    /// A verifier for the bytes of `content`.
    pub fn new(content: &Content) -> Self {
        let chunks = match &content.layout {
            Layout::Inline(_) => Vec::new(),
            Layout::Chunks(chunks) => chunks.clone(),
        };
        Self {
            size: content.size,
            hash: content.hash,
            chunks,
            seen: 0,
            whole: Hasher::new(),
            index: 0,
            in_chunk: 0,
            chunk: Hasher::new(),
        }
    }

    /// Checks the next bytes of the file.
    pub fn update(&mut self, mut data: &[u8]) -> Result<(), VerifyError> {
        let new_total = self.seen + data.len() as u64;
        if new_total > self.size {
            return Err(VerifyError::TooLong { size: self.size });
        }
        self.whole.update(data);
        self.seen = new_total;
        while !data.is_empty() {
            let Some(expected) = self.chunks.get(self.index) else {
                // Inline content: only the whole-file hash applies.
                return Ok(());
            };
            let take = ((expected.size - self.in_chunk) as usize).min(data.len());
            self.chunk.update(&data[..take]);
            self.in_chunk += take as u64;
            data = &data[take..];
            if self.in_chunk == expected.size {
                if self.chunk.finalize() != expected.hash {
                    return Err(VerifyError::ChunkHash { index: self.index });
                }
                self.index += 1;
                self.in_chunk = 0;
                self.chunk = Hasher::new();
            }
        }
        Ok(())
    }

    /// Checks that the whole file arrived and matches the content hash.
    pub fn finish(self) -> Result<(), VerifyError> {
        if self.seen != self.size {
            return Err(VerifyError::TooShort {
                size: self.size,
                received: self.seen,
            });
        }
        if self.whole.finalize() != self.hash {
            return Err(VerifyError::ContentHash);
        }
        Ok(())
    }
}

/// Bytes that don't match their stored [`Content`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VerifyError {
    /// A chunk's bytes don't match its hash.
    ChunkHash { index: usize },
    /// The whole file doesn't match the content hash.
    ContentHash,
    /// More bytes arrived than the content holds.
    TooLong { size: u64 },
    /// Fewer bytes arrived than the content holds.
    TooShort { size: u64, received: u64 },
}

impl fmt::Display for VerifyError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::ChunkHash { index } => write!(f, "chunk {index} does not match its hash"),
            Self::ContentHash => f.write_str("content does not match its hash"),
            Self::TooLong { size } => write!(f, "content is longer than {size} bytes"),
            Self::TooShort { size, received } => {
                write!(f, "content ended after {received} of {size} bytes")
            }
        }
    }
}

impl std::error::Error for VerifyError {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scan;
    use crate::testdata::random_bytes;

    fn verify_in_pieces(content: &Content, data: &[u8], piece: usize) -> Result<(), VerifyError> {
        let mut verifier = ContentVerifier::new(content);
        for part in data.chunks(piece) {
            verifier.update(part)?;
        }
        verifier.finish()
    }

    #[test]
    fn accepts_the_original_bytes() {
        let data = random_bytes(20, 6 * 1024 * 1024 + 11);
        let content = scan(&data[..]).unwrap();
        for piece in [1 << 20, 65_537, data.len()] {
            verify_in_pieces(&content, &data, piece).unwrap();
        }
        let small = Content::inline(b"hello".to_vec());
        verify_in_pieces(&small, b"hello", 2).unwrap();
        verify_in_pieces(&Content::empty(), b"", 1).unwrap();
    }

    #[test]
    fn rejects_changed_bytes() {
        let data = random_bytes(21, 6 * 1024 * 1024);
        let content = scan(&data[..]).unwrap();
        let mut changed = data.clone();
        let second_chunk_start = match &content.layout {
            Layout::Chunks(chunks) => chunks[0].size as usize,
            Layout::Inline(_) => unreachable!(),
        };
        changed[second_chunk_start + 10] ^= 1;
        assert_eq!(
            verify_in_pieces(&content, &changed, 100_000),
            Err(VerifyError::ChunkHash { index: 1 })
        );
        assert_eq!(
            verify_in_pieces(&content, &data[..data.len() - 1], 100_000),
            Err(VerifyError::TooShort {
                size: data.len() as u64,
                received: data.len() as u64 - 1
            })
        );
        let mut longer = data.clone();
        longer.push(0);
        assert!(matches!(
            verify_in_pieces(&content, &longer, 100_000),
            Err(VerifyError::TooLong { .. })
        ));
        let small = Content::inline(b"hello".to_vec());
        assert_eq!(
            verify_in_pieces(&small, b"hellp", 5),
            Err(VerifyError::ContentHash)
        );
    }
}
