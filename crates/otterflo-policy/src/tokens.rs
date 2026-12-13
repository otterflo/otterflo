//! Text shaped like an Anthropic credential (contracts/agent-runs.md, "A person's cloud machine",
//! "Hardening"; `packages/policy/README.md`, "Anthropic credentials"): `sk-ant-` and the letters,
//! digits, `_` and `-` that follow it never leave a person's cloud machine through Otterflo. The
//! runner masks it in a machine run's events and refuses pushes adding it; the API refuses MCP
//! calls holding it, with `packages/policy/credentials.js`. Both pass every case in
//! `packages/policy/cases/credentials.json`.

use crate::base64::loose_base64_bytes;
use serde_json::Value;
use std::borrow::Cow;
use std::collections::HashMap;

/// What every Anthropic credential starts with (`sk-ant-oat01-…`, `sk-ant-ort01-…`,
/// `sk-ant-api03-…`).
pub const TOKEN_PREFIX: &str = "sk-ant-";
/// What a credential is masked with.
pub const TOKEN_MASK: &str = "[Anthropic credential]";
/// Objects and lists deeper than this (the value itself is at 0) can't be checked: they count as
/// holding one.
pub const MAX_TOKEN_DEPTH: usize = 32;

/// write_file's file as base64 (contracts/agent-runs.md, "Files as base64").
const BASE64_KEY: &str = "contentBase64";
const CUT: &str = "…";

/// A character a token goes on with: an ASCII letter or digit, `_` or `-`.
pub fn is_token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '-' || c == '_'
}

/// Text as it is stored: NUL is dropped from every string first, so `sk-\0ant-…` is one too.
fn without_nul(text: &str) -> Cow<'_, str> {
    if text.contains('\0') {
        Cow::Owned(text.replace('\0', ""))
    } else {
        Cow::Borrowed(text)
    }
}

/// Whether text without NUL holds token-shaped text.
fn holds_stored(text: &str) -> bool {
    text.match_indices(TOKEN_PREFIX).any(|(at, _)| {
        text[at + TOKEN_PREFIX.len()..]
            .chars()
            .next()
            .is_some_and(is_token_char)
    })
}

/// Whether `text` holds token-shaped text: the prefix, then at least one token character, read as
/// the text will be stored, without NUL.
pub fn holds_token(text: &str) -> bool {
    holds_stored(&without_nul(text))
}

/// `text` with every token-shaped run replaced by TOKEN_MASK, read without NUL: text holding one
/// comes back without NUL, as it would be stored; text holding none comes back as it was,
/// borrowed. The prefix alone stays.
pub fn mask_tokens(text: &str) -> Cow<'_, str> {
    let stored = without_nul(text);
    if !holds_stored(&stored) {
        return Cow::Borrowed(text);
    }
    let text = stored.as_ref();
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find(TOKEN_PREFIX) {
        let tail = &rest[at + TOKEN_PREFIX.len()..];
        let len = tail.find(|c: char| !is_token_char(c)).unwrap_or(tail.len());
        out.push_str(&rest[..at]);
        out.push_str(if len == 0 { TOKEN_PREFIX } else { TOKEN_MASK });
        rest = &tail[len..];
    }
    out.push_str(rest);
    Cow::Owned(out)
}

/// Whether bytes (a file's) hold token-shaped text: the prefix's bytes, then a token byte, with NUL
/// bytes skipped, so text stored with NUL between its letters (UTF-16, for one) counts too.
pub fn holds_token_bytes(bytes: &[u8]) -> bool {
    let kept: Cow<'_, [u8]> = if bytes.contains(&0) {
        Cow::Owned(bytes.iter().copied().filter(|byte| *byte != 0).collect())
    } else {
        Cow::Borrowed(bytes)
    };
    let prefix = TOKEN_PREFIX.as_bytes();
    kept.windows(prefix.len() + 1)
        .any(|window| window.starts_with(prefix) && is_token_char(char::from(window[prefix.len()])))
}

/// Whether a file sent as base64 holds one: in its letters, or in the bytes any decoder could read
/// from them, with `=` skipped or with each run of `=` ending a piece (`loose_base64_bytes`).
fn file_holds_token(letters: &str) -> bool {
    holds_token(letters)
        || holds_token_bytes(&loose_base64_bytes(letters, false))
        || holds_token_bytes(&loose_base64_bytes(letters, true))
}

/// What `token_finding` found.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TokenFinding {
    /// A string, an object key or a file sent as base64 holds token-shaped text.
    Token,
    /// None found, but an object or list lies deeper than MAX_TOKEN_DEPTH, which is never passed
    /// unchecked.
    TooDeep,
}

/// Whether, and why, `value` may hold token-shaped text: in a string or an object key anywhere, or
/// in a file sent as base64 (`contentBase64`, its letters or its bytes); or past MAX_TOKEN_DEPTH,
/// where nothing is checked. A token found anywhere wins over depth, whatever order the walk takes.
pub fn token_finding(value: &Value) -> Option<TokenFinding> {
    let mut too_deep = false;
    if holds(value, 0, &mut too_deep) {
        return Some(TokenFinding::Token);
    }
    too_deep.then_some(TokenFinding::TooDeep)
}

/// Whether `value` may hold token-shaped text: `token_finding` found any, or couldn't look
/// everywhere.
pub fn value_holds_token(value: &Value) -> bool {
    token_finding(value).is_some()
}

fn holds(value: &Value, depth: usize, too_deep: &mut bool) -> bool {
    match value {
        Value::String(text) => holds_token(text),
        Value::Array(_) | Value::Object(_) if depth > MAX_TOKEN_DEPTH => {
            *too_deep = true;
            false
        }
        Value::Array(items) => items.iter().any(|item| holds(item, depth + 1, too_deep)),
        Value::Object(map) => map.iter().any(|(key, item)| {
            holds_token(key)
                || match item {
                    Value::String(letters) if key == BASE64_KEY => file_holds_token(letters),
                    _ => holds(item, depth + 1, too_deep),
                }
        }),
        _ => false,
    }
}

/// `value` with token-shaped text masked in every string and key; a file sent as base64 holding
/// one (`contentBase64`, its letters or its bytes) masked whole; and any object or list deeper
/// than MAX_TOKEN_DEPTH replaced by "…", never passed unchecked. Two keys masked alike keep the
/// one first in code point order.
pub fn mask_tokens_value(value: &mut Value) {
    mask(value, 0);
}

fn mask(value: &mut Value, depth: usize) {
    if depth > MAX_TOKEN_DEPTH && (value.is_array() || value.is_object()) {
        *value = Value::String(CUT.into());
        return;
    }
    match value {
        Value::String(text) => {
            if let Cow::Owned(masked) = mask_tokens(text) {
                *text = masked;
            }
        }
        Value::Array(items) => items.iter_mut().for_each(|item| mask(item, depth + 1)),
        Value::Object(map) if map.keys().any(|key| holds_token(key)) => {
            let entries: Vec<(String, Value)> = std::mem::take(map).into_iter().collect();
            let keys: Vec<String> = entries
                .iter()
                .map(|(key, _)| mask_tokens(key).into_owned())
                .collect();
            // Each masked key's entry: the one whose own key comes first.
            let mut winner: HashMap<&str, usize> = HashMap::new();
            for (index, (original, _)) in entries.iter().enumerate() {
                match winner.get(keys[index].as_str()) {
                    Some(&kept) if entries[kept].0 <= *original => {}
                    _ => {
                        winner.insert(keys[index].as_str(), index);
                    }
                }
            }
            let winners: Vec<bool> = (0..entries.len())
                .map(|index| winner.get(keys[index].as_str()) == Some(&index))
                .collect();
            for (index, (_, mut item)) in entries.into_iter().enumerate() {
                if winners[index] {
                    mask_entry(&keys[index], &mut item, depth);
                    map.insert(keys[index].clone(), item);
                }
            }
        }
        Value::Object(map) => {
            for (key, item) in map.iter_mut() {
                mask_entry(key, item, depth);
            }
        }
        _ => {}
    }
}

/// One entry of an object at `depth`. A masked key is never `contentBase64`, so its own key and
/// its masked one read alike here.
fn mask_entry(key: &str, item: &mut Value, depth: usize) {
    if key == BASE64_KEY
        && let Value::String(letters) = item
    {
        if file_holds_token(letters) {
            *item = Value::String(TOKEN_MASK.into());
        }
        return;
    }
    mask(item, depth + 1);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{case_bytes, expand, read_cases, short};

    #[test]
    fn passes_every_shared_case() {
        let cases = read_cases("credentials");
        for case in cases["text"].as_array().unwrap() {
            let text = expand(&case["text"]);
            let text = text.as_str().unwrap();
            assert_eq!(holds_token(text), case["holds"] == true, "{text}");
            assert_eq!(
                mask_tokens(text),
                expand(&case["masked"]).as_str().unwrap(),
                "{text}"
            );
            assert!(!holds_token(&mask_tokens(text)), "{text}");
        }
        for case in cases["bytes"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let bytes = case_bytes(&case["bytes"]);
            assert_eq!(holds_token_bytes(&bytes), case["holds"] == true, "{name}");
        }
        for case in cases["values"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let value = expand(&case["value"]);
            let finding = match case["finding"].as_str() {
                Some("token") => Some(TokenFinding::Token),
                Some("too_deep") => Some(TokenFinding::TooDeep),
                None => None,
                Some(other) => panic!("{name}: unknown finding {other}"),
            };
            assert_eq!(token_finding(&value), finding, "{name}");
            assert_eq!(value_holds_token(&value), finding.is_some(), "{name}");
            let mut masked = value.clone();
            mask_tokens_value(&mut masked);
            let expected = expand(&case["masked"]);
            assert!(
                masked == expected,
                "{name}:\n  got      {}\n  expected {}",
                short(&masked),
                short(&expected)
            );
            assert_eq!(token_finding(&masked), None, "{name}: masked");
        }
    }
}
