//! The encrypted object format (`contracts/object-storage.md`, "The format"): a 16-byte header,
//! then the plaintext in 64 KiB segments, each sealed with AES-256-GCM under the object's own
//! key. The nonce is the segment's index; the additional data is the header, the index and
//! whether the segment is the last, so a changed, cut, reordered or appended object fails to open.

use std::ops::Range;

use aws_lc_rs::aead::{AES_256_GCM, Aad, LessSafeKey, NONCE_LEN, Nonce, UnboundKey};

/// The first four bytes of every encrypted object.
pub const MAGIC: [u8; 4] = *b"OFE1";
pub const HEADER_LEN: usize = 16;
pub const TAG_LEN: usize = 16;
/// Plaintext bytes per segment. The header records it; this release reads only this size.
pub const SEGMENT: usize = 64 * 1024;
/// A whole segment as stored: its ciphertext and its tag.
pub const STORED_SEGMENT: u64 = (SEGMENT + TAG_LEN) as u64;

/// Why an object didn't open.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum FormatError {
    #[error("the object isn't encrypted the way the storage service encrypts (no OFE1 header)")]
    NotEncrypted,
    #[error("an encrypted object can't be {0} bytes long: it was cut short or damaged")]
    BadSize(u64),
    #[error(
        "the object's segments are {0} bytes, which this version of the storage service doesn't read"
    )]
    UnknownSegmentSize(u32),
    #[error(
        "the object was sealed with storage key version {0}, which isn't in STORAGE_ENCRYPTION_KEY_FILE"
    )]
    UnknownVersion(u32),
    #[error(
        "segment {0} didn't open: the object was changed, cut short or reordered, or it was \
         sealed with another storage key"
    )]
    Tampered(u64),
    #[error("bytes {start}..{end} start past the end of the {len}-byte object")]
    PastTheEnd { start: u64, end: u64, len: u64 },
}

/// The header: the key version and the segment size.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Header {
    pub version: u32,
    pub segment: u32,
}

impl Header {
    pub fn new(version: u32) -> Self {
        Self {
            version,
            segment: SEGMENT as u32,
        }
    }

    pub fn to_bytes(self) -> [u8; HEADER_LEN] {
        let mut bytes = [0u8; HEADER_LEN];
        bytes[..4].copy_from_slice(&MAGIC);
        bytes[4..8].copy_from_slice(&self.version.to_be_bytes());
        bytes[8..12].copy_from_slice(&self.segment.to_be_bytes());
        bytes
    }

    pub fn parse(bytes: &[u8]) -> Result<Self, FormatError> {
        let bytes = bytes.get(..HEADER_LEN).ok_or(FormatError::NotEncrypted)?;
        if bytes[..4] != MAGIC || bytes[12..16] != [0; 4] {
            return Err(FormatError::NotEncrypted);
        }
        let version = u32::from_be_bytes(bytes[4..8].try_into().expect("4 bytes"));
        let segment = u32::from_be_bytes(bytes[8..12].try_into().expect("4 bytes"));
        if segment as usize != SEGMENT {
            return Err(FormatError::UnknownSegmentSize(segment));
        }
        Ok(Self { version, segment })
    }
}

/// The AES-256-GCM key that seals one object.
pub struct ObjectKey(LessSafeKey);

impl ObjectKey {
    pub fn new(bytes: &[u8; 32]) -> Self {
        Self(LessSafeKey::new(
            UnboundKey::new(&AES_256_GCM, bytes).expect("a 32-byte AES-256 key"),
        ))
    }
}

/// Segments in an object of `plain_len` bytes: an empty object is one empty segment.
pub fn segments(plain_len: u64) -> u64 {
    plain_len.div_ceil(SEGMENT as u64).max(1)
}

/// The stored size of `plain_len` bytes.
pub fn sealed_len(plain_len: u64) -> u64 {
    HEADER_LEN as u64 + plain_len + TAG_LEN as u64 * segments(plain_len)
}

/// The plaintext size of a stored object of `stored` bytes, or why no object has that size.
pub fn plain_len(stored: u64) -> Result<u64, FormatError> {
    let body = stored
        .checked_sub(HEADER_LEN as u64)
        .filter(|body| *body >= TAG_LEN as u64)
        .ok_or(FormatError::BadSize(stored))?;
    let count = body.div_ceil(STORED_SEGMENT);
    let plain = body - count * TAG_LEN as u64;
    if segments(plain) != count {
        return Err(FormatError::BadSize(stored));
    }
    Ok(plain)
}

fn nonce(index: u64) -> Nonce {
    let mut bytes = [0u8; NONCE_LEN];
    bytes[NONCE_LEN - 8..].copy_from_slice(&index.to_be_bytes());
    Nonce::assume_unique_for_key(bytes)
}

fn aad(header: &Header, index: u64, last: bool) -> [u8; HEADER_LEN + 9] {
    let mut bytes = [0u8; HEADER_LEN + 9];
    bytes[..HEADER_LEN].copy_from_slice(&header.to_bytes());
    bytes[HEADER_LEN..HEADER_LEN + 8].copy_from_slice(&index.to_be_bytes());
    bytes[HEADER_LEN + 8] = u8::from(last);
    bytes
}

/// Seals `plaintext` with `key` under key `version`.
pub fn seal(key: &ObjectKey, version: u32, plaintext: &[u8]) -> Vec<u8> {
    let header = Header::new(version);
    let count = segments(plaintext.len() as u64);
    let mut out = Vec::with_capacity(sealed_len(plaintext.len() as u64) as usize);
    out.extend_from_slice(&header.to_bytes());
    for index in 0..count {
        let start = index as usize * SEGMENT;
        let end = (start + SEGMENT).min(plaintext.len());
        let at = out.len();
        out.extend_from_slice(&plaintext[start..end]);
        let tag = key
            .0
            .seal_in_place_separate_tag(
                nonce(index),
                Aad::from(aad(&header, index, index + 1 == count)),
                &mut out[at..],
            )
            .expect("a segment is far below AES-GCM's limit");
        out.extend_from_slice(tag.as_ref());
    }
    out
}

/// Opens consecutive stored segments, the first being `first` of `count`, in place, and returns
/// their plaintext. `stored` holds whole segments, except that the object's last may be shorter.
fn open_segments(
    key: &ObjectKey,
    header: &Header,
    first: u64,
    count: u64,
    mut stored: Vec<u8>,
) -> Result<Vec<u8>, FormatError> {
    let mut read = 0usize;
    let mut written = 0usize;
    let mut index = first;
    while read < stored.len() {
        if index >= count {
            return Err(FormatError::Tampered(index));
        }
        let len = (stored.len() - read).min(STORED_SEGMENT as usize);
        let last = index + 1 == count;
        if len < TAG_LEN || (!last && len < STORED_SEGMENT as usize) {
            return Err(FormatError::Tampered(index));
        }
        let opened = key
            .0
            .open_in_place(
                nonce(index),
                Aad::from(aad(header, index, last)),
                &mut stored[read..read + len],
            )
            .map_err(|_| FormatError::Tampered(index))?
            .len();
        stored.copy_within(read..read + opened, written);
        written += opened;
        read += len;
        index += 1;
    }
    stored.truncate(written);
    Ok(stored)
}

/// Opens a whole stored object. `key` gives the key for a version, or `None` when the key file
/// doesn't have it.
pub fn open(key: impl Fn(u32) -> Option<ObjectKey>, stored: &[u8]) -> Result<Vec<u8>, FormatError> {
    let header = Header::parse(stored)?;
    let plain = plain_len(stored.len() as u64)?;
    let key = key(header.version).ok_or(FormatError::UnknownVersion(header.version))?;
    open_segments(
        &key,
        &header,
        0,
        segments(plain),
        stored[HEADER_LEN..].to_vec(),
    )
}

/// Which stored bytes hold a plaintext range.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    /// The stored bytes to get. The end may run past the object: the store clips it.
    pub stored: Range<u64>,
    /// The first segment fetched.
    pub first: u64,
}

impl Plan {
    /// The stored bytes for plaintext `range` (not empty): the header when the range starts in
    /// segment 0, and the segments that hold it, no more.
    pub fn bounded(range: &Range<u64>) -> Self {
        let first = range.start / SEGMENT as u64;
        let last = (range.end.max(range.start + 1) - 1) / SEGMENT as u64;
        Self {
            stored: Self::segment_start(first)..HEADER_LEN as u64 + (last + 1) * STORED_SEGMENT,
            first,
        }
    }

    /// The stored bytes for plaintext from `offset` to the end.
    pub fn from_offset(offset: u64) -> Self {
        let first = offset / SEGMENT as u64;
        Self {
            stored: Self::segment_start(first)..u64::MAX,
            first,
        }
    }

    fn segment_start(index: u64) -> u64 {
        if index == 0 {
            0
        } else {
            HEADER_LEN as u64 + index * STORED_SEGMENT
        }
    }

    /// Whether the fetched bytes start with the header.
    pub fn has_header(&self) -> bool {
        self.first == 0
    }
}

/// Opens what `plan` fetched (`fetched`, from an object of `stored_len` bytes) and cuts plaintext
/// `range` from it (its end clipped to the object). `versions` are the key file's, newest first:
/// without the header, the version is the one whose key opens the first segment.
pub fn open_range(
    key: impl Fn(u32) -> Option<ObjectKey>,
    versions: &[u32],
    plan: &Plan,
    stored_len: u64,
    fetched: &[u8],
    range: Range<u64>,
) -> Result<Vec<u8>, FormatError> {
    let plain = plain_len(stored_len)?;
    if range.start >= plain && !(plain == 0 && range.start == 0) {
        return Err(FormatError::PastTheEnd {
            start: range.start,
            end: range.end,
            len: plain,
        });
    }
    let count = segments(plain);
    let (header, key, body) = if plan.has_header() {
        let header = Header::parse(fetched)?;
        let key = key(header.version).ok_or(FormatError::UnknownVersion(header.version))?;
        (header, key, &fetched[HEADER_LEN..])
    } else {
        let first_len = fetched.len().min(STORED_SEGMENT as usize);
        let first = &fetched[..first_len];
        let found = versions.iter().find_map(|&version| {
            let header = Header::new(version);
            let key = key(version)?;
            open_segments(&key, &header, plan.first, count, first.to_vec())
                .ok()
                .map(|_| (header, key))
        });
        let (header, key) = found.ok_or(FormatError::Tampered(plan.first))?;
        (header, key, fetched)
    };
    let opened = open_segments(&key, &header, plan.first, count, body.to_vec())?;
    let base = plan.first * SEGMENT as u64;
    let from = (range.start - base) as usize;
    let to = (range.end.min(plain) - base) as usize;
    if to > opened.len() || from > to {
        return Err(FormatError::Tampered(plan.first));
    }
    Ok(opened[from..to].to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(byte: u8) -> ObjectKey {
        ObjectKey::new(&[byte; 32])
    }

    fn data(len: usize) -> Vec<u8> {
        let mut out = vec![0u8; len];
        blake3::Hasher::new()
            .update(&(len as u64).to_le_bytes())
            .finalize_xof()
            .fill(&mut out);
        out
    }

    /// Opens with key 7, version 1.
    fn one(version: u32) -> Option<ObjectKey> {
        (version == 1).then(|| key(7))
    }

    #[test]
    fn sizes_add_a_header_and_a_tag_per_segment() {
        assert_eq!(segments(0), 1);
        assert_eq!(segments(1), 1);
        assert_eq!(segments(65_536), 1);
        assert_eq!(segments(65_537), 2);
        assert_eq!(sealed_len(0), 32);
        assert_eq!(sealed_len(1), 33);
        assert_eq!(sealed_len(65_536), 65_568);
        assert_eq!(sealed_len(65_537), 65_585);
        // The largest chunk grows by 1,040 bytes; the average one by 272.
        assert_eq!(sealed_len(4 * 1024 * 1024) - 4 * 1024 * 1024, 1_040);
        assert_eq!(sealed_len(1024 * 1024) - 1024 * 1024, 272);
        for plain in [0, 1, 100, 65_535, 65_536, 65_537, 131_072, 131_073, 4 << 20] {
            assert_eq!(plain_len(sealed_len(plain)), Ok(plain), "{plain}");
        }
        // Sizes no object can have.
        for stored in [
            0,
            15,
            16,
            31,
            16 + STORED_SEGMENT + 5,
            16 + STORED_SEGMENT + 16,
        ] {
            assert_eq!(
                plain_len(stored),
                Err(FormatError::BadSize(stored)),
                "{stored}"
            );
        }
    }

    #[test]
    fn round_trips_at_every_edge() {
        for len in [
            0,
            1,
            4096,
            65_535,
            65_536,
            65_537,
            131_072,
            200_000,
            4 << 20,
        ] {
            let plain = data(len);
            let sealed = seal(&key(7), 1, &plain);
            assert_eq!(sealed.len() as u64, sealed_len(len as u64), "{len}");
            assert_eq!(&sealed[..4], b"OFE1");
            assert_eq!(open(one, &sealed).unwrap(), plain, "{len}");
        }
    }

    #[test]
    fn the_same_bytes_always_seal_the_same_way() {
        let plain = data(150_000);
        assert_eq!(seal(&key(7), 1, &plain), seal(&key(7), 1, &plain));
        assert_ne!(seal(&key(7), 1, &plain), seal(&key(8), 1, &plain));
        assert_ne!(seal(&key(7), 1, &plain), seal(&key(7), 2, &plain));
        // No plaintext shows through.
        let sealed = seal(&key(7), 1, &plain);
        assert!(!sealed.windows(32).any(|w| w == &plain[1000..1032]));
    }

    #[test]
    fn the_header_says_the_version_and_segment_size() {
        let sealed = seal(&key(7), 258, b"x");
        assert_eq!(
            &sealed[..16],
            &[b'O', b'F', b'E', b'1', 0, 0, 1, 2, 0, 1, 0, 0, 0, 0, 0, 0]
        );
        assert_eq!(Header::parse(&sealed).unwrap(), Header::new(258));
        assert_eq!(
            Header::parse(b"plain chunk bytes, not encrypted"),
            Err(FormatError::NotEncrypted)
        );
        let mut other = sealed.clone();
        other[9] = 2;
        assert_eq!(
            Header::parse(&other),
            Err(FormatError::UnknownSegmentSize(131_072))
        );
        assert_eq!(
            open(|_| None, &sealed),
            Err(FormatError::UnknownVersion(258))
        );
    }

    #[test]
    fn any_change_is_detected() {
        let plain = data(200_000);
        let sealed = seal(&key(7), 1, &plain);
        // A changed byte anywhere: header, ciphertext, tag, in each segment.
        for at in [
            5,
            12,
            16,
            100,
            65_551,
            65_552,
            65_600,
            131_104,
            sealed.len() - 1,
        ] {
            let mut changed = sealed.clone();
            changed[at] ^= 1;
            assert!(open(one, &changed).is_err(), "byte {at}");
        }
        // Another key, another version's header.
        assert_eq!(
            open(|_| Some(key(8)), &sealed),
            Err(FormatError::Tampered(0))
        );
        let mut relabeled = sealed.clone();
        relabeled[7] = 2;
        assert_eq!(
            open(|_| Some(key(7)), &relabeled),
            Err(FormatError::Tampered(0))
        );
        // Cut at a segment boundary: the new last segment wasn't sealed as the last.
        let cut = &sealed[..HEADER_LEN + 2 * STORED_SEGMENT as usize];
        assert_eq!(open(one, cut), Err(FormatError::Tampered(1)));
        // Cut inside a segment.
        assert!(open(one, &sealed[..sealed.len() - 100]).is_err());
        // Two segments swapped.
        let mut swapped = sealed.clone();
        let (a, b) = (HEADER_LEN, HEADER_LEN + STORED_SEGMENT as usize);
        let first = sealed[a..b].to_vec();
        swapped.copy_within(b..b + STORED_SEGMENT as usize, a);
        swapped[b..b + STORED_SEGMENT as usize].copy_from_slice(&first);
        assert_eq!(open(one, &swapped), Err(FormatError::Tampered(0)));
        // A segment appended.
        let mut longer = sealed.clone();
        longer.extend_from_slice(&sealed[a..b]);
        assert!(open(one, &longer).is_err());
    }

    /// Plaintext `range` of `plain`, read the way the store reads it: only the planned bytes.
    fn read(plain: &[u8], sealed: &[u8], range: Range<u64>, versions: &[u32]) -> Vec<u8> {
        let plan = Plan::bounded(&range);
        let end = plan.stored.end.min(sealed.len() as u64);
        let fetched = &sealed[plan.stored.start as usize..end as usize];
        let opened = open_range(
            |v| {
                (v == 1)
                    .then(|| key(7))
                    .or_else(|| (v == 2).then(|| key(9)))
            },
            versions,
            &plan,
            sealed.len() as u64,
            fetched,
            range.clone(),
        )
        .unwrap();
        assert_eq!(
            opened,
            plain[range.start as usize..(range.end as usize).min(plain.len())],
            "{range:?}"
        );
        fetched.to_vec()
    }

    #[test]
    fn ranges_read_only_their_segments() {
        let plain = data(3 * SEGMENT + 1000);
        let sealed = seal(&key(7), 1, &plain);
        let s = SEGMENT as u64;
        // Within segment 0: the header and segment 0.
        assert_eq!(read(&plain, &sealed, 0..1, &[1]).len(), 16 + 65_552);
        assert_eq!(read(&plain, &sealed, 1000..5096, &[1]).len(), 16 + 65_552);
        // The last byte of segment 0 and the first of segment 1.
        assert_eq!(
            read(&plain, &sealed, s - 1..s + 1, &[1]).len(),
            16 + 2 * 65_552
        );
        // Exactly segment 1, without the header.
        assert_eq!(read(&plain, &sealed, s..2 * s, &[1]).len(), 65_552);
        // 4 KiB inside segment 2: one segment, 16 times the range.
        assert_eq!(
            read(&plain, &sealed, 2 * s + 100..2 * s + 4196, &[2, 1]).len(),
            65_552
        );
        // 4 KiB across the boundary of segments 1 and 2: two segments.
        assert_eq!(
            read(&plain, &sealed, 2 * s - 2048..2 * s + 2048, &[1]).len(),
            2 * 65_552
        );
        // Into the short last segment, and past the end (clipped).
        let total = plain.len() as u64;
        assert_eq!(
            read(&plain, &sealed, total - 1..total, &[1]).len(),
            1000 + 16
        );
        assert_eq!(read(&plain, &sealed, 3 * s..total + 500, &[1]).len(), 1016);
        assert_eq!(read(&plain, &sealed, 10..total, &[1]).len(), sealed.len());
    }

    #[test]
    fn a_range_without_the_header_finds_its_version() {
        let plain = data(2 * SEGMENT + 10);
        let sealed = seal(&key(9), 2, &plain);
        // Newest first, or not: the right key is found either way.
        read(
            &plain,
            &sealed,
            SEGMENT as u64 + 5..SEGMENT as u64 + 50,
            &[2, 1],
        );
        read(
            &plain,
            &sealed,
            SEGMENT as u64 + 5..SEGMENT as u64 + 50,
            &[1, 2],
        );
        let plan = Plan::bounded(&(SEGMENT as u64..SEGMENT as u64 + 1));
        let fetched = &sealed[plan.stored.start as usize..];
        let err = open_range(
            |_| Some(key(1)),
            &[1],
            &plan,
            sealed.len() as u64,
            fetched,
            SEGMENT as u64..SEGMENT as u64 + 1,
        )
        .unwrap_err();
        assert_eq!(err, FormatError::Tampered(1));
    }

    #[test]
    fn a_range_past_the_end_is_refused() {
        let sealed = seal(&key(7), 1, &data(100));
        let plan = Plan::bounded(&(100..200));
        let err = open_range(one, &[1], &plan, sealed.len() as u64, &sealed, 100..200);
        assert_eq!(
            err,
            Err(FormatError::PastTheEnd {
                start: 100,
                end: 200,
                len: 100
            })
        );
        let plan = Plan::from_offset(5);
        assert_eq!(plan.stored.start, 0);
        let opened = open_range(one, &[1], &plan, sealed.len() as u64, &sealed, 5..u64::MAX);
        assert_eq!(opened.unwrap(), data(100)[5..]);
    }
}
