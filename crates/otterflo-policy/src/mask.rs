//! Values replaced with their names in text that leaves a run: `[secret: NAME]`. The runner masks
//! a run's secrets with it (contracts/secrets.md), and the desktop app what is in a repo's private
//! files (contracts/desktop.md, "Private files").

use std::borrow::Cow;
use std::collections::HashSet;
use std::fmt;

use serde_json::Value;

/// The shortest value that is masked: a shorter one would hide ordinary words with it.
pub const MIN_VALUE_CHARS: usize = 8;

/// Replaces values with `[secret: NAME]`.
#[derive(Clone, Default)]
pub struct Mask {
    /// (what to find, what it becomes), longest first.
    patterns: Vec<(String, String)>,
}

impl fmt::Debug for Mask {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Mask({} patterns)", self.patterns.len())
    }
}

impl Mask {
    /// A mask for (name, value) pairs: each value, and its JSON-escaped form when that differs.
    pub fn new<'a>(values: impl IntoIterator<Item = (&'a str, &'a str)>) -> Mask {
        let mut patterns: Vec<(String, String)> = Vec::new();
        let mut seen = HashSet::new();
        for (name, value) in values {
            let replacement = format!("[secret: {name}]");
            let escaped = serde_json::to_string(value)
                .ok()
                .and_then(|quoted| Some(quoted.get(1..quoted.len().checked_sub(1)?)?.to_string()))
                .unwrap_or_default();
            for pattern in [value.to_string(), escaped] {
                if !pattern.is_empty() && seen.insert(pattern.clone()) {
                    patterns.push((pattern, replacement.clone()));
                }
            }
        }
        patterns.sort_by_key(|(pattern, _)| std::cmp::Reverse(pattern.len()));
        Mask { patterns }
    }

    pub fn is_empty(&self) -> bool {
        self.patterns.is_empty()
    }

    /// Every value in `text`, in order, as (name, value).
    pub fn all_in<'a>(&'a self, text: &str) -> Vec<(&'a str, &'a str)> {
        let mut found = Vec::new();
        let mut from = 0;
        while let Some((start, len, replacement)) = self.next_match(&text[from..]) {
            let matched = &text[from + start..from + start + len];
            if let Some((value, _)) = self.patterns.iter().find(|(pattern, _)| pattern == matched) {
                found.push((name_in(replacement), value.as_str()));
            }
            from += start + len;
        }
        found
    }

    /// The name of the first value that a string in `value` holds, object keys included.
    pub fn named_in(&self, value: &Value) -> Option<String> {
        if self.patterns.is_empty() {
            return None;
        }
        let of = |text: &str| {
            self.next_match(text)
                .map(|(_, _, replacement)| name_in(replacement).to_string())
        };
        match value {
            Value::String(text) => of(text),
            Value::Array(items) => items.iter().find_map(|item| self.named_in(item)),
            Value::Object(map) => map
                .iter()
                .find_map(|(key, item)| of(key).or_else(|| self.named_in(item))),
            _ => None,
        }
    }

    /// The earliest value in `text` (the longest where two start together): its start, length
    /// and replacement.
    fn next_match(&self, text: &str) -> Option<(usize, usize, &str)> {
        let mut best: Option<(usize, usize, &str)> = None;
        for (pattern, replacement) in &self.patterns {
            if let Some(start) = text.find(pattern.as_str())
                && best
                    .is_none_or(|(at, len, _)| start < at || (start == at && pattern.len() > len))
            {
                best = Some((start, pattern.len(), replacement));
            }
        }
        best
    }

    /// `text` with every value replaced; borrowed when it holds none.
    pub fn text<'a>(&self, text: &'a str) -> Cow<'a, str> {
        if self.next_match(text).is_none() {
            return Cow::Borrowed(text);
        }
        let mut out = String::with_capacity(text.len());
        let mut rest = text;
        while let Some((start, len, replacement)) = self.next_match(rest) {
            out.push_str(&rest[..start]);
            out.push_str(replacement);
            rest = &rest[start + len..];
        }
        out.push_str(rest);
        Cow::Owned(out)
    }

    /// Every string in `value` masked, object keys included.
    pub fn value(&self, value: &mut Value) {
        if self.patterns.is_empty() {
            return;
        }
        match value {
            Value::String(text) => {
                if let Cow::Owned(masked) = self.text(text) {
                    *text = masked;
                }
            }
            Value::Array(items) => items.iter_mut().for_each(|item| self.value(item)),
            Value::Object(map) => {
                if map.keys().any(|key| self.next_match(key).is_some()) {
                    for (key, mut item) in std::mem::take(map) {
                        self.value(&mut item);
                        map.insert(self.text(&key).into_owned(), item);
                    }
                } else {
                    map.values_mut().for_each(|item| self.value(item));
                }
            }
            _ => {}
        }
    }

    /// Where the end of streamed `text` that could still turn out to be a value starts, so it
    /// waits for the next piece: `text.len()` when nothing needs to wait. The text before it is
    /// final, and masking it alone masks it as masking the whole would.
    pub fn hold_back(&self, text: &str) -> usize {
        if self.patterns.is_empty() {
            return text.len();
        }
        // Whole values are masked where they are: only what follows the last one can wait.
        let mut from = 0;
        while let Some((start, len, _)) = self.next_match(&text[from..]) {
            from += start + len;
        }
        for (i, _) in text[from..].char_indices() {
            let tail = &text[from + i..];
            let first = tail.as_bytes()[0];
            if self.patterns.iter().any(|(pattern, _)| {
                pattern.len() > tail.len()
                    && pattern.as_bytes()[0] == first
                    && pattern.starts_with(tail)
            }) {
                return from + i;
            }
        }
        text.len()
    }
}

/// `NAME` in `[secret: NAME]`.
fn name_in(replacement: &str) -> &str {
    replacement
        .strip_prefix("[secret: ")
        .and_then(|rest| rest.strip_suffix(']'))
        .unwrap_or(replacement)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const STRIPE: &str = "sk_test_51Hx9QzAcmeExampleKey";
    const SENDGRID: &str = "SG.acme-example.9f8e7d6c5b4a";

    fn mask() -> Mask {
        Mask::new([
            ("STRIPE_SECRET_KEY", STRIPE),
            ("SENDGRID_API_KEY", SENDGRID),
        ])
    }

    #[test]
    fn masks_every_value_longest_first_and_its_json_escaped_form() {
        let mask = mask();
        assert_eq!(
            mask.text(&format!("key={STRIPE} and {SENDGRID}, {STRIPE}.")),
            "key=[secret: STRIPE_SECRET_KEY] and [secret: SENDGRID_API_KEY], [secret: STRIPE_SECRET_KEY]."
        );
        // Text without a value is borrowed as it is.
        assert!(matches!(
            mask.text("nothing here"),
            Cow::Borrowed("nothing here")
        ));
        // A value that holds another is masked as the longer one.
        let nested = Mask::new([("SHORT", "abcdefgh"), ("LONG", "abcdefgh-ijklmnop")]);
        assert_eq!(
            nested.text("x abcdefgh-ijklmnop y abcdefgh"),
            "x [secret: LONG] y [secret: SHORT]"
        );
        // A value with quotes, backslashes or line breaks, as JSON writes it inside a string.
        let pem = "-----BEGIN KEY-----\nMIIB\"q\\x\n-----END KEY-----";
        let quoted = Mask::new([("DEPLOY_KEY", pem)]);
        let escaped = serde_json::to_string(pem).unwrap();
        assert_eq!(
            quoted.text(&format!("raw {pem} json {escaped}")),
            "raw [secret: DEPLOY_KEY] json \"[secret: DEPLOY_KEY]\""
        );
        assert!(!format!("{quoted:?}").contains("BEGIN"));
    }

    #[test]
    fn masks_every_string_in_an_event_and_its_keys() {
        let mask = mask();
        let mut data = json!({
            "stepId": "s1",
            "title": format!("Run curl -u {STRIPE}:"),
            "input": { "command": format!("export K={SENDGRID}"), "args": [STRIPE, 3, null], STRIPE: true },
        });
        mask.value(&mut data);
        assert_eq!(
            data,
            json!({
                "stepId": "s1",
                "title": "Run curl -u [secret: STRIPE_SECRET_KEY]:",
                "input": {
                    "command": "export K=[secret: SENDGRID_API_KEY]",
                    "args": ["[secret: STRIPE_SECRET_KEY]", 3, null],
                    "[secret: STRIPE_SECRET_KEY]": true,
                },
            })
        );
        // No secrets: nothing changes.
        let mut same = json!({ "text": STRIPE });
        Mask::default().value(&mut same);
        assert_eq!(same, json!({ "text": STRIPE }));
    }

    #[test]
    fn holds_back_only_what_could_still_become_a_value() {
        let mask = mask();
        // The start of a value waits; so does a single first character.
        assert_eq!(mask.hold_back("the key is sk_test_51"), "the key is ".len());
        assert_eq!(mask.hold_back("ends with s"), "ends with ".len());
        // Nothing that could start a value: everything goes.
        assert_eq!(mask.hold_back("plain text."), "plain text.".len());
        // A whole value is masked in place; only what follows it may wait.
        let whole = format!("{STRIPE} then SG.acme");
        assert_eq!(mask.hold_back(&whole), format!("{STRIPE} then ").len());
        // A value whose end is also its start is never cut in two.
        let border = Mask::new([("B", "abXXXXab")]);
        assert_eq!(border.hold_back("zz abXXXXab"), "zz abXXXXab".len());
        assert_eq!(Mask::default().hold_back("sk_test_51"), "sk_test_51".len());
        // Characters of several bytes are never split.
        assert_eq!(
            Mask::new([("E", "éclair-recipe")]).hold_back("un é"),
            "un ".len()
        );
    }

    #[test]
    fn says_which_value_is_where_by_name() {
        let mask = mask();
        assert_eq!(
            mask.all_in(&format!("{STRIPE} and {SENDGRID}")),
            [
                ("STRIPE_SECRET_KEY", STRIPE),
                ("SENDGRID_API_KEY", SENDGRID)
            ]
        );
        assert!(mask.all_in("nothing here").is_empty());
        assert_eq!(
            mask.named_in(
                &json!({ "to": "#general", "blocks": [{ "text": format!("it is {SENDGRID}") }] })
            )
            .as_deref(),
            Some("SENDGRID_API_KEY")
        );
        assert_eq!(
            mask.named_in(&json!({ STRIPE: 1 })).as_deref(),
            Some("STRIPE_SECRET_KEY")
        );
        assert_eq!(mask.named_in(&json!({ "text": "STRIPE_SECRET_KEY" })), None);
        assert_eq!(Mask::default().named_in(&json!(STRIPE)), None);
    }
}
