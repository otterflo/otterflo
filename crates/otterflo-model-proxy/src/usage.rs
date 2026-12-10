//! Token counts from model responses as the model proxy streams them through: plain JSON, or
//! server-sent events. A JSON answer of any size is read for its usage (a scanner keeps only
//! the usage object, not the body), and the reader says whether it saw a call's final counts,
//! so the proxy can charge a call whose usage it could not read at its worst case instead of
//! letting it through uncounted.
//! - Anthropic: `{ input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens }`,
//!   in `message_start` (input, not final) and `message_delta` (final) while streaming.
//! - OpenAI Chat Completions: `{ prompt_tokens, completion_tokens, prompt_tokens_details.cached_tokens }`,
//!   in the last chunk while streaming (the proxy asks for it with `stream_options.include_usage`).
//! - OpenAI Responses: `{ input_tokens, output_tokens, input_tokens_details.cached_tokens }`, in
//!   `response.completed` (or `incomplete`, `failed`) while streaming.

use crate::pricing::StepUsage;
use serde_json::Value;

/// One server-sent event line longer than this is skipped.
const MAX_LINE_BYTES: usize = 4 * 1024 * 1024;
/// A usage object larger than this is not a usage object.
const MAX_CAPTURE_BYTES: usize = 64 * 1024;
/// Keys longer than this are not the keys the scanner looks for.
const MAX_KEY_BYTES: usize = 32;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Counts {
    input: u64,
    output: u64,
    cached: u64,
    writes: u64,
    /// The writes' split as the provider gave it, five minutes' and an hour's: Anthropic's
    /// `message_start` carries it and its `message_delta` doesn't. None: this event didn't say.
    split: Option<(u64, u64)>,
    searches: u64,
}

fn count(value: Option<&Value>) -> u64 {
    match value.and_then(Value::as_f64) {
        Some(n) if n.is_finite() && n > 0.0 => n.floor() as u64,
        _ => 0,
    }
}

fn counts_of(usage: Option<&Value>) -> Option<Counts> {
    let u = usage?.as_object()?;
    let has = |key: &str| u.contains_key(key);
    // Anthropic's web searches, priced per search.
    let searches = count(
        u.get("server_tool_use")
            .and_then(|t| t.get("web_search_requests")),
    );
    if has("prompt_tokens") || has("completion_tokens") {
        // Chat Completions: prompt_tokens includes cached ones; completion_tokens includes reasoning.
        let cached = count(
            u.get("prompt_tokens_details")
                .and_then(|d| d.get("cached_tokens")),
        );
        // Gemini's OpenAI-compatible API may leave thinking out of completion_tokens but not out
        // of total_tokens, and bills it as output: count whichever is more.
        let input = count(u.get("prompt_tokens"));
        let output = count(u.get("completion_tokens"))
            .max(count(u.get("total_tokens")).saturating_sub(input));
        return Some(Counts {
            input,
            output,
            cached,
            ..Default::default()
        });
    }
    if has("cache_read_input_tokens") || has("cache_creation_input_tokens") {
        // Anthropic: input_tokens leaves out cache reads and writes. Writes for an hour cost more;
        // the split says which were, when the event has it ([`hour_writes`]).
        let read = count(u.get("cache_read_input_tokens"));
        let writes = count(u.get("cache_creation_input_tokens"));
        let split = u
            .get("cache_creation")
            .and_then(Value::as_object)
            .map(|split| {
                (
                    count(split.get("ephemeral_5m_input_tokens")),
                    count(split.get("ephemeral_1h_input_tokens")),
                )
            });
        let input = count(u.get("input_tokens")) + read + writes;
        return Some(Counts {
            input,
            output: count(u.get("output_tokens")),
            cached: read,
            writes,
            split,
            searches,
        });
    }
    if has("input_tokens") || has("output_tokens") || searches > 0 {
        // Responses (input_tokens includes cached ones), or Anthropic without cache fields.
        let cached = count(
            u.get("input_tokens_details")
                .and_then(|d| d.get("cached_tokens")),
        );
        return Some(Counts {
            input: count(u.get("input_tokens")),
            output: count(u.get("output_tokens")),
            cached,
            searches,
            ..Default::default()
        });
    }
    None
}

/// Of a call's cache writes, the ones that count as written for an hour, the dearer: the hour's in
/// the provider's split, and any writes the split doesn't name as five minutes'. With no split
/// from any event, every write.
fn hour_writes(writes: u64, split: Option<(u64, u64)>) -> u64 {
    match split {
        Some((five_minutes, hour)) => writes.saturating_sub(five_minutes).max(hour).min(writes),
        None => writes,
    }
}

fn max_counts(a: Option<Counts>, b: Option<Counts>) -> Option<Counts> {
    match (a, b) {
        (Some(a), Some(b)) => Some(Counts {
            input: a.input.max(b.input),
            output: a.output.max(b.output),
            cached: a.cached.max(b.cached),
            writes: a.writes.max(b.writes),
            // A split one event gave wins over one that gave none.
            split: match (a.split, b.split) {
                (Some(a), Some(b)) => Some((a.0.max(b.0), a.1.max(b.1))),
                (a, b) => a.or(b),
            },
            searches: a.searches.max(b.searches),
        }),
        (a, b) => a.or(b),
    }
}

/// What a response said about its tokens.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Reading {
    /// The counts seen, final or not.
    pub usage: Option<StepUsage>,
    /// The response carried the call's final counts. A stream cut short, or an answer whose
    /// usage could not be read, has none.
    pub complete: bool,
    /// What a stream wrote before it ended, in output tokens, estimated from its deltas (text,
    /// thinking and tool input): for a call a stop cut short, whose final counts never came.
    pub streamed_output_tokens: u64,
    /// Its client stopped reading before the provider ended the answer or broke it off
    /// ([`crate::stream::Metered`] dropped part way). A streamed answer's provider stops writing
    /// once its connection closes; one that isn't streamed is finished there whatever happens.
    pub cut: bool,
}

/// A streamed delta's characters per output token, low so the estimate errs high.
const CHARS_PER_STREAMED_TOKEN: u64 = 3;

/// Reads a response as it passes through and says how many tokens it used.
pub struct UsageReader {
    streaming: bool,
    scanner: JsonScanner,
    line: Vec<u8>,
    skip_line: bool,
    partial: Option<Counts>,
    last: Option<Counts>,
    /// Delta events seen, and their characters (text, thinking, tool input).
    deltas: u64,
    delta_chars: u64,
}

/// The characters of every string inside a delta: Anthropic's `delta.text`, `thinking` and
/// `partial_json`, Chat Completions' `choices[].delta` content and tool arguments, the Responses
/// API's `delta` string.
fn delta_chars(value: &Value) -> u64 {
    match value {
        Value::String(text) => text.chars().count() as u64,
        Value::Array(items) => items.iter().map(delta_chars).sum(),
        Value::Object(fields) => fields
            .iter()
            .filter(|(key, _)| {
                key.as_str() != "type" && key.as_str() != "id" && key.as_str() != "signature"
            })
            .map(|(_, value)| delta_chars(value))
            .sum(),
        _ => 0,
    }
}

impl UsageReader {
    pub fn new(content_type: Option<&str>) -> Self {
        let streaming = content_type
            .unwrap_or("")
            .to_lowercase()
            .contains("text/event-stream");
        Self {
            streaming,
            scanner: JsonScanner::default(),
            line: Vec::new(),
            skip_line: false,
            partial: None,
            last: None,
            deltas: 0,
            delta_chars: 0,
        }
    }

    pub fn push(&mut self, chunk: &[u8]) {
        if !self.streaming {
            self.scanner.push(chunk);
            return;
        }
        let mut rest = chunk;
        while !rest.is_empty() {
            match rest.iter().position(|b| *b == b'\n') {
                None => {
                    if !self.skip_line {
                        self.line.extend_from_slice(rest);
                        if self.line.len() > MAX_LINE_BYTES {
                            self.line.clear();
                            self.skip_line = true;
                        }
                    }
                    return;
                }
                Some(newline) => {
                    if self.skip_line {
                        self.skip_line = false;
                    } else {
                        self.line.extend_from_slice(&rest[..newline]);
                        let line = std::mem::take(&mut self.line);
                        self.event(&line);
                    }
                    self.line.clear();
                    rest = &rest[newline + 1..];
                }
            }
        }
    }

    /// The call's usage once the response has ended (or was cut off).
    pub fn end(&mut self) -> Reading {
        if !self.streaming {
            let found = self.scanner.usage();
            self.last = max_counts(self.last, found);
        } else if !self.line.is_empty() && !self.skip_line {
            let line = std::mem::take(&mut self.line);
            self.event(&line);
        }
        self.line.clear();
        let counts = max_counts(self.partial, self.last);
        Reading {
            usage: counts.map(|c| {
                let cached = c.cached.min(c.input);
                let writes = c.writes.min(c.input - cached);
                StepUsage {
                    input_tokens: c.input,
                    output_tokens: c.output,
                    cached_input_tokens: cached,
                    cache_write_tokens: writes,
                    cache_write_1h_tokens: hour_writes(writes, c.split),
                    web_searches: c.searches,
                }
            }),
            complete: self.last.is_some(),
            streamed_output_tokens: self
                .delta_chars
                .div_ceil(CHARS_PER_STREAMED_TOKEN)
                .max(self.deltas),
            cut: false,
        }
    }

    fn event(&mut self, line: &[u8]) {
        let line = String::from_utf8_lossy(line);
        let trimmed = line.strip_suffix('\r').unwrap_or(&line);
        let Some(data) = trimmed.strip_prefix("data:") else {
            return;
        };
        let data = data.trim();
        if data.is_empty() || data == "[DONE]" {
            return;
        }
        let Ok(parsed) = serde_json::from_str::<Value>(data) else {
            return;
        };
        if !parsed.is_object() {
            return;
        }
        // Chat Completions' last chunk and Anthropic's message_delta carry the final `usage`; the
        // Responses API's last events carry `response.usage`. Anthropic's message_start has
        // `message.usage`: the input, and output only so far.
        self.last = max_counts(self.last, counts_of(parsed.get("usage")));
        self.last = max_counts(
            self.last,
            counts_of(parsed.get("response").and_then(|r| r.get("usage"))),
        );
        self.partial = max_counts(
            self.partial,
            counts_of(parsed.get("message").and_then(|m| m.get("usage"))),
        );
        // What it wrote so far, for a call cut short (`Reading::streamed_output_tokens`).
        let mut chars = parsed.get("delta").map(delta_chars).unwrap_or(0);
        if let Some(choices) = parsed.get("choices").and_then(Value::as_array) {
            chars += choices
                .iter()
                .filter_map(|choice| choice.get("delta"))
                .map(delta_chars)
                .sum::<u64>();
        }
        if chars > 0 {
            self.deltas += 1;
            self.delta_chars += chars;
        }
    }
}

/// Finds `usage` and `response.usage` in a JSON object of any size, as it streams by, and keeps
/// only those objects' bytes.
#[derive(Default)]
struct JsonScanner {
    /// The outermost open containers, at most `TRACKED_DEPTH` of them: for objects, the key whose
    /// value comes next (None if it was too long). Only they can lead to `usage`.
    stack: Vec<Container>,
    /// Open containers below those, only counted, so deep nesting costs no memory.
    deep: usize,
    in_string: bool,
    escape: bool,
    /// The string being read is a key.
    in_key: bool,
    key: Vec<u8>,
    key_too_long: bool,
    /// The bytes of the usage object being read, and the depth where it ends.
    capture: Option<(usize, Vec<u8>, bool)>,
    top: Option<Vec<u8>>,
    nested: Option<Vec<u8>>,
}

enum Container {
    Object {
        key: Option<Vec<u8>>,
        expect_key: bool,
    },
    Array,
}

/// How many outer containers the scanner keeps: `usage` sits at most in `response`, two deep.
const TRACKED_DEPTH: usize = 2;

impl JsonScanner {
    fn depth(&self) -> usize {
        self.stack.len() + self.deep
    }

    /// Opens a container: kept while the outer levels are tracked, counted below them.
    fn open(&mut self, container: Container) {
        if self.deep == 0 && self.stack.len() < TRACKED_DEPTH {
            self.stack.push(container);
        } else {
            self.deep += 1;
        }
    }

    fn push(&mut self, chunk: &[u8]) {
        for &byte in chunk {
            if let Some((_, bytes, _)) = &mut self.capture {
                if bytes.len() < MAX_CAPTURE_BYTES {
                    bytes.push(byte);
                } else {
                    self.capture = None;
                }
            }
            if self.in_string {
                if self.escape {
                    self.escape = false;
                } else if byte == b'\\' {
                    self.escape = true;
                } else if byte == b'"' {
                    self.in_string = false;
                    if self.in_key {
                        self.in_key = false;
                        let key = (!self.key_too_long).then(|| std::mem::take(&mut self.key));
                        if let Some(Container::Object {
                            key: current,
                            expect_key,
                        }) = self.stack.last_mut()
                        {
                            *current = key;
                            *expect_key = false;
                        }
                    }
                } else if self.in_key {
                    if self.key.len() < MAX_KEY_BYTES {
                        self.key.push(byte);
                    } else {
                        self.key_too_long = true;
                    }
                }
                continue;
            }
            match byte {
                b'"' => {
                    self.in_string = true;
                    let expects_key = self.deep == 0
                        && matches!(
                            self.stack.last(),
                            Some(Container::Object {
                                expect_key: true,
                                ..
                            })
                        );
                    if expects_key {
                        self.in_key = true;
                        self.key.clear();
                        self.key_too_long = false;
                    }
                }
                b'{' => {
                    let target = self.target();
                    self.open(Container::Object {
                        key: None,
                        expect_key: true,
                    });
                    if let Some(top_level) = target
                        && self.capture.is_none()
                    {
                        self.capture = Some((self.depth(), vec![b'{'], top_level));
                    }
                }
                b'[' => self.open(Container::Array),
                b'}' | b']' => {
                    let depth = self.depth();
                    if self.deep > 0 {
                        self.deep -= 1;
                    } else {
                        self.stack.pop();
                    }
                    if let Some((end, _, _)) = &self.capture
                        && *end == depth
                    {
                        let (_, bytes, top_level) = self.capture.take().unwrap_or_default();
                        if top_level {
                            self.top.get_or_insert(bytes)
                        } else {
                            self.nested.get_or_insert(bytes)
                        };
                    }
                }
                b',' if self.deep == 0 => {
                    if let Some(Container::Object { expect_key, key }) = self.stack.last_mut() {
                        *expect_key = true;
                        *key = None;
                    }
                }
                _ => {}
            }
        }
    }

    /// Whether an object starting now is `usage` (true) or `response.usage` (false).
    fn target(&self) -> Option<bool> {
        if self.deep > 0 {
            return None;
        }
        fn key(container: &Container) -> Option<&[u8]> {
            match container {
                Container::Object { key: Some(key), .. } => Some(key.as_slice()),
                _ => None,
            }
        }
        match self.stack.as_slice() {
            [only] if key(only) == Some(b"usage") => Some(true),
            [first, second] if key(first) == Some(b"response") && key(second) == Some(b"usage") => {
                Some(false)
            }
            _ => None,
        }
    }

    fn usage(&self) -> Option<Counts> {
        let parse = |bytes: &Option<Vec<u8>>| {
            bytes
                .as_ref()
                .and_then(|b| serde_json::from_slice::<Value>(b).ok())
        };
        counts_of(parse(&self.top).as_ref()).or_else(|| counts_of(parse(&self.nested).as_ref()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn usage(input: u64, output: u64, cached: u64) -> Option<StepUsage> {
        Some(StepUsage::tokens(input, output, cached))
    }

    fn complete(input: u64, output: u64, cached: u64) -> Reading {
        Reading {
            usage: usage(input, output, cached),
            complete: true,
            streamed_output_tokens: 0,
            cut: false,
        }
    }

    #[derive(serde::Deserialize)]
    struct Cases {
        usage: Vec<UsageCase>,
    }

    #[derive(serde::Deserialize)]
    struct UsageCase {
        name: String,
        api: String,
        /// Each event's data, or `[DONE]`.
        events: Vec<Value>,
        usage: Option<CaseCounts>,
        complete: bool,
    }

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct CaseCounts {
        input_tokens: u64,
        output_tokens: u64,
        cached_input_tokens: u64,
        cache_write_tokens: u64,
        cache_write1h_tokens: u64,
        web_searches: u64,
    }

    /// A case's events as a provider streams them: `event:` with the data's `type` when it has
    /// one, then `data:`.
    fn stream_of(events: &[Value]) -> String {
        let mut stream = String::new();
        for event in events {
            if let Some(kind) = event.get("type").and_then(Value::as_str) {
                stream.push_str(&format!("event: {kind}\n"));
            }
            match event.as_str() {
                Some(text) => stream.push_str(&format!("data: {text}\n\n")),
                None => stream.push_str(&format!("data: {event}\n\n")),
            }
        }
        stream
    }

    /// The cases the API's stream reader runs too (packages/model-prices/cases.json, `usage`;
    /// apps/api/src/search-answers/lib/__tests__/model-stream.spec.ts), for the APIs it calls.
    #[test]
    fn reads_usage_as_the_shared_cases_say() {
        let cases: Cases =
            serde_json::from_str(include_str!("../../../packages/model-prices/cases.json"))
                .unwrap();
        assert!(cases.usage.len() >= 8);
        for case in cases.usage {
            assert!(
                ["anthropic", "chat", "responses"].contains(&case.api.as_str()),
                "{}",
                case.name
            );
            let mut reader = UsageReader::new(Some("text/event-stream"));
            for chunk in stream_of(&case.events).as_bytes().chunks(7) {
                reader.push(chunk);
            }
            let reading = reader.end();
            let expected = case.usage.map(|c| StepUsage {
                input_tokens: c.input_tokens,
                output_tokens: c.output_tokens,
                cached_input_tokens: c.cached_input_tokens,
                cache_write_tokens: c.cache_write_tokens,
                cache_write_1h_tokens: c.cache_write1h_tokens,
                web_searches: c.web_searches,
            });
            assert_eq!(reading.usage, expected, "{}", case.name);
            assert_eq!(reading.complete, case.complete, "{}", case.name);
        }
    }

    #[test]
    fn counts_thinking_that_a_chat_answer_leaves_out_of_completion_tokens() {
        // Gemini's OpenAI-compatible API: thinking is in total_tokens, billed as output.
        let gemini =
            json!({ "prompt_tokens": 1000, "completion_tokens": 50, "total_tokens": 1350 });
        let counts = counts_of(Some(&gemini)).unwrap();
        assert_eq!((counts.input, counts.output), (1000, 350));
        // OpenAI's own totals add up, so nothing changes there.
        let openai =
            json!({ "prompt_tokens": 1000, "completion_tokens": 50, "total_tokens": 1050 });
        assert_eq!(counts_of(Some(&openai)).unwrap().output, 50);
        assert_eq!(
            counts_of(Some(&json!({ "prompt_tokens": 9, "completion_tokens": 4 })))
                .unwrap()
                .output,
            4
        );
    }

    #[test]
    fn keeps_no_more_than_two_levels_however_deep_the_answer_nests() {
        // Megabytes of `[` would otherwise take a stack entry each.
        let mut scanner = JsonScanner::default();
        scanner.push(b"{\"a\":");
        for _ in 0..1_000 {
            scanner.push(&[b'['; 1_000]);
        }
        assert!(scanner.stack.len() <= TRACKED_DEPTH);
        assert_eq!(scanner.deep, 999_999);
        for _ in 0..1_000 {
            scanner.push(&[b']'; 1_000]);
        }
        // Usage after deep nesting, and inside `response`, with objects of its own, still counts.
        scanner.push(br#","usage":{"input_tokens":12,"output_tokens":3,"cache_creation":{"ephemeral_1h_input_tokens":4}}}"#);
        let counts = scanner.usage().unwrap();
        assert_eq!((counts.input, counts.output), (12, 3));
        let mut nested = JsonScanner::default();
        nested.push(br#"{"response":{"output":[[[[{"usage":{"input_tokens":99}}]]]],"usage":{"input_tokens":7,"output_tokens":1}}}"#);
        let counts = nested.usage().unwrap();
        assert_eq!((counts.input, counts.output), (7, 1));
    }

    #[test]
    fn reads_plain_json_bodies_and_ignores_bodies_without_usage() {
        let mut json = UsageReader::new(Some("application/json"));
        json.push(br#"{"usage":{"input_tokens":5,"#);
        json.push(br#""output_tokens":6}}"#);
        assert_eq!(json.end(), complete(5, 6, 0));
        let mut none = UsageReader::new(Some("application/json"));
        none.push(br#"{"id":"x"}"#);
        assert_eq!(
            none.end(),
            Reading {
                usage: None,
                complete: false,
                streamed_output_tokens: 0,
                cut: false
            }
        );
        let mut broken = UsageReader::new(Some("text/event-stream"));
        broken.push(b"data: {not json}\n\ndata: [DONE]\n\n");
        assert_eq!(
            broken.end(),
            Reading {
                usage: None,
                complete: false,
                streamed_output_tokens: 0,
                cut: false
            }
        );
    }

    #[test]
    fn reads_events_split_across_chunks() {
        let mut reader = UsageReader::new(Some("text/event-stream; charset=utf-8"));
        let event = "data: {\"usage\":{\"prompt_tokens\":9,\"completion_tokens\":4}}\n\n";
        for chunk in event.as_bytes().chunks(7) {
            reader.push(chunk);
        }
        assert_eq!(reader.end(), complete(9, 4, 0));
    }

    #[test]
    fn counts_anthropic_streams_and_knows_a_stream_cut_short() {
        let start = b"event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":1000,\"output_tokens\":1,\"cache_read_input_tokens\":200,\"cache_creation_input_tokens\":0}}}\n\n";
        let mut reader = UsageReader::new(Some("text/event-stream"));
        reader.push(start);
        reader.push(b"event: message_delta\ndata: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":40}}\n\n");
        assert_eq!(reader.end(), complete(1200, 40, 200));
        // Cut off after message_start: the input is known, the output is not.
        let mut cut = UsageReader::new(Some("text/event-stream"));
        cut.push(start);
        assert_eq!(
            cut.end(),
            Reading {
                usage: usage(1200, 1, 200),
                complete: false,
                streamed_output_tokens: 0,
                cut: false
            }
        );
    }

    #[test]
    fn counts_cache_writes_and_web_searches() {
        let mut reader = UsageReader::new(Some("application/json"));
        reader.push(br#"{"usage":{"input_tokens":100,"output_tokens":10,"cache_read_input_tokens":50,"cache_creation_input_tokens":400,"cache_creation":{"ephemeral_5m_input_tokens":300,"ephemeral_1h_input_tokens":100},"server_tool_use":{"web_search_requests":2}}}"#);
        let expected = StepUsage {
            input_tokens: 550,
            output_tokens: 10,
            cached_input_tokens: 50,
            cache_write_tokens: 400,
            cache_write_1h_tokens: 100,
            web_searches: 2,
        };
        assert_eq!(
            reader.end(),
            Reading {
                usage: Some(expected),
                complete: true,
                streamed_output_tokens: 0,
                cut: false
            }
        );
        // Without the split, every write counts as written for an hour.
        let mut unsplit = UsageReader::new(Some("application/json"));
        unsplit.push(
            br#"{"usage":{"input_tokens":1,"output_tokens":1,"cache_creation_input_tokens":40}}"#,
        );
        let usage = unsplit.end().usage.unwrap();
        assert_eq!(
            (usage.cache_write_tokens, usage.cache_write_1h_tokens),
            (40, 40)
        );
    }

    #[test]
    fn counts_the_last_chat_completions_chunk_and_responses_completed() {
        let mut chat = UsageReader::new(Some("text/event-stream"));
        chat.push(b"data: {\"choices\":[{\"delta\":{\"content\":\"Hi\"}}]}\n\n");
        chat.push(b"data: {\"choices\":[],\"usage\":{\"prompt_tokens\":1200,\"completion_tokens\":40,\"prompt_tokens_details\":{\"cached_tokens\":200}}}\n\ndata: [DONE]\n\n");
        // The "Hi" it streamed counts only if the stream is cut: its final counts came.
        assert_eq!(
            chat.end(),
            Reading {
                streamed_output_tokens: 1,
                ..complete(1200, 40, 200)
            }
        );
        let mut responses = UsageReader::new(Some("text/event-stream"));
        responses.push(b"event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"usage\":null}}\n\n");
        responses.push(b"event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"usage\":{\"input_tokens\":500,\"output_tokens\":60,\"input_tokens_details\":{\"cached_tokens\":100}}}}");
        assert_eq!(responses.end(), complete(500, 60, 100));
    }

    #[test]
    fn skips_lines_that_are_too_long() {
        let mut reader = UsageReader::new(Some("text/event-stream"));
        reader.push(b"data: ");
        reader.push(&vec![b'x'; MAX_LINE_BYTES + 10]);
        reader.push(b"\ndata: {\"usage\":{\"prompt_tokens\":1,\"completion_tokens\":2}}\n");
        assert_eq!(reader.end(), complete(1, 2, 0));
    }

    #[test]
    fn finds_the_usage_of_a_json_answer_of_any_size() {
        // 20 MiB of content before the usage, with braces, quotes and a decoy inside strings.
        let filler = "{\\\"usage\\\":{\\\"input_tokens\\\":1}} ".repeat(21 * 1024 * 1024 / 33);
        let body = format!(
            r#"{{"id":"msg_1","content":[{{"type":"text","text":"{filler}"}}],"metadata":{{"usage":{{"input_tokens":7}}}},"usage":{{"input_tokens":12000,"output_tokens":300}}}}"#
        );
        assert!(body.len() > 20 * 1024 * 1024);
        let mut reader = UsageReader::new(Some("application/json"));
        for chunk in body.as_bytes().chunks(64 * 1024) {
            reader.push(chunk);
        }
        assert_eq!(reader.end(), complete(12000, 300, 0));
    }

    #[test]
    fn finds_response_usage_and_prefers_the_top_level() {
        let mut nested = UsageReader::new(Some("application/json"));
        nested.push(br#"{"response":{"id":"r","usage":{"input_tokens":3,"output_tokens":4}}}"#);
        assert_eq!(nested.end(), complete(3, 4, 0));
        let mut both = UsageReader::new(Some("application/json"));
        both.push(br#"{"response":{"usage":{"input_tokens":3,"output_tokens":4}},"usage":{"prompt_tokens":5,"completion_tokens":6}}"#);
        assert_eq!(both.end(), complete(5, 6, 0));
    }

    #[test]
    fn says_when_an_answer_carries_no_usage_it_can_read() {
        for body in [
            &b"not json at all"[..],
            br#"{"usage":"#,
            br#"{"usage":{"input_tokens":"#,
            br#"[{"usage":{"input_tokens":1}}]"#,
        ] {
            let mut reader = UsageReader::new(Some("application/json"));
            reader.push(body);
            assert!(!reader.end().complete, "{}", String::from_utf8_lossy(body));
        }
    }
}
