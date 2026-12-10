//! A tool call's input as approval cards show and store it (`packages/policy/README.md`, "Tool
//! inputs"): secret-named keys' values removed, a file sent as base64 shown as text or summed up,
//! and at most 64 KiB of JSON, flagged with `inputTruncated: true` when anything was cut. The same
//! rule as `packages/policy/redaction.js`, which the API and the built-in agent apply; both pass
//! every case in `packages/policy/cases/redaction.json`.

use crate::base64::{base64_size, loose_base64_bytes};
use crate::text::{clipped, safe_text};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::borrow::Cow;
use std::collections::{HashMap, HashSet};

/// The most of a tool's input a card keeps: UTF-8 bytes of compact JSON.
pub const MAX_INPUT_BYTES: usize = 64 * 1024;
/// The most items kept from one list.
pub const MAX_INPUT_ITEMS: usize = 500;
/// The most keys kept from one object.
pub const MAX_INPUT_KEYS: usize = 200;
/// Objects and lists at this depth or deeper (the input itself is at 0) become "…".
pub const MAX_INPUT_DEPTH: usize = 8;
/// A key that holds one of these, its A–Z made a–z, names a secret: its value is removed.
pub const SECRET_WORDS: [&str; 12] = [
    "pass",
    "secret",
    "token",
    "apikey",
    "api_key",
    "api-key",
    "authorization",
    "cookie",
    "credential",
    "privatekey",
    "private_key",
    "private-key",
];
/// What a secret's value becomes.
pub const REMOVED: &str = "[removed]";
/// What an input becomes when even its shortest form is over MAX_INPUT_BYTES.
pub const TOO_LARGE_NOTE: &str = "The input was too large to show.";

/// write_file's file as base64 (contracts/agent-runs.md, "Files as base64").
const BASE64_KEY: &str = "contentBase64";
const FLAG: &str = "inputTruncated";
const CUT: &str = "…";
const MIB: u64 = 1024 * 1024;

/// Whether a key names a secret. Only A–Z are lowered, so every implementation reads a key alike.
pub fn names_secret(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    SECRET_WORDS.iter().any(|word| lower.contains(word))
}

/// "48 KB", "3.0 MB", "12 MB": halves round up, in whole numbers, so both languages agree.
pub fn size_words(bytes: usize) -> String {
    let bytes = bytes as u64;
    if bytes >= 10 * MIB {
        format!("{} MB", (bytes + MIB / 2) / MIB)
    } else if bytes >= MIB {
        let tenths = (bytes * 10 + MIB / 2) / MIB;
        format!("{}.{} MB", tenths / 10, tenths % 10)
    } else {
        format!("{} KB", ((bytes + 512) / 1024).max(1))
    }
}

/// A file's type by its first bytes: the images a card can name, PDF and zip, else octet-stream.
pub fn sniff_media_type(bytes: &[u8]) -> &'static str {
    let riff_webp = bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP";
    if bytes.starts_with(&[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) {
        "image/png"
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "image/jpeg"
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        "image/gif"
    } else if riff_webp {
        "image/webp"
    } else if bytes.starts_with(b"%PDF-") {
        "application/pdf"
    } else if bytes.starts_with(&[0x50, 0x4b, 0x03, 0x04]) {
        "application/zip"
    } else {
        "application/octet-stream"
    }
}

/// "[a binary file: chart.png, 3.0 MB, image/png, sha256 1a2b3c4d5e6f]": a file that isn't
/// text, never its bytes. The name is `path`'s last part, when it has one.
pub fn binary_summary(path: Option<&str>, bytes: &[u8]) -> String {
    let name = path.and_then(|path| path.split('/').rfind(|part| !part.is_empty()));
    let hash: String = Sha256::digest(bytes)[..6]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    format!(
        "[a binary file: {}{}, {}, sha256 {hash}]",
        name.map(|name| format!("{name}, ")).unwrap_or_default(),
        size_words(bytes.len()),
        sniff_media_type(bytes),
    )
}

/// Whether bytes are text: UTF-8 with no NUL, as a text file's are.
fn is_text(bytes: &[u8]) -> bool {
    !bytes.contains(&0) && std::str::from_utf8(bytes).is_ok()
}

/// The input's own entries, before they are cleaned.
type Entries<'a> = Vec<(&'a str, Cow<'a, Value>)>;

/// The input's own file (write_file's `contentBase64`) as a card shows it: text as `content`, cut
/// as text is, so a card for more than it shows can't be allowed unseen; other bytes by their
/// name, size, type and a short hash. An input with a `content` of its own keeps it, and its file
/// shows as its letters: the file never takes another value's place. Anything but standard base64
/// is text.
fn show_file(entries: &mut Entries<'_>) {
    let Some(at) = entries.iter().position(|(key, _)| *key == BASE64_KEY) else {
        return;
    };
    let bytes = match entries[at].1.as_ref() {
        Value::String(letters) if base64_size(letters).is_some() => loose_base64_bytes(letters),
        _ => return,
    };
    if !is_text(&bytes) {
        let path = entries
            .iter()
            .find(|(key, _)| *key == "path")
            .and_then(|(_, value)| value.as_str());
        let summary = binary_summary(path, &bytes);
        entries[at].1 = Cow::Owned(Value::String(summary));
    } else if !entries.iter().any(|(key, _)| *key == "content") {
        let text = String::from_utf8(bytes).unwrap_or_default();
        entries.remove(at);
        entries.push(("content", Cow::Owned(Value::String(text))));
    }
}

/// An object's entries under the keys a card keeps: keys made safe (two that end up the same keep
/// the one first in code point order), and at most MAX_INPUT_KEYS of them, the first in code
/// point order. Each language walks objects in its own order, so neither choice may depend on it.
fn kept_entries<'a>(
    entries: impl Iterator<Item = (&'a str, &'a Value)>,
    cut: &mut bool,
) -> Vec<(String, &'a Value)> {
    let mut kept: Vec<(String, &'a str, &'a Value)> = Vec::new();
    let mut at: HashMap<String, usize> = HashMap::new();
    for (original, value) in entries {
        let key = safe_text(original).into_owned();
        match at.get(&key) {
            None => {
                at.insert(key.clone(), kept.len());
                kept.push((key, original, value));
            }
            Some(&index) => {
                *cut = true;
                if original < kept[index].1 {
                    kept[index].1 = original;
                    kept[index].2 = value;
                }
            }
        }
    }
    if kept.len() > MAX_INPUT_KEYS {
        *cut = true;
        let mut keys: Vec<&str> = kept.iter().map(|(key, _, _)| key.as_str()).collect();
        keys.sort_unstable();
        let first: HashSet<String> = keys[..MAX_INPUT_KEYS]
            .iter()
            .map(|key| key.to_string())
            .collect();
        kept.retain(|(key, _, _)| first.contains(key));
    }
    kept.into_iter()
        .map(|(key, _, value)| (key, value))
        .collect()
}

/// A value with what doesn't change with the length strings are cut to worked out once for
/// every try: secrets removed, files deeper than the input's own summed up, and objects, lists
/// and depths cut to size.
enum Node<'a> {
    /// A string, cut on each try.
    Text(&'a str),
    /// Text never cut: `[removed]`, a file's size, `…`.
    Fixed(String),
    /// A number, a boolean or null.
    Plain(&'a Value),
    List(Vec<Node<'a>>),
    Object(Vec<(String, Node<'a>)>),
}

/// `value`, at `depth`, prepared. Sets `cut` when anything went.
fn prepare<'a>(value: &'a Value, depth: usize, cut: &mut bool) -> Node<'a> {
    match value {
        Value::String(text) => Node::Text(text),
        Value::Array(_) | Value::Object(_) if depth >= MAX_INPUT_DEPTH => {
            *cut = true;
            Node::Fixed(CUT.into())
        }
        Value::Array(items) => {
            *cut |= items.len() > MAX_INPUT_ITEMS;
            Node::List(
                items
                    .iter()
                    .take(MAX_INPUT_ITEMS)
                    .map(|item| prepare(item, depth + 1, cut))
                    .collect(),
            )
        }
        Value::Object(object) => prepare_entries(
            object.iter().map(|(key, item)| (key.as_str(), item)),
            depth,
            cut,
        ),
        other => Node::Plain(other),
    }
}

/// An object's entries prepared, the object being at `depth`.
fn prepare_entries<'a>(
    entries: impl Iterator<Item = (&'a str, &'a Value)>,
    depth: usize,
    cut: &mut bool,
) -> Node<'a> {
    let mut out = Vec::new();
    for (key, item) in kept_entries(entries, cut) {
        let node = match item {
            _ if names_secret(&key) => Node::Fixed(REMOVED.into()),
            // A file deeper than the input's own (show_file): its size, never its bytes, so a card
            // for one is never cut.
            Value::String(letters) if key == BASE64_KEY && depth > 0 => {
                match base64_size(letters) {
                    Some(size) => Node::Fixed(format!("[a binary file of {}]", size_words(size))),
                    None => Node::Text(letters),
                }
            }
            _ => prepare(item, depth + 1, cut),
        };
        out.push((key, node));
    }
    Node::Object(out)
}

/// A prepared value with every string at most `limit` characters. Sets `cut` when one was cut.
fn cut_to(node: &Node<'_>, limit: usize, cut: &mut bool) -> Value {
    match node {
        Node::Text(text) => {
            let (kept, was_cut) = clipped(text, limit);
            *cut |= was_cut;
            Value::String(kept.into_owned())
        }
        Node::Fixed(text) => Value::String(text.clone()),
        Node::Plain(value) => (*value).clone(),
        Node::List(items) => {
            Value::Array(items.iter().map(|item| cut_to(item, limit, cut)).collect())
        }
        Node::Object(entries) => Value::Object(
            entries
                .iter()
                .map(|(key, item)| (key.clone(), cut_to(item, limit, cut)))
                .collect(),
        ),
    }
}

/// The size of `value` as compact JSON, in UTF-8 bytes.
fn json_bytes(value: &Map<String, Value>) -> usize {
    struct Count(usize);
    impl std::io::Write for Count {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0 += bytes.len();
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut count = Count(0);
    serde_json::to_writer(&mut count, value).expect("a JSON value always serializes");
    count.0
}

/// A copy of a tool's input that is safe to show and store: secret-named keys' values removed, a
/// file sent as base64 shown as text or summed up, and as much of the rest as fits in
/// MAX_INPUT_BYTES of JSON. When anything was cut it carries `inputTruncated: true`, so a card can
/// say the person isn't seeing everything, and refuse to allow it unseen; an input a harness cut
/// keeps its own. Input that isn't an object comes back as `{ value }`; null, as `{}`. Running it
/// again on what it returns changes nothing.
pub fn redact_input(input: &Value) -> Map<String, Value> {
    let mut entries: Entries<'_> = match input {
        Value::Null => Vec::new(),
        Value::Object(object) => object
            .iter()
            .map(|(key, value)| (key.as_str(), Cow::Borrowed(value)))
            .collect(),
        other => vec![("value", Cow::Borrowed(other))],
    };
    let harness_cut = entries
        .iter()
        .any(|(key, value)| *key == FLAG && value.as_ref() == &Value::Bool(true));
    if harness_cut {
        entries.retain(|(key, _)| *key != FLAG);
    }
    show_file(&mut entries);
    let mut shaped = harness_cut;
    let prepared = prepare_entries(
        entries.iter().map(|(key, value)| (*key, value.as_ref())),
        0,
        &mut shaped,
    );
    let within = |limit: usize| {
        let mut cut = shaped;
        let Value::Object(mut out) = cut_to(&prepared, limit, &mut cut) else {
            unreachable!("an object prepares as an object")
        };
        if cut {
            out.insert(FLAG.into(), Value::Bool(true));
        }
        out
    };
    let whole = within(MAX_INPUT_BYTES);
    if json_bytes(&whole) <= MAX_INPUT_BYTES {
        return whole;
    }
    // Cut long strings to the longest length that still fits.
    let (mut shortest, mut longest) = (1, MAX_INPUT_BYTES - 1);
    let mut best = None;
    while shortest <= longest {
        let limit = (shortest + longest) / 2;
        let candidate = within(limit);
        if json_bytes(&candidate) <= MAX_INPUT_BYTES {
            best = Some(candidate);
            shortest = limit + 1;
        } else {
            longest = limit - 1;
        }
    }
    best.unwrap_or_else(|| {
        let mut note = Map::new();
        note.insert("note".into(), Value::String(TOO_LARGE_NOTE.into()));
        note.insert(FLAG.into(), Value::Bool(true));
        note
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{expand, read_cases, short};
    use serde_json::json;

    #[test]
    fn passes_every_shared_case() {
        let cases = read_cases("redaction");
        let cases = cases["cases"].as_array().unwrap();
        assert!(cases.len() > 50);
        for case in cases {
            let name = case["name"].as_str().unwrap();
            let output = Value::Object(redact_input(&expand(&case["input"])));
            let expected = expand(&case["output"]);
            assert!(
                output == expected,
                "{name}:\n  got      {}\n  expected {}",
                short(&output),
                short(&expected)
            );
            let Value::Object(map) = &output else {
                unreachable!()
            };
            assert!(json_bytes(map) <= MAX_INPUT_BYTES, "{name}");
            // What the runner and the Mac app send, the API redacts again: nothing changes.
            assert!(
                Value::Object(redact_input(&output)) == output,
                "{name}: not the same again"
            );
        }
    }

    #[test]
    fn names_a_secret_by_its_words_alone() {
        for word in SECRET_WORDS {
            assert!(
                names_secret(&word.to_uppercase()) && names_secret(&format!("x_{word}_y")),
                "{word}"
            );
        }
        assert!(!names_secret("path"));
        assert_eq!(
            Value::Object(redact_input(&json!({ "apiKey": "k" }))),
            json!({ "apiKey": REMOVED })
        );
    }
}
