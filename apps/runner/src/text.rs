//! Text that goes into run events. The API stores events in Postgres `jsonb`, which refuses NUL
//! characters, and one bad event would hold up the event stream for every run. So every string
//! the runner puts in an event is valid UTF-8 (Rust strings always are; bytes from a sandbox are
//! decoded with replacement characters) with NUL removed, and text is cut on character
//! boundaries, never inside one.

use serde_json::Value;

/// Bytes from a sandbox as text: invalid UTF-8 becomes U+FFFD, and NUL is removed.
pub fn from_sandbox(bytes: &[u8]) -> String {
    clean(&String::from_utf8_lossy(bytes))
}

/// The text without NUL characters.
pub fn clean(text: &str) -> String {
    if text.contains('\0') {
        text.replace('\0', "")
    } else {
        text.to_string()
    }
}

/// At most `max` characters, cut on a character boundary, with `…` when it was cut.
pub fn truncate(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        None => text.to_string(),
        Some(_) if max == 0 => String::new(),
        Some(_) => {
            let end = text
                .char_indices()
                .nth(max - 1)
                .map(|(i, _)| i)
                .unwrap_or(0);
            format!("{}…", &text[..end])
        }
    }
}

/// At most `max` UTF-16 units, cut on a character boundary, with `…` when it was cut. The API
/// measures and cuts strings in UTF-16 units, which can split a character in two; text kept
/// within its limits is never cut there.
pub fn fit(text: &str, max: usize) -> String {
    if text.encode_utf16().count() <= max {
        return text.to_string();
    }
    let mut units = 0;
    let mut end = 0;
    for (i, c) in text.char_indices() {
        if units + c.len_utf16() > max.saturating_sub(1) {
            break;
        }
        units += c.len_utf16();
        end = i + c.len_utf8();
    }
    format!("{}…", &text[..end])
}

/// The most text one agent message keeps, in UTF-16 units: what the API stores of a
/// `message.completed`. Text past it is neither kept nor streamed.
pub const MESSAGE_MAX_UNITS: usize = 200 * 1024;

/// The start of `text` that fits in `max` UTF-16 units, cut on a character boundary.
pub fn prefix_units(text: &str, max: usize) -> &str {
    let mut units = 0;
    for (i, c) in text.char_indices() {
        if units + c.len_utf16() > max {
            return &text[..i];
        }
        units += c.len_utf16();
    }
    text
}

/// The text in pieces of at most `max` UTF-16 units, cut on character boundaries.
pub fn pieces(text: &str, max: usize) -> Vec<&str> {
    let mut out = Vec::new();
    let (mut start, mut units) = (0, 0);
    for (i, c) in text.char_indices() {
        if units + c.len_utf16() > max && i > start {
            out.push(&text[start..i]);
            start = i;
            units = 0;
        }
        units += c.len_utf16();
    }
    if start < text.len() {
        out.push(&text[start..]);
    }
    out
}

/// Keeps an event's strings within the API's limits (`run-event-data.ts`), so it never cuts one.
pub fn fit_event(kind: &str, data: &mut Value) {
    let mut fit_at = |pointer: &str, max: usize| {
        if let Some(Value::String(text)) = data.pointer_mut(pointer)
            && text.encode_utf16().count() > max
        {
            *text = fit(text, max);
        }
    };
    match kind {
        "message.delta" | "thought.delta" => fit_at("/text", 64 * 1024),
        "message.completed" => fit_at("/text", MESSAGE_MAX_UNITS),
        "step.started" => {
            fit_at("/stepId", 200);
            fit_at("/tool/name", 100);
            fit_at("/tool/server", 100);
            fit_at("/title", 200);
        }
        "step.finished" => {
            fit_at("/stepId", 200);
            fit_at("/summary", 500);
        }
        "approval.requested" => {
            fit_at("/approval/tool", 100);
            fit_at("/approval/title", 200);
            fit_at("/approval/details", 500);
        }
        "run.finished" => fit_at("/summary", 2000),
        "run.failed" => {
            fit_at("/error", 2000);
            fit_at("/summary", 2000);
        }
        _ => {}
    }
}

/// At most `max` bytes of UTF-8, cut on a character boundary.
pub fn prefix_bytes(text: &str, max: usize) -> &str {
    if text.len() <= max {
        return text;
    }
    let end = text
        .char_indices()
        .map(|(i, _)| i)
        .take_while(|i| *i <= max)
        .last()
        .unwrap_or(0);
    &text[..end]
}

/// Removes NUL from every string in an event's data, keys included.
pub fn clean_value(value: &mut Value) {
    match value {
        Value::String(text) => {
            if text.contains('\0') {
                *text = clean(text);
            }
        }
        Value::Array(items) => items.iter_mut().for_each(clean_value),
        Value::Object(object) => {
            if object.keys().any(|key| key.contains('\0')) {
                let entries: Vec<(String, Value)> = std::mem::take(object).into_iter().collect();
                for (key, mut item) in entries {
                    clean_value(&mut item);
                    object.insert(clean(&key), item);
                }
            } else {
                object.values_mut().for_each(clean_value);
            }
        }
        _ => {}
    }
}

/// Splits a byte stream into lines, keeping the bytes of a partial line (and of a character
/// split between reads) until the rest comes, so no character is ever cut in two. A line longer
/// than the limit is dropped, and reading carries on at the next line.
pub struct LineSplitter {
    max: usize,
    pending: Vec<u8>,
    overlong: bool,
    /// Lines dropped for being too long.
    pub dropped: usize,
}

impl LineSplitter {
    pub fn new(max: usize) -> Self {
        Self {
            max,
            pending: Vec::new(),
            overlong: false,
            dropped: 0,
        }
    }

    /// The complete lines in `chunk`, without their line endings, decoded as UTF-8 (invalid
    /// bytes become U+FFFD).
    pub fn push(&mut self, chunk: &[u8]) -> Vec<String> {
        let mut lines = Vec::new();
        let mut rest = chunk;
        while let Some(newline) = rest.iter().position(|b| *b == b'\n') {
            let (head, tail) = (&rest[..newline], &rest[newline + 1..]);
            if self.overlong || self.pending.len() + head.len() > self.max {
                self.dropped += 1;
            } else {
                self.pending.extend_from_slice(head);
                let line = std::mem::take(&mut self.pending);
                let line = line.strip_suffix(b"\r").unwrap_or(&line);
                lines.push(String::from_utf8_lossy(line).into_owned());
            }
            self.pending.clear();
            self.overlong = false;
            rest = tail;
        }
        if !self.overlong {
            if self.pending.len() + rest.len() > self.max {
                self.pending.clear();
                self.overlong = true;
            } else {
                self.pending.extend_from_slice(rest);
            }
        }
        lines
    }

    /// The last line, when the stream ended without a line ending.
    pub fn finish(&mut self) -> Option<String> {
        let line = std::mem::take(&mut self.pending);
        if self.overlong {
            self.overlong = false;
            self.dropped += 1;
            return None;
        }
        (!line.is_empty()).then(|| String::from_utf8_lossy(&line).into_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn removes_nul_and_decodes_invalid_bytes_from_a_sandbox() {
        assert_eq!(
            from_sandbox(b"exit\0 code \xff\xfe 1"),
            "exit code \u{fffd}\u{fffd} 1"
        );
        let mut event =
            json!({ "title": "Run a\0b", "nested": [{ "summary": "\0" }], "key\0": "x", "n": 1 });
        clean_value(&mut event);
        assert_eq!(
            event,
            json!({ "title": "Run ab", "nested": [{ "summary": "" }], "key": "x", "n": 1 })
        );
        assert!(!serde_json::to_string(&event).unwrap().contains("\\u0000"));
    }

    #[test]
    fn cuts_on_character_boundaries() {
        // The emoji is four bytes; a cut through it would leave invalid UTF-8.
        let text = "Saved 🦦 notes";
        assert_eq!(truncate(text, 7), "Saved …");
        assert_eq!(truncate(text, 8), "Saved 🦦…");
        assert_eq!(truncate(text, 100), text);
        assert_eq!(truncate("🦦🦦", 1), "…");
        for max in 0..text.len() + 2 {
            let cut = prefix_bytes(text, max);
            assert!(cut.len() <= max && text.starts_with(cut));
        }
        assert_eq!(prefix_bytes(text, 8), "Saved ");
        assert_eq!(prefix_bytes(text, 10), "Saved 🦦");
    }

    #[test]
    fn keeps_event_strings_within_the_apis_limits_in_utf16_units() {
        // An emoji is two UTF-16 units: a cut through it would leave a lone surrogate.
        let title = format!("{}🦦🦦", "a".repeat(197));
        assert_eq!(title.encode_utf16().count(), 201);
        let cut = fit(&title, 200);
        assert_eq!(cut, format!("{}🦦…", "a".repeat(197)));
        assert!(cut.encode_utf16().count() <= 200);
        assert_eq!(fit("short", 200), "short");
        let mut step = json!({ "stepId": "s", "tool": { "name": "shell", "server": "sandbox" }, "title": title });
        fit_event("step.started", &mut step);
        assert_eq!(step["title"].as_str().unwrap().encode_utf16().count(), 200);
        let mut failed = json!({ "error": "🦦".repeat(1500) });
        fit_event("run.failed", &mut failed);
        let error = failed["error"].as_str().unwrap();
        assert!(error.encode_utf16().count() <= 2000 && error.ends_with('…'));
        let otters = "🦦".repeat(10);
        let split = pieces(&otters, 5);
        assert_eq!(split, ["🦦🦦", "🦦🦦", "🦦🦦", "🦦🦦", "🦦🦦"]);
        assert_eq!(pieces("abc", 5), ["abc"]);
    }

    #[test]
    fn keeps_characters_split_between_reads_whole() {
        let line = "{\"text\":\"otter 🦦 é\"}\n".as_bytes();
        let mut lines = Vec::new();
        let mut splitter = LineSplitter::new(1024);
        // One byte at a time: every multibyte character arrives in pieces.
        for byte in line {
            lines.extend(splitter.push(std::slice::from_ref(byte)));
        }
        assert_eq!(lines, vec!["{\"text\":\"otter 🦦 é\"}".to_string()]);
    }

    #[test]
    fn drops_lines_over_the_limit_and_carries_on() {
        let mut splitter = LineSplitter::new(16);
        let mut lines = splitter.push(b"short\r\n");
        lines.extend(splitter.push(&[b'x'; 40]));
        lines.extend(splitter.push(&[b'x'; 40]));
        lines.extend(splitter.push(b"xx\nnext\npartial"));
        assert_eq!(lines, ["short", "next"]);
        assert_eq!(splitter.dropped, 1);
        assert_eq!(splitter.finish().as_deref(), Some("partial"));
        let mut endless = LineSplitter::new(4);
        assert!(endless.push(b"123456789").is_empty());
        assert_eq!(endless.finish(), None);
        assert_eq!(endless.dropped, 1);
    }
}
