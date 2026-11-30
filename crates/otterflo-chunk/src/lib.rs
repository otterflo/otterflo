//! Content-defined chunking, hashing and the version manifest format for Otterflo.
//!
//! Every Otterflo client (desktop sync engine, mobile core, CLI) and the storage service use
//! this crate, so a file splits into the same chunks wherever it is chunked. The rules are in
//! `contracts/storage-api.yaml`:
//!
//! - Hashes are BLAKE3, written as 64 lowercase hex characters ([`Hash`]).
//! - Content of [`INLINE_MAX`] (64 KiB) or less is stored inline with the version.
//! - Larger content is split with chunker [`CHUNKER`] (`"v1"`): FastCDC 2020 with the default
//!   gear table (seed 0), normalization level 1, and chunk sizes from [`MIN_CHUNK_SIZE`]
//!   (256 KiB) through [`AVG_CHUNK_SIZE`] (1 MiB) to [`MAX_CHUNK_SIZE`] (4 MiB).
//!
//! The chunker is incremental: push bytes into a [`Chunker`] as they arrive (no I/O, no async
//! runtime), or wrap any [`std::io::Read`] in a [`ReadChunker`]. Neither holds more than about
//! one maximum-size chunk in memory. [`Manifest`] describes how a stored version is laid out,
//! and [`ContentVerifier`] checks downloaded bytes against it.
//!
//! The crate is synchronous and has no runtime dependencies beyond `blake3` and `fastcdc`, so it
//! can be built for desktop, mobile (UniFFI) and WebAssembly. Enable the `serde` feature for the
//! JSON wire format.

mod chunker;
mod hash;
mod manifest;
#[cfg(test)]
mod testdata;
mod verify;

pub use chunker::{Chunk, Chunker, ReadChunker, scan};
pub use hash::{Hash, Hasher, ParseHashError, hash};
pub use manifest::{ChunkRef, Content, Layout, Manifest, ManifestChunk, ManifestError};
pub use verify::{ContentVerifier, VerifyError};

/// Identifier of the chunking rules this crate implements. Stored with every chunked version.
pub const CHUNKER: &str = "v1";

/// Smallest chunk, except for the last chunk of a file.
pub const MIN_CHUNK_SIZE: usize = 256 * 1024;

/// Target average chunk size.
pub const AVG_CHUNK_SIZE: usize = 1024 * 1024;

/// Largest chunk.
pub const MAX_CHUNK_SIZE: usize = 4 * 1024 * 1024;

/// Content of this many bytes or fewer is stored inline instead of in chunks.
pub const INLINE_MAX: usize = 64 * 1024;

/// Whether content of `size` bytes is stored inline.
pub const fn is_inline_size(size: u64) -> bool {
    size <= INLINE_MAX as u64
}
