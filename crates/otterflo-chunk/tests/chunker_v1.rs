//! Chunker "v1" is a wire format: every client must cut the same file at the same places, today
//! and after any dependency upgrade. These tests pin it.

use std::collections::HashSet;

use otterflo_chunk::{CHUNKER, Chunker, Hash, Layout, ReadChunker, scan};

/// Deterministic pseudo-random bytes (SplitMix64).
fn random_bytes(seed: u64, len: usize) -> Vec<u8> {
    let mut state = seed;
    let mut out = Vec::with_capacity(len + 8);
    while out.len() < len {
        state = state.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = state;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        out.extend_from_slice(&(z ^ (z >> 31)).to_le_bytes());
    }
    out.truncate(len);
    out
}

fn chunk_sizes(data: &[u8]) -> Vec<u64> {
    match scan(data).unwrap().layout {
        Layout::Chunks(chunks) => chunks.iter().map(|c| c.size).collect(),
        Layout::Inline(_) => Vec::new(),
    }
}

fn chunk_hashes(data: &[u8]) -> Vec<Hash> {
    ReadChunker::new(data).map(|c| c.unwrap().hash).collect()
}

#[test]
fn chunker_id() {
    assert_eq!(CHUNKER, "v1");
}

#[test]
fn golden_boundaries() {
    let data = random_bytes(0x07_7e_7f_10, 16 * 1024 * 1024);
    let content = scan(&data[..]).unwrap();
    let sizes = chunk_sizes(&data);
    let hashes = chunk_hashes(&data);
    println!(
        "sizes: {sizes:?}\nfirst: {}\nlast: {}\ncontent: {}",
        hashes[0],
        hashes[hashes.len() - 1],
        content.hash
    );
    assert_eq!(sizes, GOLDEN_SIZES);
    assert_eq!(hashes[0].to_hex(), GOLDEN_FIRST_CHUNK);
    assert_eq!(hashes[hashes.len() - 1].to_hex(), GOLDEN_LAST_CHUNK);
    assert_eq!(content.hash.to_hex(), GOLDEN_CONTENT);
}

// Recorded with fastcdc 5.0.0. If an upgrade changes these, chunks from older clients stop
// deduplicating against new ones: keep the old behaviour, or introduce chunker "v2".
const GOLDEN_SIZES: &[u64] = &[
    1776137, 459686, 648223, 571179, 1238917, 317761, 1553630, 1175984, 1619261, 1076401, 655371,
    823269, 1075709, 857004, 1174966, 756183, 947396, 50139,
];
const GOLDEN_FIRST_CHUNK: &str = "b8182ba854997ea78700341f84e5595fc3c8ba21fa3f110d4d3cc0aeafd031b5";
const GOLDEN_LAST_CHUNK: &str = "9b6586ef16fedf04931745bb7aeee380fb9640a5ba70db754ab4ed904b8ed123";
const GOLDEN_CONTENT: &str = "43272bf72945406c7850e47304f29ae9a19c3ff1dca4b01f808dd6ab3a893edd";

#[test]
fn deterministic() {
    let data = random_bytes(42, 12 * 1024 * 1024);
    let first = scan(&data[..]).unwrap();
    let second = scan(&data[..]).unwrap();
    assert_eq!(first, second);

    // Pushing the same bytes in different pieces gives the same chunks.
    let mut chunker = Chunker::new();
    let mut hashes = Vec::new();
    for piece in data.chunks(333_333) {
        chunker.push(piece);
        while let Some(chunk) = chunker.next_chunk() {
            hashes.push(chunk.hash);
        }
    }
    chunker.end();
    while let Some(chunk) = chunker.next_chunk() {
        hashes.push(chunk.hash);
    }
    assert_eq!(chunker.finish(), first);
    assert_eq!(hashes, chunk_hashes(&data));
}

/// Inserting bytes near the start of a file changes the chunks around the edit only, so a
/// small edit to a large file uploads one or two chunks again, not the whole file.
#[test]
fn boundaries_are_stable_under_insertions() {
    let original = random_bytes(99, 32 * 1024 * 1024);
    let before = chunk_hashes(&original);

    for (at, insert_len) in [(1_000, 1), (1_000, 100), (300_000, 7_000), (2_000_000, 50)] {
        let mut edited = original.clone();
        let insert = random_bytes(at as u64, insert_len);
        edited.splice(at..at, insert);
        let after = chunk_hashes(&edited);

        let old: HashSet<_> = before.iter().collect();
        let shared = after.iter().filter(|h| old.contains(h)).count();
        assert!(
            shared + 2 >= before.len(),
            "insert of {insert_len} at {at}: only {shared} of {} chunks unchanged",
            before.len()
        );
        // The chunks after the edit are the same chunks, at shifted offsets.
        assert_eq!(after.last(), before.last());
    }
}

#[test]
fn deleting_bytes_is_local_too() {
    let original = random_bytes(5, 24 * 1024 * 1024);
    let before = chunk_hashes(&original);
    let mut edited = original.clone();
    edited.drain(5_000_000..5_000_100);
    let after = chunk_hashes(&edited);
    let old: HashSet<_> = before.iter().collect();
    let shared = after.iter().filter(|h| old.contains(h)).count();
    assert!(shared + 2 >= before.len(), "{shared} of {}", before.len());
}
