//! Text that Postgres stores: `text` and `jsonb` refuse NUL. Rust strings can't hold a lone UTF-16
//! surrogate (a decoder made it U+FFFD before any rule sees it), so dropping NUL is all
//! `packages/policy/text.js`'s `safeText` leaves to do here.

use std::borrow::Cow;

/// The same text without NUL.
pub fn safe_text(value: &str) -> Cow<'_, str> {
    if value.contains('\0') {
        Cow::Owned(value.replace('\0', ""))
    } else {
        Cow::Borrowed(value)
    }
}

/// `(text, cut)`: `value` without NUL, cut to at most `max` characters with "…" as the last one
/// when something was cut. Only as much of a long text is read as the characters kept take.
pub fn clipped(value: &str, max: usize) -> (Cow<'_, str>, bool) {
    // `max` bytes are at most `max` characters.
    if value.len() <= max && !value.contains('\0') {
        return (Cow::Borrowed(value), false);
    }
    if max == 0 {
        return (Cow::Borrowed(""), value.chars().any(|c| c != '\0'));
    }
    let mut out = String::new();
    // `out`'s length once it held max - 1 characters: where a cut goes.
    let mut before_last = 0;
    for (count, c) in value.chars().filter(|c| *c != '\0').enumerate() {
        if count == max {
            out.truncate(before_last);
            out.push('…');
            return (Cow::Owned(out), true);
        }
        if count + 1 == max {
            before_last = out.len();
        }
        out.push(c);
    }
    (Cow::Owned(out), false)
}

/// At most `max` characters of `value`, without NUL, with "…" as the last one when it was cut.
pub fn clip_text(value: &str, max: usize) -> Cow<'_, str> {
    clipped(value, max).0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drops_nul_and_cuts_by_characters() {
        assert_eq!(safe_text("a\0b"), "ab");
        assert!(matches!(safe_text("ab"), Cow::Borrowed(_)));
        assert_eq!(clipped("abcd", 3), (Cow::Borrowed("ab…"), true));
        assert_eq!(clipped("ab\0c", 3), (Cow::Borrowed("abc"), false));
        assert_eq!(clipped("ab", 1), (Cow::Borrowed("…"), true));
        assert_eq!(
            clipped("\u{1F44B}\u{1F44B}", 2),
            (Cow::Borrowed("\u{1F44B}\u{1F44B}"), false)
        );
        assert_eq!(
            clipped("\u{1F44B}\u{1F44B}x", 2),
            (Cow::Borrowed("\u{1F44B}…"), true)
        );
        assert_eq!(clip_text("anything", 0), "");
        assert_eq!(clip_text("\0\0", 0), "");
    }
}
