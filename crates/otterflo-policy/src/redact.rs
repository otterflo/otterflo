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
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

/// The most of a tool's input a card keeps: UTF-8 bytes of compact JSON.
pub const MAX_INPUT_BYTES: usize = 64 * 1024;
/// The most items kept from one list.
pub const MAX_INPUT_ITEMS: usize = 500;
/// The most keys kept from one object.
pub const MAX_INPUT_KEYS: usize = 200;
/// Objects and lists at this depth or deeper (the input itself is at 0) become "…". Real inputs
/// nest far less (a filter of nested and/or groups, a page of blocks); MAX_INPUT_BYTES bounds the
/// size.
pub const MAX_INPUT_DEPTH: usize = 32;
/// Words that name a secret anywhere in a key, once it is folded (`fold_key`) and its separators
/// are gone: `accessToken`, `db_password`, `x-api-key`, `apiKeys` and `CLIENT_SECRET` all hold one.
pub const SECRET_WORDS: [&str; 11] = [
    "password",
    "passwd",
    "passphrase",
    "token",
    "secret",
    "apikey",
    "credential",
    "cookie",
    "authorization",
    "privatekey",
    "bearer",
];
/// Ordinary words that hold a secret word, read as no secret: `tokenizer`, `secretary`. Longest
/// first.
pub const ORDINARY_WORDS: [&str; 6] = [
    "tokenization",
    "tokenized",
    "tokenizer",
    "tokenize",
    "secretariat",
    "secretary",
];
/// Words that end in `pass` and name no secret. Any other word that is or ends in `pass` does
/// (`pass`, `userpass`).
pub const PASS_WORDS: [&str; 7] = [
    "bypass",
    "compass",
    "encompass",
    "overpass",
    "underpass",
    "surpass",
    "trespass",
];
/// A key longer than this, before or after folding, has its value removed unread: nothing past it
/// goes unchecked.
pub const MAX_KEY_CHARS: usize = 4096;
/// How much of a key is split into words for the `pass` rule.
pub const MAX_WORD_CHARS: usize = 256;
/// What a secret's value becomes.
pub const REMOVED: &str = "[removed]";
/// What an input becomes when even its shortest form is over MAX_INPUT_BYTES.
pub const TOO_LARGE_NOTE: &str = "The input was too large to show.";

/// write_file's file as base64 (contracts/agent-runs.md, "Files as base64").
const BASE64_KEY: &str = "contentBase64";
const FLAG: &str = "inputTruncated";
const CUT: &str = "…";
const MIB: u64 = 1024 * 1024;

/// A character's kind for splitting a key: uppercase, lowercase, a digit or other number, another
/// letter, or anything else, which separates. The Unicode properties JavaScript's `\p{Uppercase}`,
/// `\p{Lowercase}`, `\p{N}` and `\p{Alphabetic}` read, in that order.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Upper,
    Lower,
    Digit,
    Letter,
    Other,
}

fn kind_of(c: char) -> Kind {
    if c.is_ascii() {
        return if c.is_ascii_uppercase() {
            Kind::Upper
        } else if c.is_ascii_lowercase() {
            Kind::Lower
        } else if c.is_ascii_digit() {
            Kind::Digit
        } else {
            Kind::Other
        };
    }
    if c.is_uppercase() {
        Kind::Upper
    } else if c.is_lowercase() {
        Kind::Lower
    } else if c.is_numeric() {
        Kind::Digit
    } else if c.is_alphabetic() {
        Kind::Letter
    } else {
        Kind::Other
    }
}

/// Soft hyphens and zero-width characters, which no one sees in a key.
fn is_invisible(c: char) -> bool {
    matches!(
        c,
        '\u{AD}' | '\u{200B}' | '\u{200C}' | '\u{200D}' | '\u{2060}' | '\u{FEFF}'
    )
}

/// What joins a key's words: `_`, `-`, `.`, a space, and the invisible characters.
fn is_separator(c: char) -> bool {
    matches!(c, ' ' | '_' | '-' | '.') || is_invisible(c)
}

/// A key as the secret rule reads it: compatibility-decomposed (NFKD, so fullwidth letters, `ſ` and
/// accented letters come apart), lowered with Unicode's rules, and without combining marks
/// (General_Category=Mark): `ＰＡＳＳＷＯＲＤ`, `paſsword`, `pásswörd` and `CREDENTİAL` are plain letters.
pub fn fold_key(text: &str) -> String {
    text.nfkd()
        .collect::<String>()
        .to_lowercase()
        .chars()
        .filter(|c| !is_combining_mark(*c))
        .collect()
}

/// Whether `text` holds more than `max` characters, read only as far as it takes.
fn longer_than(text: &str, max: usize) -> bool {
    text.len() > max && text.chars().nth(max).is_some()
}

/// A key's words, each folded (`fold_key`): its runs of letters and digits, split again before an
/// uppercase letter after a lowercase one (`userPass`), before the last of a run of uppercase
/// letters followed by a lowercase one (`DBPass`: DB, Pass), and between digits and letters
/// (`pass2`: pass, 2).
pub fn key_words(key: &str) -> Vec<String> {
    let chars: Vec<char> = key.chars().collect();
    let kinds: Vec<Kind> = chars.iter().map(|c| kind_of(*c)).collect();
    let mut words = Vec::new();
    let mut word = String::new();
    for (i, c) in chars.iter().enumerate() {
        let kind = kinds[i];
        if kind == Kind::Other {
            if !word.is_empty() {
                words.push(fold_key(&word));
                word.clear();
            }
            continue;
        }
        let before = i.checked_sub(1).map(|j| kinds[j]);
        let after = kinds.get(i + 1).copied();
        let splits = (before == Some(Kind::Lower) && kind == Kind::Upper)
            || (before == Some(Kind::Upper) && kind == Kind::Upper && after == Some(Kind::Lower))
            || ((before == Some(Kind::Digit)) != (kind == Kind::Digit));
        if !word.is_empty() && splits {
            words.push(fold_key(&word));
            word.clear();
        }
        word.push(*c);
    }
    if !word.is_empty() {
        words.push(fold_key(&word));
    }
    words
}

/// How a key names a secret.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SecretKind {
    /// A secret: its value is removed, whatever it holds.
    Secret,
    /// `token` is all it holds: a number or a boolean under it counts tokens and stays.
    Token,
}

/// How a key names a secret, if it does. A key holds a secret word anywhere once folded and rid of
/// separators (`_ - .`, spaces, soft hyphens and zero-width characters), ordinary words aside
/// (`ORDINARY_WORDS`). `pass` counts only as a word of its own among the first MAX_WORD_CHARS
/// characters' words, or as the end of one (`userpass`) that isn't an ordinary word
/// (`PASS_WORDS`). A key longer than MAX_KEY_CHARS, before or after folding, is a secret unread.
pub fn secret_kind(key: &str) -> Option<SecretKind> {
    if longer_than(key, MAX_KEY_CHARS) {
        return Some(SecretKind::Secret);
    }
    let folded: String = fold_key(key)
        .chars()
        .filter(|c| !is_separator(*c))
        .collect();
    if longer_than(&folded, MAX_KEY_CHARS) {
        return Some(SecretKind::Secret);
    }
    let mut plain = folded;
    for word in ORDINARY_WORDS {
        plain = plain.replace(word, "|");
    }
    let found: Vec<&str> = SECRET_WORDS
        .iter()
        .copied()
        .filter(|word| plain.contains(word))
        .collect();
    if found.iter().any(|word| *word != "token") {
        return Some(SecretKind::Secret);
    }
    let head: String = key
        .chars()
        .take(MAX_WORD_CHARS)
        .filter(|c| !is_invisible(*c))
        .collect();
    let pass = key_words(&head).iter().any(|word| {
        word == "pass" || (word.ends_with("pass") && !PASS_WORDS.contains(&word.as_str()))
    });
    if pass {
        return Some(SecretKind::Secret);
    }
    (!found.is_empty()).then_some(SecretKind::Token)
}

/// Whether a key names a secret, `token` alone included.
pub fn names_secret(key: &str) -> bool {
    secret_kind(key).is_some()
}

/// Whether the value under `key` is removed. A key whose only secret word is `token` keeps a number
/// or a boolean (`max_tokens: 4096`, `tokens_used: 3`): those count tokens. Any other value goes.
pub fn hides_value(key: &str, value: &Value) -> bool {
    match secret_kind(key) {
        Some(SecretKind::Secret) => true,
        Some(SecretKind::Token) => !(value.is_number() || value.is_boolean()),
        None => false,
    }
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

/// The Office files write_file takes, which are zip archives: their own type when the name says so.
const ZIP_TYPES: [(&str, &str); 3] = [
    (
        "docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ),
    (
        "xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ),
    (
        "pptx",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ),
];

/// A file's type by its first bytes: the images a card can name, PDF and zip, else octet-stream. A
/// zip named as a Word, Excel or PowerPoint file (`name`) is that.
pub fn sniff_media_type(bytes: &[u8], name: Option<&str>) -> &'static str {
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
        let extension = name
            .and_then(|name| name.rsplit_once('.'))
            .map(|(_, extension)| extension.to_ascii_lowercase())
            .unwrap_or_default();
        ZIP_TYPES
            .iter()
            .find(|(known, _)| *known == extension)
            .map_or("application/zip", |(_, media_type)| media_type)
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
        sniff_media_type(bytes, name),
    )
}

/// Whether bytes are text: UTF-8 with no NUL, as a text file's are.
fn is_text(bytes: &[u8]) -> bool {
    !bytes.contains(&0) && std::str::from_utf8(bytes).is_ok()
}

/// The input's own entries, under the keys they are stored under, before they are cleaned.
type Entries<'a> = Vec<(String, Cow<'a, Value>)>;

/// The input's own file (write_file's `contentBase64`) as a card shows it: text as `content`, cut
/// as text is, so a card for more than it shows can't be allowed unseen; other bytes by their
/// name, size, type and a short hash. An input with a `content` of its own keeps it, and its file
/// shows as its letters: the file never takes another value's place. Anything but standard base64
/// is text.
fn show_file(entries: &mut Entries<'_>) {
    let Some(at) = entries.iter().position(|(key, _)| key == BASE64_KEY) else {
        return;
    };
    let bytes = match entries[at].1.as_ref() {
        Value::String(letters) if base64_size(letters).is_some() => {
            loose_base64_bytes(letters, false)
        }
        _ => return,
    };
    if !is_text(&bytes) {
        let path = entries
            .iter()
            .find(|(key, _)| key == "path")
            .and_then(|(_, value)| value.as_str());
        let summary = binary_summary(path, &bytes);
        entries[at].1 = Cow::Owned(Value::String(summary));
    } else if !entries.iter().any(|(key, _)| key == "content") {
        let text = String::from_utf8(bytes).unwrap_or_default();
        entries.remove(at);
        entries.push(("content".into(), Cow::Owned(Value::String(text))));
    }
}

/// An object's entries under the keys they are stored under: NUL dropped. Two keys that end up the
/// same keep the one first in code point order (each language walks objects in its own order, so
/// the choice may not depend on it), and the input is marked as cut.
fn safe_entries<'a>(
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
    kept.into_iter()
        .map(|(key, _, value)| (key, value))
        .collect()
}

/// An object's entries a card keeps: `safe_entries`, at most MAX_INPUT_KEYS of them, the first in
/// code point order.
fn kept_entries<'a>(
    entries: impl Iterator<Item = (&'a str, &'a Value)>,
    cut: &mut bool,
) -> Vec<(String, &'a Value)> {
    let mut kept = safe_entries(entries, cut);
    if kept.len() > MAX_INPUT_KEYS {
        *cut = true;
        let mut keys: Vec<&str> = kept.iter().map(|(key, _)| key.as_str()).collect();
        keys.sort_unstable();
        let first: HashSet<String> = keys[..MAX_INPUT_KEYS]
            .iter()
            .map(|key| key.to_string())
            .collect();
        kept.retain(|(key, _)| first.contains(key));
    }
    kept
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
            _ if hides_value(&key, item) => Node::Fixed(REMOVED.into()),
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

/// The size of a string as JSON writes it, quotes and escapes included, in UTF-8 bytes.
fn string_bytes(text: &str) -> usize {
    2 + text
        .chars()
        .map(|c| match c {
            '"' | '\\' | '\u{8}' | '\t' | '\n' | '\u{c}' | '\r' => 2,
            c if (c as u32) < 0x20 => 6,
            c => c.len_utf8(),
        })
        .sum::<usize>()
}

/// The length of a number as JavaScript writes it (`Number.prototype.toString`), which the API
/// measures with: whole numbers in full up to 21 digits (`1e20` is `100000000000000000000`), `100`
/// for `100.0`, `0` for `-0`, and `1e+21` past that. serde_json writes some of them otherwise.
fn number_bytes(number: &serde_json::Number) -> usize {
    // JavaScript reads every number as a double: an integer it holds exactly (up to 2^53) has as
    // many digits either way; a larger one is the double nearest to it (9999999999999999999 is
    // 10000000000000000000), measured as a double.
    const EXACT: u64 = 1 << 53;
    if let Some(whole) = number.as_u64().filter(|whole| *whole <= EXACT) {
        return whole.to_string().len();
    }
    if let Some(whole) = number
        .as_i64()
        .filter(|whole| whole.unsigned_abs() <= EXACT)
    {
        return whole.to_string().len();
    }
    let float = number.as_f64().unwrap_or(0.0);
    if float == 0.0 {
        return 1;
    }
    let sign = usize::from(float < 0.0);
    // The shortest digits that read back as the same number, as JavaScript picks them.
    let written = format!("{:e}", float.abs());
    let (mantissa, exponent) = written.split_once('e').unwrap_or((&written, "0"));
    let digits = mantissa.replace('.', "").len() as i64;
    let point = exponent.parse::<i64>().unwrap_or(0) + 1;
    let body = if digits <= point && point <= 21 {
        point
    } else if 0 < point && point <= 21 {
        digits + 1
    } else if -6 < point && point <= 0 {
        2 - point + digits
    } else {
        let exponent = (point - 1).unsigned_abs().to_string().len() as i64;
        // `1e+21`, `1.5e-7`: a point only after the first of several digits, and a sign always.
        digits + i64::from(digits > 1) + 2 + exponent
    };
    sign + body as usize
}

/// The size of `value` as compact JSON, in UTF-8 bytes, as the API measures it (JSON.stringify):
/// numbers as JavaScript writes them.
fn value_bytes(value: &Value) -> usize {
    match value {
        Value::Null | Value::Bool(true) => 4,
        Value::Bool(false) => 5,
        Value::Number(number) => number_bytes(number),
        Value::String(text) => string_bytes(text),
        Value::Array(items) => {
            2 + items.iter().map(value_bytes).sum::<usize>() + items.len().saturating_sub(1)
        }
        Value::Object(map) => object_bytes(map),
    }
}

fn object_bytes(map: &Map<String, Value>) -> usize {
    2 + map
        .iter()
        .map(|(key, item)| string_bytes(key) + 1 + value_bytes(item))
        .sum::<usize>()
        + map.len().saturating_sub(1)
}

/// A copy of a tool's input that is safe to show and store: secret-named keys' values removed, a
/// file sent as base64 shown as text or summed up, and as much of the rest as fits in
/// MAX_INPUT_BYTES of JSON. When anything was cut it carries `inputTruncated: true`, so a card can
/// say the person isn't seeing everything, and refuse to allow it unseen; an input a harness cut
/// keeps its own. Input that isn't an object comes back as `{ value }`; null, as `{}`. Running it
/// again on what it returns changes nothing.
pub fn redact_input(input: &Value) -> Map<String, Value> {
    let raw: Vec<(&str, &Value)> = match input {
        Value::Null => Vec::new(),
        Value::Object(object) => object
            .iter()
            .map(|(key, value)| (key.as_str(), value))
            .collect(),
        other => vec![("value", other)],
    };
    // Keys as they are stored, before anything reads them, so a second pass reads the same keys.
    let mut shaped = false;
    let mut entries: Entries<'_> = safe_entries(raw.into_iter(), &mut shaped)
        .into_iter()
        .map(|(key, value)| (key, Cow::Borrowed(value)))
        .collect();
    if let Some(at) = entries
        .iter()
        .position(|(key, value)| key == FLAG && value.as_ref() == &Value::Bool(true))
    {
        shaped = true;
        entries.remove(at);
    }
    show_file(&mut entries);
    let prepared = prepare_entries(
        entries
            .iter()
            .map(|(key, value)| (key.as_str(), value.as_ref())),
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
    let fits = |out: &Map<String, Value>| object_bytes(out) <= MAX_INPUT_BYTES;
    let whole = within(MAX_INPUT_BYTES);
    if fits(&whole) {
        return whole;
    }
    // Strings of one character first: when even those don't fit, nothing will.
    let mut best = within(1);
    if !fits(&best) {
        let mut note = Map::new();
        note.insert("note".into(), Value::String(TOO_LARGE_NOTE.into()));
        note.insert(FLAG.into(), Value::Bool(true));
        return note;
    }
    // Then the longest length that still fits.
    let (mut shortest, mut longest) = (2, MAX_INPUT_BYTES - 1);
    while shortest <= longest {
        let limit = (shortest + longest) / 2;
        let candidate = within(limit);
        if fits(&candidate) {
            best = candidate;
            shortest = limit + 1;
        } else {
            longest = limit - 1;
        }
    }
    best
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
            assert!(object_bytes(map) <= MAX_INPUT_BYTES, "{name}");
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
