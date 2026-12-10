//! What the model proxy lets through: the fields of a model call it knows, the agent's own
//! tools, and the content an agent sends. Anything that would have the provider reach the
//! internet for the sandbox (MCP servers on the provider's side, server tools, content fetched
//! from a URL) is refused with a 400 that says why, and web search and fetch only pass when the
//! run may use the web. Fields the proxy doesn't know are left out, so a call can't switch on
//! something that costs more than the price table says (fast mode, other regions).

use serde_json::value::RawValue;
use serde_json::{Map, Value};

/// A call's web searches and fetches may use this many each when the call names no limit.
pub const WEB_MAX_USES: u64 = 5;
/// A fetched page may add this many input tokens when the call names no limit.
pub const WEB_FETCH_MAX_CONTENT_TOKENS: u64 = 20_000;
/// The input tokens one web search's results are reserved for.
pub const WEB_SEARCH_RESULT_TOKENS: u64 = 10_000;

/// The API of a call, by its route.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shape {
    /// Anthropic `POST /v1/messages` and `/v1/messages/count_tokens`.
    Messages,
    /// OpenAI-style `POST /chat/completions`.
    ChatCompletions,
    /// OpenAI `POST /responses` and `/responses/compact`.
    Responses,
}

/// What a call may do on the provider's side.
#[derive(Clone, Copy, Debug, Default)]
pub struct Allowance {
    /// The run's webfetch rule is Allowed, and the server lets sandboxes reach the internet.
    pub web: bool,
    /// The provider's web search has a price, so its cost can be counted.
    pub priced_search: bool,
}

/// A call's top-level fields in the order the agent wrote them, each as it was written.
pub type Entries = Vec<(String, Box<RawValue>)>;

/// A call that may go out, as it goes out.
#[derive(Debug, Default)]
pub struct Checked {
    /// The fields that go out, in the agent's order, as they were checked (with limits added to
    /// web tools). The body that goes out is written from these, never from the agent's bytes:
    /// a repeated key inside a value would otherwise reach the provider unchecked.
    pub entries: Vec<(String, Value)>,
    /// The most output tokens it may write, every choice together.
    pub max_output_tokens: Option<u64>,
    /// Input the provider may add on its side: search results and fetched pages.
    pub web_input_tokens: u64,
    /// Web searches it may run.
    pub web_searches: u64,
}

const MESSAGES_FIELDS: &[&str] = &[
    "model",
    "messages",
    "system",
    "max_tokens",
    "metadata",
    "stop_sequences",
    "stream",
    "temperature",
    "top_k",
    "top_p",
    "tools",
    "tool_choice",
    "thinking",
    "service_tier",
    "cache_control",
    "context_management",
    // Adaptive thinking's effort (contracts/model-routing.md, "Effort"): only `effort` and
    // `format` pass (`output_config`).
    "output_config",
];

const CHAT_FIELDS: &[&str] = &[
    "model",
    "messages",
    "max_tokens",
    "max_completion_tokens",
    "temperature",
    "top_p",
    "n",
    "stream",
    "stream_options",
    "stop",
    "presence_penalty",
    "frequency_penalty",
    "logit_bias",
    "logprobs",
    "top_logprobs",
    "user",
    "seed",
    "tools",
    "tool_choice",
    "parallel_tool_calls",
    "functions",
    "function_call",
    "response_format",
    "reasoning_effort",
    "service_tier",
    "metadata",
    "store",
    "verbosity",
    "prompt_cache_key",
    "safety_identifier",
    "prediction",
];

const RESPONSES_FIELDS: &[&str] = &[
    "model",
    "input",
    "instructions",
    "max_output_tokens",
    "temperature",
    "top_p",
    "stream",
    "stream_options",
    "tools",
    "tool_choice",
    "parallel_tool_calls",
    "reasoning",
    "text",
    "truncation",
    "metadata",
    "user",
    "service_tier",
    "include",
    "prompt_cache_key",
    "safety_identifier",
    "store",
    "top_logprobs",
    "max_tool_calls",
];

const MCP_REFUSED: &str = "MCP servers on the model provider's side would reach the internet for the agent, so Otterflo refuses them. \
The run's own MCP servers are already set up for the agent.";
const CODE_REFUSED: &str = "Code execution on the model provider's side is refused: the agent runs code in its own sandbox.";
const WEB_OFF: &str = "would reach the internet for the agent, and this run may not use the web (its webfetch rule), so Otterflo refuses it.";
/// A conversation kept on the provider's side is billed in full, but only what the call sends can
/// be counted ahead of time.
const STORED_REFUSED: &str = "Conversations kept on the model provider's side are billed in full, but Otterflo can count only what a call sends, \
so it refuses them: send the whole conversation instead.";
const URL_SHAPE: &str = "An image or file URL must be text, or an object with a url.";
const SEARCH_UNPRICED: &str = "Web search on this provider's side has no price in Otterflo yet, so its cost can't be counted and Otterflo refuses it.";

fn refused(message: impl Into<String>) -> Result<(), String> {
    Err(message.into())
}

fn parse(raw: &RawValue) -> Result<Value, String> {
    serde_json::from_str(raw.get()).map_err(|_| "A model call must send valid JSON.".to_string())
}

/// Checks a model call's body and keeps only what may go out.
pub fn check(shape: Shape, entries: Entries, allowance: Allowance) -> Result<Checked, String> {
    let known = match shape {
        Shape::Messages => MESSAGES_FIELDS,
        Shape::ChatCompletions => CHAT_FIELDS,
        Shape::Responses => RESPONSES_FIELDS,
    };
    // The fields that may go out, parsed for the checks below.
    let mut fields: Map<String, Value> = Map::new();
    let mut kept: Vec<(String, Value)> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for (key, raw_value) in entries {
        // Providers read a repeated key differently (the first or the last copy), so the copy
        // that is checked might not be the one that runs.
        if !seen.insert(key.clone()) {
            return Err(format!("A model call may name {key} only once."));
        }
        let value = parse(&raw_value)?;
        match (shape, key.as_str()) {
            (Shape::Messages, "mcp_servers") => return Err(MCP_REFUSED.into()),
            (Shape::Messages, "container") => return Err(CODE_REFUSED.into()),
            (Shape::ChatCompletions, "web_search_options") => {
                if !allowance.web {
                    return Err(format!("Web search {WEB_OFF}"));
                }
                return Err(SEARCH_UNPRICED.into());
            }
            (Shape::Responses, "background") if value != Value::Bool(false) => {
                return Err("Background responses can't be counted while they run, so Otterflo refuses them.".into());
            }
            (Shape::Responses, "prompt") => {
                return Err("Prompts stored on the model provider's side can bring their own tools, so Otterflo refuses them.".into());
            }
            (Shape::Responses, "previous_response_id" | "conversation") if !value.is_null() => {
                return Err(STORED_REFUSED.into());
            }
            _ => {}
        }
        if !known.contains(&key.as_str()) {
            continue;
        }
        // A tier that costs more than the price table says is left out.
        if key == "service_tier"
            && !matches!(
                value.as_str(),
                Some("auto" | "default" | "standard_only" | "flex")
            )
        {
            continue;
        }
        fields.insert(key.clone(), value.clone());
        kept.push((key, value));
    }
    let mut checked = Checked {
        entries: kept,
        ..Default::default()
    };
    match shape {
        Shape::Messages => check_messages_call(&mut checked, &mut fields, allowance)?,
        Shape::ChatCompletions => check_chat_call(&mut checked, &fields, allowance)?,
        Shape::Responses => check_responses_call(&mut checked, &fields, allowance)?,
    }
    Ok(checked)
}

impl Checked {
    /// Replaces a field that a check changed.
    fn replace(&mut self, key: &str, value: &Value) {
        if let Some(entry) = self.entries.iter_mut().find(|(k, _)| k == key) {
            entry.1 = value.clone();
        }
    }

    /// Leaves a field out.
    fn remove(&mut self, key: &str) {
        self.entries.retain(|(k, _)| k != key);
    }

    /// The fields by name, for tests.
    #[cfg(test)]
    fn field(&self, key: &str) -> Option<Value> {
        self.entries
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.clone())
    }
}

fn positive(value: Option<&Value>) -> Option<u64> {
    let n = value?.as_f64()?;
    (n.is_finite() && n >= 1.0).then(|| n.floor() as u64)
}

fn kind(value: &Value) -> Option<&str> {
    value.get("type").and_then(Value::as_str)
}

// --- Anthropic Messages ------------------------------------------------------------------------

fn check_messages_call(
    checked: &mut Checked,
    fields: &mut Map<String, Value>,
    allowance: Allowance,
) -> Result<(), String> {
    checked.max_output_tokens = positive(fields.get("max_tokens"));
    if let Some(config) = fields.get("output_config") {
        match output_config(config) {
            Some(kept) => checked.replace("output_config", &kept),
            None => checked.remove("output_config"),
        }
    }
    if let Some(tools) = fields.get_mut("tools") {
        let Some(list) = tools.as_array_mut() else {
            return Err("tools must be a list.".into());
        };
        let mut limited = false;
        for tool in list.iter_mut() {
            let (searches, extra, changed) = anthropic_tool(tool, allowance)?;
            checked.web_searches += searches;
            checked.web_input_tokens += extra;
            limited |= changed;
        }
        if limited {
            let tools = tools.clone();
            checked.replace("tools", &tools);
        }
    }
    if let Some(system) = fields.get("system") {
        match system {
            Value::String(_) => {}
            Value::Array(blocks) => {
                for block in blocks {
                    if kind(block) != Some("text") {
                        return Err("The system prompt may hold text only.".into());
                    }
                }
            }
            _ => return Err("system must be text.".into()),
        }
    }
    if let Some(messages) = fields.get("messages") {
        let Some(messages) = messages.as_array() else {
            return Err("messages must be a list.".into());
        };
        for message in messages {
            match message.get("content") {
                Some(Value::Array(blocks)) => {
                    for block in blocks {
                        anthropic_block(block, allowance)?;
                    }
                }
                Some(Value::String(_)) | None => {}
                Some(_) => {
                    return Err("A message's content must be text or a list of blocks.".into());
                }
            }
        }
    }
    Ok(())
}

/// The efforts Anthropic's adaptive thinking takes (contracts/model-routing.md, "Effort").
const EFFORTS: &[&str] = &["low", "medium", "high", "xhigh", "max"];

/// An Anthropic call's `output_config`, with only what may go out: its `effort`, when it is one
/// the API knows, and its structured output `format`. None: nothing of it goes out.
fn output_config(config: &Value) -> Option<Value> {
    let config = config.as_object()?;
    let mut kept = Map::new();
    if let Some(effort) = config
        .get("effort")
        .filter(|effort| effort.as_str().is_some_and(|e| EFFORTS.contains(&e)))
    {
        kept.insert("effort".into(), effort.clone());
    }
    if let Some(format) = config.get("format").filter(|format| format.is_object()) {
        kept.insert("format".into(), format.clone());
    }
    (!kept.is_empty()).then_some(Value::Object(kept))
}

/// One tool of an Anthropic call: the agent's own (custom) tools pass; web search and fetch
/// pass when the run may use the web, with limits on how much they may do. Returns the
/// searches and the extra input tokens it may bring, and whether a limit was added.
fn anthropic_tool(tool: &mut Value, allowance: Allowance) -> Result<(u64, u64, bool), String> {
    let Some(object) = tool.as_object_mut() else {
        return Err("Each tool must be an object.".into());
    };
    let kind = object
        .get("type")
        .and_then(Value::as_str)
        .map(str::to_string);
    match kind.as_deref() {
        None | Some("custom") => Ok((0, 0, false)),
        Some(t) if t.starts_with("web_search_") => {
            if !allowance.web {
                return Err(format!("The model provider's web search {WEB_OFF}"));
            }
            if !allowance.priced_search {
                return Err(SEARCH_UNPRICED.into());
            }
            let (uses, added) = limit(object, "max_uses", WEB_MAX_USES);
            Ok((uses, uses * WEB_SEARCH_RESULT_TOKENS, added))
        }
        Some(t) if t.starts_with("web_fetch_") => {
            if !allowance.web {
                return Err(format!("The model provider's web fetch {WEB_OFF}"));
            }
            let (uses, added_uses) = limit(object, "max_uses", WEB_MAX_USES);
            let (tokens, added_tokens) =
                limit(object, "max_content_tokens", WEB_FETCH_MAX_CONTENT_TOKENS);
            Ok((0, uses * tokens, added_uses || added_tokens))
        }
        Some("mcp_toolset") => Err(MCP_REFUSED.into()),
        Some(t) if t.contains("code_execution") => Err(CODE_REFUSED.into()),
        Some(t) => Err(format!(
            "{t} tools are not let through: in a run, an agent uses its own tools only."
        )),
    }
}

/// A tool's limit as the call set it, or `default`, set on the tool so the provider keeps to it.
fn limit(object: &mut Map<String, Value>, key: &str, default: u64) -> (u64, bool) {
    match positive(object.get(key)) {
        Some(value) => (value, false),
        None => {
            object.insert(key.into(), Value::from(default));
            (default, true)
        }
    }
}

const ANTHROPIC_WEB_BLOCKS: &[&str] = &[
    "server_tool_use",
    "web_search_tool_result",
    "web_fetch_tool_result",
];

/// One content block of an Anthropic message, and the blocks inside it.
fn anthropic_block(block: &Value, allowance: Allowance) -> Result<(), String> {
    let Some(t) = kind(block) else {
        return Err("Each content block needs a type.".into());
    };
    match t {
        "text" | "thinking" | "redacted_thinking" | "tool_use" | "search_result" => Ok(()),
        "image" | "document" => anthropic_source(block.get("source"), allowance),
        "tool_result" => match block.get("content") {
            Some(Value::Array(inner)) => {
                for item in inner {
                    anthropic_block(item, allowance)?;
                }
                Ok(())
            }
            _ => Ok(()),
        },
        t if ANTHROPIC_WEB_BLOCKS.contains(&t) => {
            if allowance.web {
                Ok(())
            } else {
                refused(format!(
                    "A {t} block comes from the provider's web tools, which {WEB_OFF}"
                ))
            }
        }
        t if t.starts_with("mcp_") => Err(MCP_REFUSED.into()),
        t if t.contains("code_execution") || t == "container_upload" => Err(CODE_REFUSED.into()),
        t => Err(format!(
            "Otterflo doesn't let {t} content through to the model provider."
        )),
    }
}

fn anthropic_source(source: Option<&Value>, allowance: Allowance) -> Result<(), String> {
    let Some(source) = source else { return Ok(()) };
    match kind(source) {
        Some("base64" | "text") => Ok(()),
        Some("content") => match source.get("content") {
            Some(Value::Array(inner)) => {
                for item in inner {
                    anthropic_block(item, allowance)?;
                }
                Ok(())
            }
            _ => Ok(()),
        },
        Some("url") => {
            if allowance.web { Ok(()) } else { refused(format!("Content the model provider fetches from a URL {WEB_OFF}")) }
        }
        Some("file") => Err("Files kept on the model provider's side can't be used in a run: send the content itself.".into()),
        other => Err(format!("Otterflo doesn't let {} sources through to the model provider.", other.unwrap_or("unnamed"))),
    }
}

// --- OpenAI Chat Completions -----------------------------------------------------------------

fn check_chat_call(
    checked: &mut Checked,
    fields: &Map<String, Value>,
    allowance: Allowance,
) -> Result<(), String> {
    let choices = positive(fields.get("n")).unwrap_or(1);
    let max = positive(fields.get("max_completion_tokens"))
        .or_else(|| positive(fields.get("max_tokens")));
    // Each choice may write the most a call may write, so `n` multiplies the default too.
    let each = max.unwrap_or(crate::DEFAULT_MAX_OUTPUT_TOKENS);
    checked.max_output_tokens = Some(each.saturating_mul(choices));
    if let Some(tools) = fields.get("tools") {
        let Some(tools) = tools.as_array() else {
            return Err("tools must be a list.".into());
        };
        for tool in tools {
            match kind(tool) {
                Some("function") => {}
                Some(t) if t.starts_with("web_search") => {
                    return Err(format!("Web search {WEB_OFF}"));
                }
                Some("mcp") => return Err(MCP_REFUSED.into()),
                Some(t) => {
                    return Err(format!(
                        "{t} tools are not let through: in a run, an agent uses its own function tools only."
                    ));
                }
                None => return Err("Each tool needs a type.".into()),
            }
        }
    }
    if let Some(messages) = fields.get("messages") {
        let Some(messages) = messages.as_array() else {
            return Err("messages must be a list.".into());
        };
        for message in messages {
            if let Some(Value::Array(parts)) = message.get("content") {
                for part in parts {
                    chat_part(part, allowance)?;
                }
            }
        }
    }
    Ok(())
}

fn chat_part(part: &Value, allowance: Allowance) -> Result<(), String> {
    match kind(part) {
        Some("text" | "refusal" | "input_audio") => Ok(()),
        Some("image_url") => match url_field(part.get("image_url"))? {
            Some(url) => openai_url(Some(url), allowance),
            None => Err("An image part needs its image_url.".into()),
        },
        Some("file") => {
            let file = part.get("file");
            if file.and_then(|f| f.get("file_id")).is_some() {
                return Err("Files kept on the model provider's side can't be used in a run: send the content itself.".into());
            }
            Ok(())
        }
        Some(t) => Err(format!(
            "Otterflo doesn't let {t} content through to the model provider."
        )),
        None => Err("Each content part needs a type.".into()),
    }
}

/// A URL the provider would fetch: inline `data:` URLs pass; others only when the run may use the web.
/// A URL the provider would fetch, written either way providers take it: as text, or as an object
/// with a `url`. Any other shape is refused, since a provider might read it as a URL anyway.
fn url_field(value: Option<&Value>) -> Result<Option<&str>, String> {
    match value {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(url)) => Ok(Some(url)),
        Some(Value::Object(object)) => match object.get("url") {
            Some(Value::String(url)) => Ok(Some(url)),
            _ => Err(URL_SHAPE.into()),
        },
        Some(_) => Err(URL_SHAPE.into()),
    }
}

fn openai_url(url: Option<&str>, allowance: Allowance) -> Result<(), String> {
    match url {
        None => Ok(()),
        Some(url) if url.starts_with("data:") => Ok(()),
        Some(_) if allowance.web => Ok(()),
        Some(_) => refused(format!(
            "Content the model provider fetches from a URL {WEB_OFF}"
        )),
    }
}

// --- OpenAI Responses --------------------------------------------------------------------------

fn check_responses_call(
    checked: &mut Checked,
    fields: &Map<String, Value>,
    allowance: Allowance,
) -> Result<(), String> {
    checked.max_output_tokens = positive(fields.get("max_output_tokens"));
    if let Some(tools) = fields.get("tools") {
        let Some(tools) = tools.as_array() else {
            return Err("tools must be a list.".into());
        };
        for tool in tools {
            match kind(tool) {
                Some("function") => {}
                Some(t) if t.starts_with("web_search") => {
                    if !allowance.web {
                        return Err(format!("The model provider's web search {WEB_OFF}"));
                    }
                    return Err(SEARCH_UNPRICED.into());
                }
                Some("mcp") => return Err(MCP_REFUSED.into()),
                Some("code_interpreter") => return Err(CODE_REFUSED.into()),
                Some(t) => {
                    return Err(format!(
                        "{t} tools are not let through: in a run, an agent uses its own function tools only."
                    ));
                }
                None => return Err("Each tool needs a type.".into()),
            }
        }
    }
    match fields.get("input") {
        Some(Value::Array(items)) => {
            for item in items {
                responses_item(item, allowance)?;
            }
        }
        Some(Value::String(_)) | None => {}
        Some(_) => return Err("input must be text or a list of items.".into()),
    }
    Ok(())
}

fn responses_item(item: &Value, allowance: Allowance) -> Result<(), String> {
    let t = kind(item).unwrap_or(if item.get("role").is_some() {
        "message"
    } else {
        ""
    });
    match t {
        "message" => match item.get("content") {
            Some(Value::Array(parts)) => {
                for part in parts {
                    responses_part(part, allowance)?;
                }
                Ok(())
            }
            _ => Ok(()),
        },
        "function_call" | "reasoning" => Ok(()),
        "item_reference" => Err(STORED_REFUSED.into()),
        "function_call_output" => match item.get("output") {
            Some(Value::Array(parts)) => {
                for part in parts {
                    responses_part(part, allowance)?;
                }
                Ok(())
            }
            _ => Ok(()),
        },
        t if t.starts_with("web_search") => refused(format!("Web search {WEB_OFF}")),
        t if t.starts_with("mcp_") => Err(MCP_REFUSED.into()),
        "" => Err("Each input item needs a type.".into()),
        t => Err(format!(
            "Otterflo doesn't let {t} items through to the model provider."
        )),
    }
}

fn responses_part(part: &Value, allowance: Allowance) -> Result<(), String> {
    match kind(part) {
        Some("input_text" | "output_text" | "refusal" | "input_audio") => Ok(()),
        Some("input_image") => {
            if part.get("file_id").is_some() {
                return Err("Files kept on the model provider's side can't be used in a run: send the content itself.".into());
            }
            openai_url(url_field(part.get("image_url"))?, allowance)
        }
        Some("input_file") => {
            if part.get("file_id").is_some() {
                return Err("Files kept on the model provider's side can't be used in a run: send the content itself.".into());
            }
            openai_url(url_field(part.get("file_url"))?, allowance)
        }
        Some(t) => Err(format!(
            "Otterflo doesn't let {t} content through to the model provider."
        )),
        None => Err("Each content part needs a type.".into()),
    }
}

// --- Headers -----------------------------------------------------------------------------------

/// The `anthropic-beta` values that may go out: prompt caching and the context window, and the
/// web tools when the run may use the web. Everything else is left out. None: none are left.
pub fn anthropic_betas(header: &str, allowance: Allowance) -> Option<String> {
    const ALWAYS: &[&str] = &[
        "prompt-caching-",
        "extended-cache-ttl-",
        "context-1m-",
        "context-management-",
    ];
    const WEB: &[&str] = &["web-search-", "web-fetch-"];
    let kept: Vec<&str> = header
        .split(',')
        .map(str::trim)
        .filter(|beta| {
            let known = |prefixes: &[&str]| prefixes.iter().any(|prefix| beta.starts_with(prefix));
            !beta.is_empty()
                && beta.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
                && (known(ALWAYS) || (allowance.web && known(WEB)))
        })
        .collect();
    (!kept.is_empty()).then(|| kept.join(","))
}

/// The agent's `anthropic-version`, when it looks like one (`2023-06-01`).
pub fn anthropic_version(header: Option<&str>) -> &str {
    match header {
        Some(version)
            if version.len() == 10
                && version.char_indices().all(|(i, c)| {
                    if i == 4 || i == 7 {
                        c == '-'
                    } else {
                        c.is_ascii_digit()
                    }
                }) =>
        {
            version
        }
        _ => "2023-06-01",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const OFF: Allowance = Allowance {
        web: false,
        priced_search: true,
    };
    const WEB: Allowance = Allowance {
        web: true,
        priced_search: true,
    };

    fn body(value: Value) -> Entries {
        value
            .as_object()
            .unwrap()
            .iter()
            .map(|(key, value)| {
                (
                    key.clone(),
                    RawValue::from_string(value.to_string()).unwrap(),
                )
            })
            .collect()
    }

    /// Top-level entries as written, repeats and all.
    fn written(raw: &str) -> Entries {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = Entries;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("an object")
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(
                self,
                mut map: A,
            ) -> Result<Entries, A::Error> {
                let mut entries = Vec::new();
                while let Some(entry) = map.next_entry::<String, Box<RawValue>>()? {
                    entries.push(entry);
                }
                Ok(entries)
            }
        }
        use serde::Deserializer;
        serde_json::Deserializer::from_str(raw)
            .deserialize_map(V)
            .unwrap()
    }

    #[test]
    fn refuses_a_field_named_twice_and_keeps_the_copy_it_checked_inside_values() {
        // Providers take the first or the last copy, so neither may slip past the check.
        let twice =
            written(r#"{"model":"x","max_tokens":10,"model":"the-dearest-model","messages":[]}"#);
        assert_eq!(
            check(Shape::Messages, twice, OFF).unwrap_err(),
            "A model call may name model only once."
        );
        let tools = written(
            r#"{"tools":[{"type":"function","function":{"name":"f"}}],"messages":[],"tools":[]}"#,
        );
        assert!(check(Shape::ChatCompletions, tools, OFF).is_err());
        // Inside a value, the copy that was checked is the one that goes out.
        let nested = written(
            r#"{"max_tokens":10,"messages":[],"tools":[{"type":"web_search_20250305","name":"web_search","type":"custom","input_schema":{}}]}"#,
        );
        let checked = check(Shape::Messages, nested, OFF).unwrap();
        let out = serde_json::to_string(&checked.field("tools").unwrap()).unwrap();
        assert!(!out.contains("web_search_20250305"), "{out}");
        assert!(out.contains("\"type\":\"custom\""), "{out}");
    }

    #[test]
    fn reserves_every_choice_of_a_chat_call_even_without_a_maximum() {
        let unbounded = json!({ "model": "m", "messages": [], "n": 4 });
        let checked = check(Shape::ChatCompletions, body(unbounded), OFF).unwrap();
        assert_eq!(
            checked.max_output_tokens,
            Some(4 * crate::DEFAULT_MAX_OUTPUT_TOKENS)
        );
        let one = check(
            Shape::ChatCompletions,
            body(json!({ "model": "m", "messages": [] })),
            OFF,
        )
        .unwrap();
        assert_eq!(
            one.max_output_tokens,
            Some(crate::DEFAULT_MAX_OUTPUT_TOKENS)
        );
        let bounded = json!({ "model": "m", "messages": [], "n": 3, "max_completion_tokens": 100 });
        assert_eq!(
            check(Shape::ChatCompletions, body(bounded), OFF)
                .unwrap()
                .max_output_tokens,
            Some(300)
        );
    }

    #[test]
    fn reads_an_image_url_written_as_text_or_as_an_object_and_refuses_other_shapes() {
        let part = |image_url: Value| json!({ "model": "m", "messages": [{ "role": "user", "content": [{ "type": "image_url", "image_url": image_url }] }] });
        // Mistral takes the URL as plain text and fetches it.
        assert!(
            refusal(
                Shape::ChatCompletions,
                part(json!("https://example.com/a.png")),
                OFF
            )
            .ends_with(WEB_OFF)
        );
        assert!(
            refusal(
                Shape::ChatCompletions,
                part(json!({ "url": "https://example.com/a.png" })),
                OFF
            )
            .ends_with(WEB_OFF)
        );
        assert!(
            check(
                Shape::ChatCompletions,
                body(part(json!("https://example.com/a.png"))),
                WEB
            )
            .is_ok()
        );
        assert!(
            check(
                Shape::ChatCompletions,
                body(part(json!("data:image/png;base64,AAAA"))),
                OFF
            )
            .is_ok()
        );
        for odd in [
            json!(["https://example.com/a.png"]),
            json!({ "href": "https://example.com/a.png" }),
            json!(7),
            json!({ "url": 7 }),
        ] {
            assert_eq!(
                refusal(Shape::ChatCompletions, part(odd.clone()), WEB),
                URL_SHAPE,
                "{odd}"
            );
        }
        assert_eq!(
            refusal(Shape::ChatCompletions, part(Value::Null), WEB),
            "An image part needs its image_url."
        );
        let responses = |image_url: Value| json!({ "model": "m", "input": [{ "role": "user", "content": [{ "type": "input_image", "image_url": image_url }] }] });
        assert!(
            refusal(
                Shape::Responses,
                responses(json!({ "url": "https://example.com/a.png" })),
                OFF
            )
            .ends_with(WEB_OFF)
        );
        assert_eq!(
            refusal(Shape::Responses, responses(json!(["x"])), WEB),
            URL_SHAPE
        );
    }

    #[test]
    fn refuses_conversations_kept_on_the_providers_side() {
        let previous = json!({ "model": "m", "input": "next", "previous_response_id": "resp_123" });
        assert_eq!(refusal(Shape::Responses, previous, WEB), STORED_REFUSED);
        let conversation = json!({ "model": "m", "input": "next", "conversation": "conv_123" });
        assert_eq!(refusal(Shape::Responses, conversation, WEB), STORED_REFUSED);
        let reference =
            json!({ "model": "m", "input": [{ "type": "item_reference", "id": "rs_1" }] });
        assert_eq!(refusal(Shape::Responses, reference, WEB), STORED_REFUSED);
        // Null is no conversation at all.
        assert!(
            check(
                Shape::Responses,
                body(json!({ "model": "m", "input": "hi", "previous_response_id": null })),
                OFF
            )
            .is_ok()
        );
    }

    fn refusal(shape: Shape, value: Value, allowance: Allowance) -> String {
        check(shape, body(value), allowance).unwrap_err()
    }

    #[test]
    fn keeps_the_known_fields_and_the_agents_own_tools() {
        let call = json!({
            "model": "m", "max_tokens": 1000, "stream": true, "system": [{ "type": "text", "text": "Be brief.", "cache_control": { "type": "ephemeral" } }],
            "messages": [
                { "role": "user", "content": [{ "type": "text", "text": "hi" }, { "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": "AAAA" } }] },
                { "role": "assistant", "content": [{ "type": "thinking", "thinking": "…", "signature": "s" }, { "type": "tool_use", "id": "t1", "name": "Bash", "input": {} }] },
                { "role": "user", "content": [{ "type": "tool_result", "tool_use_id": "t1", "content": [{ "type": "text", "text": "ok" }] }] },
            ],
            "tools": [{ "name": "Bash", "input_schema": { "type": "object" } }, { "type": "custom", "name": "Read", "input_schema": {} }],
            "thinking": { "type": "enabled", "budget_tokens": 500 },
            "speed": "fast", "inference_geo": "us", "service_tier": "priority",
        });
        let checked = check(Shape::Messages, body(call), OFF).unwrap();
        let mut kept: Vec<&str> = checked
            .entries
            .iter()
            .map(|(key, _)| key.as_str())
            .collect();
        kept.sort();
        // Fast mode, another region and a dearer tier would cost more than the price table says.
        assert_eq!(
            kept,
            [
                "max_tokens",
                "messages",
                "model",
                "stream",
                "system",
                "thinking",
                "tools"
            ]
        );
        assert_eq!(checked.max_output_tokens, Some(1000));
        assert_eq!((checked.web_searches, checked.web_input_tokens), (0, 0));
    }

    #[test]
    fn keeps_adaptive_thinking_and_only_the_effort_and_format_of_output_config() {
        let call = json!({
            "model": "m", "max_tokens": 1000, "messages": [],
            "thinking": { "type": "adaptive" },
            "output_config": { "effort": "xhigh", "format": { "type": "json_schema", "schema": {} }, "task_budget": 5 },
        });
        let checked = check(Shape::Messages, body(call), OFF).unwrap();
        assert_eq!(
            checked.field("thinking"),
            Some(json!({ "type": "adaptive" }))
        );
        assert_eq!(
            checked.field("output_config"),
            Some(json!({ "effort": "xhigh", "format": { "type": "json_schema", "schema": {} } }))
        );
        // An effort the API doesn't know, or nothing that may go, leaves it out.
        let unknown = json!({ "model": "m", "messages": [], "output_config": { "effort": "ultra", "region": "us" } });
        assert_eq!(
            check(Shape::Messages, body(unknown), OFF)
                .unwrap()
                .field("output_config"),
            None
        );
        let odd = json!({ "model": "m", "messages": [], "output_config": "max" });
        assert_eq!(
            check(Shape::Messages, body(odd), OFF)
                .unwrap()
                .field("output_config"),
            None
        );
        // Chat Completions doesn't take it.
        let chat = json!({ "model": "m", "messages": [], "output_config": { "effort": "max" }, "reasoning_effort": "high" });
        let checked = check(Shape::ChatCompletions, body(chat), OFF).unwrap();
        assert_eq!(checked.field("output_config"), None);
        assert_eq!(checked.field("reasoning_effort"), Some(json!("high")));
    }

    #[test]
    fn refuses_mcp_servers_on_the_providers_side() {
        let call = json!({ "model": "m", "messages": [], "mcp_servers": [{ "type": "url", "url": "https://mcp.example.com/sse", "name": "x" }] });
        assert!(
            refusal(Shape::Messages, call, WEB)
                .starts_with("MCP servers on the model provider's side")
        );
        let toolset = json!({ "model": "m", "messages": [], "tools": [{ "type": "mcp_toolset", "mcp_server_name": "x" }] });
        assert!(refusal(Shape::Messages, toolset, WEB).starts_with("MCP servers"));
        let responses = json!({ "model": "m", "input": "hi", "tools": [{ "type": "mcp", "server_label": "x", "server_url": "https://mcp.example.com" }] });
        assert!(refusal(Shape::Responses, responses, WEB).starts_with("MCP servers"));
        let history = json!({ "model": "m", "messages": [{ "role": "assistant", "content": [{ "type": "mcp_tool_use", "id": "x" }] }] });
        assert!(refusal(Shape::Messages, history, WEB).starts_with("MCP servers"));
    }

    #[test]
    fn refuses_the_providers_server_tools() {
        for tool in [
            json!({ "type": "code_execution_20250825", "name": "code_execution" }),
            json!({ "type": "bash_code_execution_20250825" }),
        ] {
            let call = json!({ "model": "m", "messages": [], "tools": [tool] });
            assert_eq!(refusal(Shape::Messages, call, WEB), CODE_REFUSED);
        }
        let container = json!({ "model": "m", "messages": [], "container": "container_1" });
        assert_eq!(refusal(Shape::Messages, container, WEB), CODE_REFUSED);
        for (tool, name) in [
            (
                json!({ "type": "computer_20250124", "name": "computer" }),
                "computer_20250124",
            ),
            (
                json!({ "type": "tool_search_tool_regex_20251119" }),
                "tool_search_tool_regex_20251119",
            ),
        ] {
            let call = json!({ "model": "m", "messages": [], "tools": [tool] });
            assert_eq!(
                refusal(Shape::Messages, call, WEB),
                format!(
                    "{name} tools are not let through: in a run, an agent uses its own tools only."
                )
            );
        }
        for tool in [
            json!({ "type": "file_search", "vector_store_ids": ["vs_1"] }),
            json!({ "type": "image_generation" }),
            json!({ "type": "custom", "name": "x" }),
        ] {
            let call = json!({ "model": "m", "input": "hi", "tools": [tool] });
            assert!(refusal(Shape::Responses, call, WEB).contains("tools are not let through"));
        }
        let interpreter = json!({ "model": "m", "input": "hi", "tools": [{ "type": "code_interpreter", "container": { "type": "auto" } }] });
        assert_eq!(refusal(Shape::Responses, interpreter, WEB), CODE_REFUSED);
        let chat = json!({ "model": "m", "messages": [], "tools": [{ "type": "custom", "custom": { "name": "x" } }] });
        assert!(refusal(Shape::ChatCompletions, chat, WEB).contains("own function tools only"));
    }

    #[test]
    fn refuses_web_tools_when_the_run_may_not_use_the_web() {
        let search = json!({ "model": "m", "messages": [], "tools": [{ "type": "web_search_20250305", "name": "web_search" }] });
        assert_eq!(
            refusal(Shape::Messages, search, OFF),
            format!("The model provider's web search {WEB_OFF}")
        );
        let fetch = json!({ "model": "m", "messages": [], "tools": [{ "type": "web_fetch_20250910", "name": "web_fetch" }] });
        assert_eq!(
            refusal(Shape::Messages, fetch, OFF),
            format!("The model provider's web fetch {WEB_OFF}")
        );
        let responses = json!({ "model": "m", "input": "hi", "tools": [{ "type": "web_search" }] });
        assert_eq!(
            refusal(Shape::Responses, responses, OFF),
            format!("The model provider's web search {WEB_OFF}")
        );
        let chat = json!({ "model": "m", "messages": [], "web_search_options": {} });
        assert_eq!(
            refusal(Shape::ChatCompletions, chat, OFF),
            format!("Web search {WEB_OFF}")
        );
        // Content the provider would fetch from a URL is the same.
        let image = json!({ "model": "m", "messages": [{ "role": "user", "content": [{ "type": "image", "source": { "type": "url", "url": "https://example.com/a.png" } }] }] });
        assert!(
            refusal(Shape::Messages, image, OFF)
                .starts_with("Content the model provider fetches from a URL")
        );
        let chat_image = json!({ "model": "m", "messages": [{ "role": "user", "content": [{ "type": "image_url", "image_url": { "url": "https://example.com/a.png" } }] }] });
        assert!(
            refusal(Shape::ChatCompletions, chat_image, OFF)
                .starts_with("Content the model provider fetches")
        );
        let inline = json!({ "model": "m", "messages": [{ "role": "user", "content": [{ "type": "image_url", "image_url": { "url": "data:image/png;base64,AAAA" } }] }] });
        assert!(check(Shape::ChatCompletions, body(inline), OFF).is_ok());
        let file_url = json!({ "model": "m", "input": [{ "role": "user", "content": [{ "type": "input_file", "file_url": "https://example.com/a.pdf" }] }] });
        assert!(
            refusal(Shape::Responses, file_url, OFF)
                .starts_with("Content the model provider fetches")
        );
        let history = json!({ "model": "m", "messages": [{ "role": "assistant", "content": [{ "type": "web_search_tool_result", "tool_use_id": "x", "content": [] }] }] });
        assert!(refusal(Shape::Messages, history, OFF).contains("web tools"));
    }

    #[test]
    fn lets_web_search_and_fetch_through_when_the_run_may_use_the_web_with_limits() {
        let call = json!({
            "model": "m", "max_tokens": 100, "messages": [],
            "tools": [{ "type": "web_search_20250305", "name": "web_search", "max_uses": 3 }, { "type": "web_fetch_20250910", "name": "web_fetch" }],
        });
        let checked = check(Shape::Messages, body(call), WEB).unwrap();
        let tools = checked.field("tools").unwrap();
        let tools = tools.as_array().unwrap();
        assert_eq!(tools[0]["max_uses"], 3);
        // A fetch without limits gets them, so the provider keeps to what was reserved.
        assert_eq!(tools[1]["max_uses"], WEB_MAX_USES);
        assert_eq!(tools[1]["max_content_tokens"], WEB_FETCH_MAX_CONTENT_TOKENS);
        assert_eq!(checked.web_searches, 3);
        assert_eq!(
            checked.web_input_tokens,
            3 * WEB_SEARCH_RESULT_TOKENS + WEB_MAX_USES * WEB_FETCH_MAX_CONTENT_TOKENS
        );
        let url = json!({ "model": "m", "messages": [{ "role": "user", "content": [{ "type": "document", "source": { "type": "url", "url": "https://example.com/a.pdf" } }] }] });
        assert!(check(Shape::Messages, body(url), WEB).is_ok());
    }

    #[test]
    fn refuses_web_search_it_cannot_count() {
        // OpenAI's web search has no price in the table, so it is refused even with the web on.
        let responses =
            json!({ "model": "m", "input": "hi", "tools": [{ "type": "web_search_preview" }] });
        assert_eq!(refusal(Shape::Responses, responses, WEB), SEARCH_UNPRICED);
        let chat = json!({ "model": "m", "messages": [], "web_search_options": {} });
        assert_eq!(refusal(Shape::ChatCompletions, chat, WEB), SEARCH_UNPRICED);
        let unpriced = Allowance {
            web: true,
            priced_search: false,
        };
        let search = json!({ "model": "m", "messages": [], "tools": [{ "type": "web_search_20250305", "name": "web_search" }] });
        assert_eq!(refusal(Shape::Messages, search, unpriced), SEARCH_UNPRICED);
    }

    #[test]
    fn refuses_files_stored_on_the_providers_side_and_unknown_content() {
        let file = json!({ "model": "m", "messages": [{ "role": "user", "content": [{ "type": "document", "source": { "type": "file", "file_id": "file_1" } }] }] });
        assert!(
            refusal(Shape::Messages, file, WEB)
                .starts_with("Files kept on the model provider's side")
        );
        let chat_file = json!({ "model": "m", "messages": [{ "role": "user", "content": [{ "type": "file", "file": { "file_id": "file_1" } }] }] });
        assert!(refusal(Shape::ChatCompletions, chat_file, WEB).starts_with("Files kept"));
        let unknown = json!({ "model": "m", "messages": [{ "role": "user", "content": [{ "type": "hologram" }] }] });
        assert_eq!(
            refusal(Shape::Messages, unknown, WEB),
            "Otterflo doesn't let hologram content through to the model provider."
        );
        let item =
            json!({ "model": "m", "input": [{ "type": "computer_call_output", "call_id": "c" }] });
        assert_eq!(
            refusal(Shape::Responses, item, WEB),
            "Otterflo doesn't let computer_call_output items through to the model provider."
        );
        let system = json!({ "model": "m", "messages": [], "system": [{ "type": "document", "source": { "type": "url", "url": "https://x" } }] });
        assert_eq!(
            refusal(Shape::Messages, system, WEB),
            "The system prompt may hold text only."
        );
    }

    #[test]
    fn refuses_background_responses_and_stored_prompts() {
        let background = json!({ "model": "m", "input": "hi", "background": true });
        assert!(refusal(Shape::Responses, background, WEB).starts_with("Background responses"));
        let prompt = json!({ "model": "m", "prompt": { "id": "pmpt_1" } });
        assert!(refusal(Shape::Responses, prompt, WEB).starts_with("Prompts stored"));
        let fine = json!({ "model": "m", "input": [{ "role": "user", "content": "hi" }, { "type": "function_call_output", "call_id": "c", "output": "ok" }], "background": false, "max_output_tokens": 300 });
        assert_eq!(
            check(Shape::Responses, body(fine), OFF)
                .unwrap()
                .max_output_tokens,
            Some(300)
        );
    }

    #[test]
    fn counts_every_choice_of_a_chat_call() {
        let call = json!({ "model": "m", "messages": [{ "role": "user", "content": "hi" }], "max_tokens": 100, "n": 3, "tools": [{ "type": "function", "function": { "name": "f" } }] });
        assert_eq!(
            check(Shape::ChatCompletions, body(call), OFF)
                .unwrap()
                .max_output_tokens,
            Some(300)
        );
        let none = json!({ "model": "m", "messages": [] });
        assert_eq!(
            check(Shape::ChatCompletions, body(none), OFF)
                .unwrap()
                .max_output_tokens,
            Some(crate::DEFAULT_MAX_OUTPUT_TOKENS)
        );
    }

    #[test]
    fn keeps_only_the_caching_and_context_window_betas() {
        let header = "prompt-caching-2024-07-31, claude-code-20250219,context-1m-2025-08-07,mcp-client-2025-04-04,code-execution-2025-08-25,extended-cache-ttl-2025-04-11,context-management-2025-06-27,web-fetch-2025-09-10";
        assert_eq!(
            anthropic_betas(header, OFF).as_deref(),
            Some(
                "prompt-caching-2024-07-31,context-1m-2025-08-07,extended-cache-ttl-2025-04-11,context-management-2025-06-27"
            )
        );
        assert!(
            anthropic_betas(header, WEB)
                .unwrap()
                .ends_with(",web-fetch-2025-09-10")
        );
        assert_eq!(
            anthropic_betas("interleaved-thinking-2025-05-14, fast-mode-2026-01-01", WEB),
            None
        );
        assert_eq!(
            anthropic_betas("context-1m-2025-08-07\r\nx-evil: 1", OFF),
            None
        );
        assert_eq!(anthropic_version(Some("2023-06-01")), "2023-06-01");
        assert_eq!(anthropic_version(Some("2023-06-01; x")), "2023-06-01");
        assert_eq!(anthropic_version(None), "2023-06-01");
    }
}
