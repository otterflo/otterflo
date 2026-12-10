//! A model call's body on its way out: parsed into its top-level fields, checked against what a
//! call may hold (`calls.rs`), and written afresh from the checked fields, never from the
//! agent's bytes.

use crate::calls::{self, Allowance, Entries, Shape};
use crate::routes::Api;
use crate::{DEFAULT_MAX_OUTPUT_TOKENS, MIN_OUTPUT_TOKENS};
use serde::de::{Deserializer, MapAccess, Visitor};
use serde_json::Value;
use serde_json::value::RawValue;
use std::fmt;

/// The least `thinking.budget_tokens` Anthropic takes.
const MIN_THINKING_TOKENS: u64 = 1_024;

/// Why a body that isn't a JSON object is refused.
pub const NOT_A_JSON_OBJECT: &str = "A model call must send a JSON object.";

/// A JSON object's top-level entries, in order, with their values as they were written.
struct TopLevel(Entries);

impl<'de> serde::Deserialize<'de> for TopLevel {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = TopLevel;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("a JSON object")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<TopLevel, A::Error> {
                let mut entries = Vec::new();
                while let Some((key, value)) = map.next_entry::<String, Box<RawValue>>()? {
                    entries.push((key, value));
                }
                Ok(TopLevel(entries))
            }
        }
        deserializer.deserialize_map(V)
    }
}

/// The body that goes out: the checked fields, in the agent's order, written afresh.
pub struct Outgoing(pub Vec<(String, Value)>);

impl Outgoing {
    pub fn value(&self, key: &str) -> Option<&Value> {
        self.0.iter().find(|(k, _)| k == key).map(|(_, v)| v)
    }

    pub fn set(&mut self, key: &str, value: Value) {
        match self.0.iter_mut().find(|(k, _)| k == key) {
            Some(entry) => entry.1 = value,
            None => self.0.push((key.to_string(), value)),
        }
    }

    pub fn to_bytes(&self) -> Vec<u8> {
        let mut out = String::from("{");
        for (i, (key, value)) in self.0.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str(&serde_json::to_string(key).unwrap_or_default());
            out.push(':');
            out.push_str(&serde_json::to_string(value).unwrap_or_default());
        }
        out.push('}');
        out.into_bytes()
    }
}

/// A checked model call, ready to go out.
pub struct Call {
    pub body: Outgoing,
    /// The most output tokens it may write, every choice together ([`DEFAULT_MAX_OUTPUT_TOKENS`]
    /// when it names no limit).
    pub max_output_tokens: u64,
    /// Input the provider may add on its side: search results and fetched pages.
    pub web_input_tokens: u64,
    /// Web searches it may run.
    pub web_searches: u64,
}

impl Call {
    /// The model the call names.
    pub fn model(&self) -> Option<&str> {
        self.body.value("model").and_then(Value::as_str)
    }

    pub fn set_model(&mut self, model: &str) {
        self.body.set("model", Value::String(model.to_string()));
    }

    /// OpenAI-style streams report their usage at the end only when asked: a streamed Chat
    /// Completions call asks for it (`stream_options.include_usage`).
    pub fn ask_for_stream_usage(&mut self, api: Api, path: &str) {
        if api == Api::OpenAi
            && path == "/chat/completions"
            && self.body.value("stream") == Some(&Value::Bool(true))
        {
            let mut options = match self.body.value("stream_options") {
                Some(Value::Object(options)) => options.clone(),
                _ => serde_json::Map::new(),
            };
            options.insert("include_usage".into(), Value::Bool(true));
            self.body.set("stream_options", Value::Object(options));
        }
    }

    pub fn to_bytes(&self) -> Vec<u8> {
        self.body.to_bytes()
    }

    /// Lowers the most output tokens the call may write, every choice together, to `cap`, when it
    /// asks for more (contracts/spend.md, "Sizing holds"). The limit goes where the API reads it:
    /// Anthropic's `max_tokens`, with a `thinking.budget_tokens` that wouldn't fit under it
    /// halved; Chat Completions' `max_completion_tokens` or `max_tokens`, whichever the call used
    /// (both when it used both; `max_completion_tokens` when `completion_field` and it used
    /// neither, else `max_tokens`), each of `n` choices getting an equal share; the Responses
    /// API's `max_output_tokens`. Returns the call's new limit, every choice together.
    pub fn cap_output_tokens(&mut self, shape: Shape, cap: u64, completion_field: bool) -> u64 {
        let cap = cap.max(1);
        if cap >= self.max_output_tokens {
            return self.max_output_tokens;
        }
        match shape {
            Shape::Messages => {
                self.body.set("max_tokens", Value::from(cap));
                if let Some(Value::Object(thinking)) = self.body.value("thinking")
                    && thinking.get("type").and_then(Value::as_str) == Some("enabled")
                    && thinking
                        .get("budget_tokens")
                        .and_then(Value::as_u64)
                        .is_some_and(|budget| budget >= cap)
                {
                    let mut thinking = thinking.clone();
                    let budget = (cap / 2).max(MIN_THINKING_TOKENS).min(cap - 1);
                    thinking.insert("budget_tokens".into(), Value::from(budget));
                    self.body.set("thinking", Value::Object(thinking));
                }
                self.max_output_tokens = cap;
            }
            Shape::ChatCompletions => {
                let choices = self
                    .body
                    .value("n")
                    .and_then(Value::as_f64)
                    .filter(|n| n.is_finite() && *n >= 1.0)
                    .map_or(1, |n| n.floor() as u64);
                let each = (cap / choices).max(1);
                let completion = self.body.value("max_completion_tokens").is_some();
                let plain = self.body.value("max_tokens").is_some();
                if completion || (!plain && completion_field) {
                    self.body.set("max_completion_tokens", Value::from(each));
                }
                if plain || (!completion && !completion_field) {
                    self.body.set("max_tokens", Value::from(each));
                }
                self.max_output_tokens = each.saturating_mul(choices);
            }
            Shape::Responses => {
                self.body.set("max_output_tokens", Value::from(cap));
                self.max_output_tokens = cap;
            }
        }
        self.max_output_tokens
    }

    /// The least a call's output may be lowered to: [`MIN_OUTPUT_TOKENS`], or what it asks when
    /// that is less.
    pub fn floor_output_tokens(&self) -> u64 {
        self.max_output_tokens.min(MIN_OUTPUT_TOKENS)
    }

    /// The images it sends inline, for its worst case ([`crate::pricing::InlineImages`]).
    pub fn inline_images(&self) -> crate::pricing::InlineImages {
        let mut all = crate::pricing::InlineImages::default();
        for (_, value) in &self.body.0 {
            let found = crate::pricing::InlineImages::find(value);
            all.count += found.count;
            all.bytes += found.bytes;
        }
        all
    }
}

/// Parses and checks a call's body (`calls.rs`). Err: why it is refused, for a `400`.
pub fn parse(raw: &[u8], shape: Shape, allowance: Allowance) -> Result<Call, String> {
    let parsed: TopLevel =
        serde_json::from_slice(raw).map_err(|_| NOT_A_JSON_OBJECT.to_string())?;
    let checked = calls::check(shape, parsed.0, allowance)?;
    Ok(Call {
        body: Outgoing(checked.entries),
        max_output_tokens: checked
            .max_output_tokens
            .unwrap_or(DEFAULT_MAX_OUTPUT_TOKENS),
        web_input_tokens: checked.web_input_tokens,
        web_searches: checked.web_searches,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const OFF: Allowance = Allowance {
        web: false,
        priced_search: true,
    };

    #[test]
    fn writes_the_checked_call_afresh_and_sets_its_model() {
        let raw = br#"{"model":"asked","max_tokens":100,"messages":[{"role":"user","content":"hi"}],"unknown":1}"#;
        let mut call = parse(raw, Shape::Messages, OFF).unwrap();
        assert_eq!(call.model(), Some("asked"));
        assert_eq!(call.max_output_tokens, 100);
        call.set_model("claude-sonnet-5-5");
        let out: Value = serde_json::from_slice(&call.to_bytes()).unwrap();
        assert_eq!(out["model"], "claude-sonnet-5-5");
        assert!(out.get("unknown").is_none());
    }

    #[test]
    fn refuses_what_is_not_a_json_object_and_what_the_check_refuses() {
        assert_eq!(
            parse(b"[1]", Shape::Messages, OFF).err().as_deref(),
            Some(NOT_A_JSON_OBJECT)
        );
        let mcp = json!({ "model": "m", "messages": [], "mcp_servers": [{ "url": "https://x.example" }] });
        assert!(parse(mcp.to_string().as_bytes(), Shape::Messages, OFF).is_err());
    }

    #[test]
    fn asks_streamed_chat_calls_for_their_usage() {
        let raw = br#"{"model":"m","messages":[],"stream":true,"stream_options":{"x":1}}"#;
        let mut call = parse(raw, Shape::ChatCompletions, OFF).unwrap();
        call.ask_for_stream_usage(Api::OpenAi, "/chat/completions");
        assert_eq!(call.max_output_tokens, DEFAULT_MAX_OUTPUT_TOKENS);
        let out: Value = serde_json::from_slice(&call.to_bytes()).unwrap();
        assert_eq!(out["stream_options"]["include_usage"], true);
    }

    #[test]
    fn lowers_the_output_limit_where_each_api_reads_it() {
        let raw = br#"{"model":"m","max_tokens":64000,"messages":[],"thinking":{"type":"enabled","budget_tokens":32000}}"#;
        let mut call = parse(raw, Shape::Messages, OFF).unwrap();
        assert_eq!(call.floor_output_tokens(), MIN_OUTPUT_TOKENS);
        assert_eq!(
            call.cap_output_tokens(Shape::Messages, 12_000, false),
            12_000
        );
        let out: Value = serde_json::from_slice(&call.to_bytes()).unwrap();
        assert_eq!(out["max_tokens"], 12_000);
        assert_eq!(out["thinking"]["budget_tokens"], 6_000);
        // A thinking budget that fits stays as it is.
        let raw = br#"{"model":"m","max_tokens":64000,"messages":[],"thinking":{"type":"enabled","budget_tokens":2000}}"#;
        let mut call = parse(raw, Shape::Messages, OFF).unwrap();
        call.cap_output_tokens(Shape::Messages, 5_000, false);
        let out: Value = serde_json::from_slice(&call.to_bytes()).unwrap();
        assert_eq!(out["thinking"]["budget_tokens"], 2_000);
        // Adaptive thinking has no budget: it and its effort go as they are (contracts/model-routing.md, "Effort").
        let raw = br#"{"model":"m","max_tokens":64000,"messages":[],"thinking":{"type":"adaptive"},"output_config":{"effort":"max"}}"#;
        let mut call = parse(raw, Shape::Messages, OFF).unwrap();
        call.cap_output_tokens(Shape::Messages, 5_000, false);
        let out: Value = serde_json::from_slice(&call.to_bytes()).unwrap();
        assert_eq!(out["thinking"], serde_json::json!({ "type": "adaptive" }));
        assert_eq!(out["output_config"], serde_json::json!({ "effort": "max" }));
        assert_eq!(out["max_tokens"], 5_000);
        // A limit already below the cap stays.
        let mut small = parse(
            br#"{"model":"m","max_tokens":100,"messages":[]}"#,
            Shape::Messages,
            OFF,
        )
        .unwrap();
        assert_eq!(small.cap_output_tokens(Shape::Messages, 5_000, false), 100);
        assert_eq!(small.floor_output_tokens(), 100);

        // Chat Completions: each choice gets its share, in the field the call used.
        let raw = br#"{"model":"m","messages":[],"n":2,"max_completion_tokens":50000}"#;
        let mut call = parse(raw, Shape::ChatCompletions, OFF).unwrap();
        assert_eq!(
            call.cap_output_tokens(Shape::ChatCompletions, 9_001, false),
            9_000
        );
        let out: Value = serde_json::from_slice(&call.to_bytes()).unwrap();
        assert_eq!(out["max_completion_tokens"], 4_500);
        assert!(out.get("max_tokens").is_none());
        let mut call = parse(
            br#"{"model":"m","messages":[],"max_tokens":50000}"#,
            Shape::ChatCompletions,
            OFF,
        )
        .unwrap();
        call.cap_output_tokens(Shape::ChatCompletions, 8_000, true);
        let out: Value = serde_json::from_slice(&call.to_bytes()).unwrap();
        assert_eq!(out["max_tokens"], 8_000);
        assert!(out.get("max_completion_tokens").is_none());
        // Neither: the field the provider takes.
        for (completion_field, field) in [(true, "max_completion_tokens"), (false, "max_tokens")] {
            let mut call = parse(
                br#"{"model":"m","messages":[]}"#,
                Shape::ChatCompletions,
                OFF,
            )
            .unwrap();
            assert_eq!(
                call.cap_output_tokens(Shape::ChatCompletions, 8_000, completion_field),
                8_000
            );
            let out: Value = serde_json::from_slice(&call.to_bytes()).unwrap();
            assert_eq!(out[field], 8_000, "{field}");
        }

        // Responses.
        let mut call = parse(br#"{"model":"m","input":"hi"}"#, Shape::Responses, OFF).unwrap();
        assert_eq!(call.cap_output_tokens(Shape::Responses, 7_000, true), 7_000);
        let out: Value = serde_json::from_slice(&call.to_bytes()).unwrap();
        assert_eq!(out["max_output_tokens"], 7_000);
    }
}
