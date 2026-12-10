//! Files sent as base64 (`contentBase64`), read two ways, as `packages/policy/base64.js` reads
//! them: strictly, as write_file reads them, for what a card shows (`base64_size`); and loosely,
//! any letter of either alphabet, for credentials, so no decoder finds text the check missed
//! (`loose_base64_bytes`).

/// A letter of standard base64: A–Z, a–z, 0–9, + and /.
fn is_base64_char(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'+' || byte == b'/'
}

/// How many bytes `value` stands for when it is standard base64 (A–Z, a–z, 0–9, + and /; spaces,
/// line breaks and NUL anywhere; at most two `=` and only at the end; a multiple of four letters
/// with them), else None. The rule write_file checks (apps/api/src/mcp/lib/file-bytes.ts), with
/// NUL read as a space: it is dropped from every string before it is stored, so a file reads the
/// same before and after that.
pub fn base64_size(value: &str) -> Option<usize> {
    let mut count = 0usize;
    let mut padding = 0usize;
    for byte in value.bytes() {
        match byte {
            b' ' | b'\n' | b'\r' | b'\t' | 0 => continue,
            b'=' => {
                padding += 1;
                if padding > 2 {
                    return None;
                }
            }
            _ if padding > 0 || !is_base64_char(byte) => return None,
            _ => {}
        }
        count += 1;
    }
    count.is_multiple_of(4).then(|| count / 4 * 3 - padding)
}

/// A letter's six bits in either alphabet (`+` and `-`, `/` and `_`).
fn six_bits(byte: u8) -> Option<u32> {
    match byte {
        b'A'..=b'Z' => Some(u32::from(byte - b'A')),
        b'a'..=b'z' => Some(u32::from(byte - b'a') + 26),
        b'0'..=b'9' => Some(u32::from(byte - b'0') + 52),
        b'+' | b'-' => Some(62),
        b'/' | b'_' => Some(63),
        _ => None,
    }
}

/// The bytes `value` holds read as loosely as any decoder might: every letter of either base64
/// alphabet in turn, anything else (spaces, other characters) skipped, and the bits left at the
/// end dropped. `=` is skipped too, or, with `restart_at_padding`, ends a run of bytes as decoders
/// that read padded pieces one after another do (`QQ==` then the next piece): the bits left are
/// dropped and the next letter starts a new byte. Both read standard base64 (`base64_size`) as its
/// bytes.
pub fn loose_base64_bytes(value: &str, restart_at_padding: bool) -> Vec<u8> {
    let mut out = Vec::with_capacity(value.len() / 4 * 3 + 3);
    let mut held = 0u32;
    let mut bits = 0u32;
    for byte in value.bytes() {
        if byte == b'=' && restart_at_padding {
            held = 0;
            bits = 0;
            continue;
        }
        let Some(six) = six_bits(byte) else {
            continue;
        };
        held = ((held << 6) | six) & 0xfff;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((held >> bits) & 0xff) as u8);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_standard_base64_strictly_and_any_letters_loosely() {
        assert_eq!(base64_size("IyBO\nb3Rl cwo="), Some(8));
        assert_eq!(base64_size("aGVs\0bG8="), Some(5));
        assert_eq!(base64_size(""), Some(0));
        for bad in [
            "AA=A",
            "A===",
            "AAA",
            "not base64!",
            "c2stYW50LWFwaTAzLT4_Pj8",
        ] {
            assert_eq!(base64_size(bad), None, "{bad}");
        }
        assert_eq!(loose_base64_bytes("IyBO\nb3Rl cwo=", false), b"# Notes\n");
        assert_eq!(loose_base64_bytes("QR==", false), b"A");
        assert_eq!(
            loose_base64_bytes("c2st!YW50LWFwaTAzLWFiYw==", false),
            b"sk-ant-api03-abc"
        );
        assert_eq!(
            loose_base64_bytes("c2stYW50LWFwaTAzLT4_Pj8", false),
            b"sk-ant-api03->?>?"
        );
        // A padded piece, then another: read on in step, or from the next letter.
        let pieces = "QQ==c2stYW50LWFwaTAzLWFiYw==";
        assert_ne!(loose_base64_bytes(pieces, false), b"Ask-ant-api03-abc");
        assert_eq!(loose_base64_bytes(pieces, true), b"Ask-ant-api03-abc");
    }
}
