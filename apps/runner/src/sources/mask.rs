//! Masks for masked columns (contracts/data-sources.md, "Column rules"). Each works on a value's
//! text as Postgres prints it, and masking a masked value changes nothing, so the masked views a
//! source's setup script makes (apps/api/src/sources/lib/setup-script.ts, the same rules in SQL)
//! and the runner's own masking agree.

use serde::{Deserialize, Serialize};

/// What every mask puts in place of what it hides.
pub const DOTS: &str = "•••";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mask {
    /// `k•••@acme.example`: the first character, then the domain.
    Email,
    /// `•••42`: the last two digits.
    Phone,
    /// `•••• 4242`: the last four digits.
    Card,
    /// `K•••`: the first character (`•••` for an empty value).
    Name,
    /// `•••`.
    Full,
}

fn digits(value: &str) -> String {
    value.chars().filter(|c| c.is_ascii_digit()).collect()
}

fn last(text: &str, count: usize) -> &str {
    &text[text.len() - count..]
}

impl Mask {
    pub fn apply(self, value: &str) -> String {
        match self {
            Mask::Email => match value.find('@') {
                Some(at) if at > 0 => {
                    let first = value.chars().next().unwrap_or_default();
                    format!("{first}{DOTS}{}", &value[at..])
                }
                _ => DOTS.into(),
            },
            Mask::Phone => {
                let digits = digits(value);
                if digits.len() >= 2 {
                    format!("{DOTS}{}", last(&digits, 2))
                } else {
                    DOTS.into()
                }
            }
            Mask::Card => {
                let digits = digits(value);
                if digits.len() >= 4 {
                    format!("•••• {}", last(&digits, 4))
                } else {
                    DOTS.into()
                }
            }
            // An empty value, or one that is a mask already, is all dots.
            Mask::Name => match value.chars().next() {
                Some(first) if first != '•' => format!("{first}{DOTS}"),
                _ => DOTS.into(),
            },
            Mask::Full => DOTS.into(),
        }
    }

    /// One mask for an output column fed by two (the branches of a UNION ALL).
    pub fn merge(self, other: Mask) -> Mask {
        if self == other { self } else { Mask::Full }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_as_the_contract_shows() {
        assert_eq!(
            Mask::Email.apply("kendall.reed@acme.example"),
            "k•••@acme.example"
        );
        assert_eq!(Mask::Phone.apply("+1 415 555 0142"), "•••42");
        assert_eq!(Mask::Card.apply("4242 4242 4242 4242"), "•••• 4242");
        assert_eq!(Mask::Name.apply("Kendall Reed"), "K•••");
        assert_eq!(Mask::Full.apply("anything at all"), "•••");
    }

    #[test]
    fn hides_what_it_cannot_read() {
        assert_eq!(Mask::Email.apply("no-at-sign"), "•••");
        assert_eq!(Mask::Email.apply("@acme.example"), "•••");
        assert_eq!(Mask::Phone.apply("7"), "•••");
        assert_eq!(Mask::Card.apply("123"), "•••");
        assert_eq!(Mask::Name.apply(""), "•••");
        // The first character is a character, not a byte.
        assert_eq!(Mask::Email.apply("émile@acme.example"), "é•••@acme.example");
        assert_eq!(Mask::Name.apply("Øyvind"), "Ø•••");
    }

    #[test]
    fn masking_a_masked_value_changes_nothing() {
        let values = [
            "kendall.reed@acme.example",
            "+1 (415) 555-0142",
            "4242 4242 4242 4242",
            "Kendall Reed",
            "",
            "x",
            "@",
            "émile@acme.example",
        ];
        for mask in [Mask::Email, Mask::Phone, Mask::Card, Mask::Name, Mask::Full] {
            for value in values {
                let once = mask.apply(value);
                assert_eq!(mask.apply(&once), once, "{mask:?} on {value:?}");
            }
        }
    }

    #[test]
    fn two_masks_of_one_column_become_full() {
        assert_eq!(Mask::Email.merge(Mask::Email), Mask::Email);
        assert_eq!(Mask::Email.merge(Mask::Phone), Mask::Full);
    }
}
