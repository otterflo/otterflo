use std::io::{self, Read};

use fastcdc::v2020::{self, Normalization};

use crate::manifest::{ChunkRef, Content, Layout};
use crate::{AVG_CHUNK_SIZE, Hash, Hasher, INLINE_MAX, MAX_CHUNK_SIZE, MIN_CHUNK_SIZE};

/// One chunk of a file, with its bytes.
#[derive(Clone, PartialEq, Eq)]
pub struct Chunk {
    /// Where the chunk starts in the file.
    pub offset: u64,
    /// BLAKE3 of `data`.
    pub hash: Hash,
    /// The chunk's bytes.
    pub data: Vec<u8>,
}

impl Chunk {
    /// The chunk's length in bytes.
    pub fn size(&self) -> u64 {
        self.data.len() as u64
    }

    /// The chunk's hash and size, as sent to `POST /v1/uploads` and `POST /v1/commit`.
    pub fn to_ref(&self) -> ChunkRef {
        ChunkRef {
            hash: self.hash,
            size: self.size(),
        }
    }
}

impl std::fmt::Debug for Chunk {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Chunk")
            .field("offset", &self.offset)
            .field("size", &self.data.len())
            .field("hash", &self.hash)
            .finish()
    }
}

/// Splits one file into chunks with chunker "v1", as its bytes arrive.
///
/// Push bytes in pieces of any size with [`push`](Self::push), take finished chunks out with
/// [`next_chunk`](Self::next_chunk), call [`end`](Self::end) after the last byte, drain the
/// remaining chunks, then call [`finish`](Self::finish) for the file's [`Content`].
///
/// A chunk's end is only known once [`MAX_CHUNK_SIZE`] bytes past its start have arrived (or the
/// file has ended), so the chunker buffers up to that much. Files of [`INLINE_MAX`] bytes or
/// less produce no chunks: [`finish`](Self::finish) returns their bytes inline.
///
/// ```
/// use otterflo_chunk::{Chunker, Layout};
///
/// let mut chunker = Chunker::new();
/// let mut stored = Vec::new();
/// for piece in [&b"hello "[..], &b"world"[..]] {
///     chunker.push(piece);
///     while let Some(chunk) = chunker.next_chunk() {
///         stored.push(chunk);
///     }
/// }
/// chunker.end();
/// while let Some(chunk) = chunker.next_chunk() {
///     stored.push(chunk);
/// }
/// let content = chunker.finish();
/// assert_eq!(content.size, 11);
/// assert_eq!(content.layout, Layout::Inline(b"hello world".to_vec()));
/// assert!(stored.is_empty());
/// ```
#[derive(Debug)]
pub struct Chunker {
    /// Bytes received but not yet emitted. `pending[start..]` is live.
    pending: Vec<u8>,
    start: usize,
    /// File offset of `pending[start]`.
    offset: u64,
    size: u64,
    hasher: Hasher,
    ended: bool,
    chunks: Vec<ChunkRef>,
    mask_s: u64,
    mask_l: u64,
}

impl Default for Chunker {
    fn default() -> Self {
        Self::new()
    }
}

impl Chunker {
    /// A chunker for a new file.
    pub fn new() -> Self {
        let (mask_s, mask_l) = v2020::select_masks(AVG_CHUNK_SIZE, Normalization::Level1);
        Self {
            pending: Vec::new(),
            start: 0,
            offset: 0,
            size: 0,
            hasher: Hasher::new(),
            ended: false,
            chunks: Vec::new(),
            mask_s,
            mask_l,
        }
    }

    /// Adds the next bytes of the file.
    ///
    /// # Panics
    ///
    /// If called after [`end`](Self::end).
    pub fn push(&mut self, data: &[u8]) {
        assert!(!self.ended, "Chunker::push after Chunker::end");
        if data.is_empty() {
            return;
        }
        self.hasher.update(data);
        self.size += data.len() as u64;
        // Drop emitted bytes once they are at least half the buffer, so copying stays amortised.
        if self.start > 0 && self.start >= self.pending.len() / 2 {
            self.pending.drain(..self.start);
            self.start = 0;
        }
        self.pending.extend_from_slice(data);
    }

    /// Marks the end of the file.
    pub fn end(&mut self) {
        self.ended = true;
    }

    /// Whether [`end`](Self::end) has been called.
    pub fn is_ended(&self) -> bool {
        self.ended
    }

    /// Bytes pushed so far.
    pub fn size(&self) -> u64 {
        self.size
    }

    /// The next chunk whose end is known, if any.
    pub fn next_chunk(&mut self) -> Option<Chunk> {
        let live = self.pending.len() - self.start;
        if live == 0 || (!self.ended && live < MAX_CHUNK_SIZE) {
            return None;
        }
        if self.ended && self.size <= INLINE_MAX as u64 {
            // Stored inline: `finish` returns the bytes.
            return None;
        }
        let (_, cut) = v2020::cut(
            &self.pending[self.start..],
            MIN_CHUNK_SIZE,
            AVG_CHUNK_SIZE,
            MAX_CHUNK_SIZE,
            self.mask_s,
            self.mask_l,
            self.mask_s << 1,
            self.mask_l << 1,
        );
        debug_assert!(cut > 0 && cut <= MAX_CHUNK_SIZE);
        let data = self.pending[self.start..self.start + cut].to_vec();
        let chunk = Chunk {
            offset: self.offset,
            hash: Hash::of(&data),
            data,
        };
        self.start += cut;
        self.offset += cut as u64;
        self.chunks.push(chunk.to_ref());
        Some(chunk)
    }

    /// How the file is stored: its size, content hash, and inline bytes or chunk list.
    ///
    /// Ends the file if [`end`](Self::end) was not called. Chunks not yet taken with
    /// [`next_chunk`](Self::next_chunk) are still listed, but their bytes are dropped.
    pub fn finish(mut self) -> Content {
        self.end();
        let layout = if self.size <= INLINE_MAX as u64 {
            Layout::Inline(self.pending.split_off(self.start))
        } else {
            while self.next_chunk().is_some() {}
            Layout::Chunks(self.chunks)
        };
        Content {
            size: self.size,
            hash: self.hasher.finalize(),
            layout,
        }
    }
}

/// Splits everything a [`Read`] yields into chunks, without loading the whole file.
///
/// Iterate to get each [`Chunk`] with its bytes, then call [`finish`](Self::finish) for the
/// file's [`Content`]. Use [`scan`] when only the hashes are needed.
#[derive(Debug)]
pub struct ReadChunker<R> {
    reader: R,
    chunker: Chunker,
    buf: Box<[u8]>,
}

const READ_BUF: usize = 128 * 1024;

impl<R: Read> ReadChunker<R> {
    /// A chunker that reads from `reader`.
    pub fn new(reader: R) -> Self {
        Self {
            reader,
            chunker: Chunker::new(),
            buf: vec![0; READ_BUF].into_boxed_slice(),
        }
    }

    /// The next chunk, reading as much as needed. `None` once the file is split (always `None`
    /// for files stored inline).
    pub fn next_chunk(&mut self) -> io::Result<Option<Chunk>> {
        loop {
            if let Some(chunk) = self.chunker.next_chunk() {
                return Ok(Some(chunk));
            }
            if self.chunker.is_ended() {
                return Ok(None);
            }
            match self.reader.read(&mut self.buf) {
                Ok(0) => self.chunker.end(),
                Ok(n) => self.chunker.push(&self.buf[..n]),
                Err(err) if err.kind() == io::ErrorKind::Interrupted => {}
                Err(err) => return Err(err),
            }
        }
    }

    /// Reads the rest of the file and returns how it is stored.
    pub fn finish(mut self) -> io::Result<Content> {
        while self.next_chunk()?.is_some() {}
        Ok(self.chunker.finish())
    }
}

impl<R: Read> Iterator for ReadChunker<R> {
    type Item = io::Result<Chunk>;

    fn next(&mut self) -> Option<Self::Item> {
        self.next_chunk().transpose()
    }
}

/// Reads a whole file and returns how it is stored (hashes only; chunk bytes are dropped).
pub fn scan<R: Read>(reader: R) -> io::Result<Content> {
    ReadChunker::new(reader).finish()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testdata::random_bytes;

    fn reference_cuts(data: &[u8]) -> Vec<(u64, u64)> {
        v2020::FastCDC::new(data, MIN_CHUNK_SIZE, AVG_CHUNK_SIZE, MAX_CHUNK_SIZE)
            .map(|c| (c.offset as u64, c.length as u64))
            .collect()
    }

    fn push_in_pieces(data: &[u8], mut piece: impl FnMut(usize) -> usize) -> (Vec<Chunk>, Content) {
        let mut chunker = Chunker::new();
        let mut chunks = Vec::new();
        let mut at = 0;
        let mut i = 0;
        while at < data.len() {
            let end = (at + piece(i).max(1)).min(data.len());
            chunker.push(&data[at..end]);
            at = end;
            i += 1;
            while let Some(chunk) = chunker.next_chunk() {
                chunks.push(chunk);
            }
        }
        chunker.end();
        while let Some(chunk) = chunker.next_chunk() {
            chunks.push(chunk);
        }
        (chunks, chunker.finish())
    }

    fn cuts(chunks: &[Chunk]) -> Vec<(u64, u64)> {
        chunks.iter().map(|c| (c.offset, c.size())).collect()
    }

    #[test]
    fn matches_fastcdc_over_the_whole_buffer() {
        let data = random_bytes(1, 13 * 1024 * 1024 + 517);
        let (chunks, content) = push_in_pieces(&data, |_| 64 * 1024);
        assert_eq!(cuts(&chunks), reference_cuts(&data));
        assert_eq!(content.size, data.len() as u64);
        assert_eq!(content.hash, Hash::of(&data));
        let Layout::Chunks(refs) = &content.layout else {
            panic!("expected chunks");
        };
        assert_eq!(refs.len(), chunks.len());
        for (chunk, r) in chunks.iter().zip(refs) {
            assert_eq!(*r, chunk.to_ref());
            assert_eq!(chunk.hash, Hash::of(&chunk.data));
            let start = chunk.offset as usize;
            assert_eq!(chunk.data, &data[start..start + chunk.data.len()]);
        }
    }

    #[test]
    fn piece_sizes_do_not_matter() {
        let data = random_bytes(2, 9 * 1024 * 1024);
        let expected = reference_cuts(&data);
        let mut seed = 7u64;
        let mut random_piece = move |_| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed % 300_000) as usize + 1
        };
        assert_eq!(cuts(&push_in_pieces(&data, |_| 4093).0), expected);
        assert_eq!(
            cuts(&push_in_pieces(&data, |_| MAX_CHUNK_SIZE * 3).0),
            expected
        );
        assert_eq!(cuts(&push_in_pieces(&data, &mut random_piece).0), expected);
        let whole = push_in_pieces(&data, |_| data.len()).0;
        assert_eq!(cuts(&whole), expected);
    }

    #[test]
    fn chunk_sizes_stay_in_bounds() {
        let data = random_bytes(3, 40 * 1024 * 1024);
        let (chunks, _) = push_in_pieces(&data, |_| 1 << 20);
        let (last, rest) = chunks.split_last().unwrap();
        for chunk in rest {
            assert!(chunk.data.len() >= MIN_CHUNK_SIZE, "{chunk:?}");
            assert!(chunk.data.len() <= MAX_CHUNK_SIZE, "{chunk:?}");
        }
        assert!(!last.data.is_empty() && last.data.len() <= MAX_CHUNK_SIZE);
        let mut expected_offset = 0;
        for chunk in &chunks {
            assert_eq!(chunk.offset, expected_offset);
            expected_offset += chunk.size();
        }
        assert_eq!(expected_offset, data.len() as u64);
        // Average lands near the 1 MiB target.
        let avg = data.len() / chunks.len();
        assert!(
            (512 * 1024..2 * 1024 * 1024).contains(&avg),
            "average chunk {avg}"
        );
    }

    #[test]
    fn uniform_data_gives_max_size_chunks() {
        let data = vec![0u8; 10 * 1024 * 1024];
        let (chunks, _) = push_in_pieces(&data, |_| 100_000);
        let sizes: Vec<usize> = chunks.iter().map(|c| c.data.len()).collect();
        assert_eq!(sizes, [MAX_CHUNK_SIZE, MAX_CHUNK_SIZE, 2 * 1024 * 1024]);
        // Identical chunks hash the same, so they are stored once.
        assert_eq!(chunks[0].hash, chunks[1].hash);
    }

    #[test]
    fn inline_threshold() {
        for size in [0, 1, INLINE_MAX - 1, INLINE_MAX] {
            let data = random_bytes(4, size);
            let (chunks, content) = push_in_pieces(&data, |_| 1000);
            assert!(chunks.is_empty());
            assert_eq!(content.layout, Layout::Inline(data.clone()));
            assert_eq!(content.size, size as u64);
            assert_eq!(content.hash, Hash::of(&data));
        }
        for size in [INLINE_MAX + 1, MIN_CHUNK_SIZE, MIN_CHUNK_SIZE + 1] {
            let data = random_bytes(5, size);
            let (chunks, content) = push_in_pieces(&data, |_| 1000);
            assert_eq!(chunks.len(), 1, "size {size}");
            assert_eq!(chunks[0].data, data);
            assert_eq!(content.layout, Layout::Chunks(vec![chunks[0].to_ref()]));
        }
    }

    #[test]
    fn finish_lists_chunks_not_taken() {
        let data = random_bytes(6, 6 * 1024 * 1024);
        let mut chunker = Chunker::new();
        chunker.push(&data);
        let content = chunker.finish();
        let (chunks, expected) = push_in_pieces(&data, |_| 1 << 20);
        assert_eq!(content, expected);
        assert_eq!(
            content.layout,
            Layout::Chunks(chunks.iter().map(Chunk::to_ref).collect())
        );
    }

    /// Hands out at most `step` bytes per read, and sometimes reports `Interrupted`.
    struct Trickle<'a> {
        data: &'a [u8],
        step: usize,
        reads: usize,
    }

    impl Read for Trickle<'_> {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            self.reads += 1;
            if self.reads.is_multiple_of(5) {
                return Err(io::ErrorKind::Interrupted.into());
            }
            let n = self.step.min(buf.len()).min(self.data.len());
            buf[..n].copy_from_slice(&self.data[..n]);
            self.data = &self.data[n..];
            Ok(n)
        }
    }

    #[test]
    fn read_chunker_matches_push() {
        let data = random_bytes(7, 7 * 1024 * 1024 + 3);
        let (pushed, content) = push_in_pieces(&data, |_| 50_000);
        let reader = Trickle {
            data: &data,
            step: 10_007,
            reads: 0,
        };
        let mut read = ReadChunker::new(reader);
        let mut chunks = Vec::new();
        for chunk in read.by_ref() {
            chunks.push(chunk.unwrap());
        }
        assert_eq!(chunks, pushed);
        assert_eq!(read.finish().unwrap(), content);
        assert_eq!(scan(&data[..]).unwrap(), content);
    }

    #[test]
    fn read_errors_are_returned() {
        struct Broken;
        impl Read for Broken {
            fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
                Err(io::Error::other("disk on fire"))
            }
        }
        let err = scan(Broken).unwrap_err();
        assert_eq!(err.to_string(), "disk on fire");
    }
}
