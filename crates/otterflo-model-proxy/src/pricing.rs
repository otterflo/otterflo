//! What a model call costs: its counts ([`StepUsage`]), the rates it is billed at ([`Rates`]),
//! and the arithmetic both the runner's model proxy and Otterflo Cloud's model gateway price
//! with. The rates themselves are the caller's: the runner's price table, the gateway's catalog.

/// Rates in US dollars per million tokens.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rates {
    pub input: f64,
    pub output: f64,
    /// Input tokens read from the provider's prompt cache.
    pub cached_input: Option<f64>,
}

/// Cache writes cost more than plain input (Anthropic): 1.25 times the input price for five
/// minutes, twice for an hour. From https://platform.claude.com/docs/en/about-claude/pricing,
/// checked 2026-11-22.
pub const CACHE_WRITE_5M: f64 = 1.25;
pub const CACHE_WRITE_1H: f64 = 2.0;

/// The output a call that names no limit is reserved for.
pub const DEFAULT_MAX_OUTPUT_TOKENS: u64 = 128_000;
/// The least output a call may be lowered to when its worst case doesn't fit what is left
/// (contracts/spend.md, "Sizing holds"). A call that asks for less keeps its ask.
pub const MIN_OUTPUT_TOKENS: u64 = 4_096;
/// A call's input tokens are reserved as its size in bytes divided by this.
pub const BYTES_PER_INPUT_TOKEN: u64 = 4;

/// One model call's counts, as the model proxy reads them.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct StepUsage {
    /// Every input token, cache reads and writes included.
    pub input_tokens: u64,
    pub output_tokens: u64,
    /// Input tokens read from the prompt cache.
    pub cached_input_tokens: u64,
    /// Input tokens written to the prompt cache.
    pub cache_write_tokens: u64,
    /// Of those, the ones written for an hour.
    pub cache_write_1h_tokens: u64,
    /// Web searches the provider ran for the call.
    pub web_searches: u64,
}

impl StepUsage {
    pub fn tokens(input: u64, output: u64, cached: u64) -> StepUsage {
        StepUsage {
            input_tokens: input,
            output_tokens: output,
            cached_input_tokens: cached,
            ..Default::default()
        }
    }
}

/// A call's cost in US cents at `rates`, with `search_dollars` for each web search the provider
/// ran. None when the call ran searches and they have no price.
pub fn cost_cents(rates: Rates, usage: StepUsage, search_dollars: Option<f64>) -> Option<f64> {
    let input = usage.input_tokens;
    let cached = usage.cached_input_tokens.min(input);
    let writes = usage.cache_write_tokens.min(input - cached);
    let long_writes = usage.cache_write_1h_tokens.min(writes);
    let plain = input - cached - writes;
    let tokens = plain as f64 * rates.input
        + cached as f64 * rates.cached_input.unwrap_or(rates.input)
        + (writes - long_writes) as f64 * rates.input * CACHE_WRITE_5M
        + long_writes as f64 * rates.input * CACHE_WRITE_1H
        + usage.output_tokens as f64 * rates.output;
    let searches = match usage.web_searches {
        0 => 0.0,
        n => n as f64 * search_dollars?,
    };
    Some((tokens / 1_000_000.0 + searches) * 100.0)
}

/// What one inline image is reserved as, in input tokens, in place of its base64 text: above
/// every provider's largest image after its own resizing, as their docs said on 2026-11-30
/// (Anthropic about 6,600, Mistral about 4,100, OpenAI and Google less). Its actual tokens come
/// back in the provider's usage, as the rest of the input's do.
pub const IMAGE_WORST_TOKENS: u64 = 10_000;

/// The images a call sends inline: how many, and the bytes of their base64 text.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct InlineImages {
    pub count: u64,
    pub bytes: u64,
}

impl InlineImages {
    /// Finds them anywhere in a call's JSON: Anthropic's `image` blocks with a `base64` source,
    /// Chat Completions' `image_url` and the Responses API's `input_image` with a `data:` URL
    /// (in messages and in tool results alike).
    pub fn find(value: &serde_json::Value) -> InlineImages {
        use serde_json::Value;
        let mut found = InlineImages::default();
        let mut stack = vec![value];
        while let Some(value) = stack.pop() {
            match value {
                Value::Array(items) => stack.extend(items),
                Value::Object(object) => {
                    let kind = object.get("type").and_then(Value::as_str);
                    let data = match kind {
                        Some("image") => object
                            .get("source")
                            .filter(|s| s.get("type").and_then(Value::as_str) == Some("base64"))
                            .and_then(|s| s.get("data"))
                            .and_then(Value::as_str),
                        Some("image_url" | "input_image") => match object.get("image_url") {
                            Some(Value::String(url)) => Some(url.as_str()),
                            Some(Value::Object(inner)) => inner.get("url").and_then(Value::as_str),
                            _ => None,
                        }
                        .filter(|url| url.starts_with("data:image/")),
                        _ => None,
                    };
                    match data {
                        Some(data) => {
                            found.count += 1;
                            found.bytes += data.len() as u64;
                        }
                        None => stack.extend(object.values()),
                    }
                }
                _ => {}
            }
        }
        found
    }
}

/// [`worst_case_usage`] for a call that sends `images` inline: their base64 text isn't counted
/// by its size, and each image counts as [`IMAGE_WORST_TOKENS`] instead.
pub fn worst_case_usage_with_images(
    body_bytes: usize,
    images: InlineImages,
    max_output_tokens: u64,
    web_input_tokens: u64,
    web_searches: u64,
) -> StepUsage {
    let text_bytes = (body_bytes as u64).saturating_sub(images.bytes) as usize;
    let mut usage = worst_case_usage(
        text_bytes,
        max_output_tokens,
        web_input_tokens,
        web_searches,
    );
    usage.input_tokens += images.count * IMAGE_WORST_TOKENS;
    usage
}

/// A call's worst case in tokens, before it goes out: its input estimated from its size (plus
/// what web tools may add to it), all the output it may write, and every web search it may run.
pub fn worst_case_usage(
    body_bytes: usize,
    max_output_tokens: u64,
    web_input_tokens: u64,
    web_searches: u64,
) -> StepUsage {
    StepUsage {
        input_tokens: (body_bytes as u64).div_ceil(BYTES_PER_INPUT_TOKEN) + web_input_tokens,
        output_tokens: max_output_tokens,
        web_searches,
        ..Default::default()
    }
}

/// The worst case's cost in US cents at the model's highest `rates`. Input is reserved as if it
/// were all written to the prompt cache at `write` times the input price (an hour's write, its
/// dearest price, on Anthropic; 1 elsewhere); `search_cents` is what its web searches may cost.
pub fn worst_case_cents(rates: Rates, write: f64, worst: StepUsage, search_cents: f64) -> f64 {
    (worst.input_tokens as f64 * rates.input * write + worst.output_tokens as f64 * rates.output)
        / 1_000_000.0
        * 100.0
        + search_cents
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_inline_images_as_images_not_as_their_base64_text() {
        let data = "A".repeat(4_000_000);
        let anthropic = serde_json::json!({ "messages": [{ "role": "user", "content": [
            { "type": "text", "text": "What is this?" },
            { "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": data } },
            { "type": "image", "source": { "type": "url", "url": "https://example.com/a.png" } },
        ] }] });
        let found = InlineImages::find(&anthropic);
        assert_eq!(
            found,
            InlineImages {
                count: 1,
                bytes: 4_000_000
            }
        );
        let chat = serde_json::json!({ "messages": [{ "role": "user", "content": [
            { "type": "image_url", "image_url": { "url": format!("data:image/png;base64,{data}") } },
            { "type": "image_url", "image_url": "data:image/jpeg;base64,AAAA" },
        ] }] });
        assert_eq!(InlineImages::find(&chat).count, 2);
        let body = anthropic.to_string().len();
        let usage = worst_case_usage_with_images(body, found, 1_000, 0, 0);
        // A screenshot of 4 MB reserves 10,000 tokens, not a million.
        assert!(
            usage.input_tokens > IMAGE_WORST_TOKENS
                && usage.input_tokens < IMAGE_WORST_TOKENS + 200
        );
        assert_eq!(
            worst_case_usage_with_images(body, InlineImages::default(), 1_000, 0, 0),
            worst_case_usage(body, 1_000, 0, 0)
        );
    }

    const SONNET: Rates = Rates {
        input: 2.0,
        output: 10.0,
        cached_input: Some(0.1),
    };

    fn near(a: Option<f64>, b: f64) -> bool {
        a.is_some_and(|a| (a - b).abs() < 1e-6)
    }

    #[test]
    fn prices_input_cache_reads_and_writes_and_output() {
        assert!(near(
            cost_cents(SONNET, StepUsage::tokens(1_000_000, 100_000, 0), None),
            300.0
        ));
        // 600k plain, 200k read at $0.10, 100k written for 5 minutes, 100k for an hour.
        let usage = StepUsage {
            input_tokens: 1_000_000,
            output_tokens: 0,
            cached_input_tokens: 200_000,
            cache_write_tokens: 200_000,
            cache_write_1h_tokens: 100_000,
            web_searches: 0,
        };
        let dollars = 0.6 * 2.0 + 0.2 * 0.1 + 0.1 * 2.0 * 1.25 + 0.1 * 2.0 * 2.0;
        assert!(near(cost_cents(SONNET, usage, None), dollars * 100.0));
    }

    #[test]
    fn web_searches_need_a_price() {
        let usage = StepUsage {
            web_searches: 3,
            ..Default::default()
        };
        assert_eq!(cost_cents(SONNET, usage, None), None);
        assert!(near(cost_cents(SONNET, usage, Some(0.01)), 3.0));
    }

    #[test]
    fn the_worst_case_reserves_the_input_by_size_and_every_output_token() {
        let worst = worst_case_usage(4001, 1000, 20_000, 2);
        assert_eq!(worst.input_tokens, 1001 + 20_000);
        assert_eq!(worst.output_tokens, 1000);
        assert_eq!(worst.web_searches, 2);
        let cents = worst_case_cents(SONNET, CACHE_WRITE_1H, worst, 2.0);
        let expected = (21_001.0 * 2.0 * 2.0 + 1000.0 * 10.0) / 1_000_000.0 * 100.0 + 2.0;
        assert!((cents - expected).abs() < 1e-9);
    }
}
