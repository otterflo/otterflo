//! The shape of Otterflo's model price file, `packages/model-prices/prices.json`, and the checks it
//! must pass. The crate's build script reads the file with these types and fails the build when it
//! doesn't pass them, so nothing built with this crate ships a table it can't read; `prices.rs` reads
//! the same file when it is first used. Self-contained (serde and std only): the build script
//! compiles this file on its own.

use serde::{Deserialize, Deserializer};
use std::collections::BTreeMap;

/// Rates in US dollars per million tokens.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Rates {
    pub input: f64,
    pub output: f64,
    /// Input tokens read from the provider's prompt cache. None: they cost the input price.
    #[serde(deserialize_with = "nullable")]
    pub cached_input: Option<f64>,
}

/// A field that must be there, null or not.
fn nullable<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer)
}

/// The whole file.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PriceFile {
    pub about: String,
    /// Each provider's pricing page, by provider id.
    pub sources: BTreeMap<String, String>,
    pub cache_writes: CacheWrites,
    pub web_searches: WebSearches,
    pub models: Vec<ModelPrice>,
    pub image_models: Vec<ImageModelPrice>,
    pub transcription_models: Vec<TranscriptionModelPrice>,
}

/// What writing input to the prompt cache costs, as a multiple of the input price.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CacheWrites {
    pub about: String,
    /// The providers whose APIs write the prompt cache at a price.
    pub providers: Vec<String>,
    /// Input written for five minutes.
    pub five_minutes: f64,
    /// Input written for an hour: the dearest, which a call's worst case reserves its input at.
    pub one_hour: f64,
    pub checked: String,
}

/// What one web search on the provider's side costs.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WebSearches {
    pub about: String,
    /// US dollars per search, by provider. A provider that isn't here has no price for them.
    pub dollars: BTreeMap<String, f64>,
    pub checked: String,
}

/// One model the table prices, as `<provider>/<id>`.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelPrice {
    pub provider: String,
    pub id: String,
    /// The day its price was read from the provider's page (YYYY-MM-DD).
    pub checked: String,
    pub rates: Rates,
    #[serde(deserialize_with = "nullable")]
    pub long_context: Option<LongContext>,
    /// Price changes the provider announced, oldest first.
    pub changes: Vec<PriceChange>,
    /// The model sees images (contracts/agent-runs.md, "Images in a run").
    pub images: bool,
}

/// Higher rates for a call whose input is over `over` tokens: the whole call counts at them.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LongContext {
    pub over: u64,
    pub rates: Rates,
}

/// A price from its day on: its rates and its long-context tier replace the model's. The tier is
/// stated on every change, null or not, so a change can't drop one by leaving it out.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PriceChange {
    /// The day it starts, YYYY-MM-DD (UTC).
    pub from: String,
    pub rates: Rates,
    #[serde(deserialize_with = "nullable")]
    pub long_context: Option<LongContext>,
}

/// One image model `generate_image` can use (contracts/model-routing.md, "Images"). The product
/// API prices these calls; nothing in Rust does yet.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImageModelPrice {
    pub provider: String,
    pub id: String,
    pub checked: String,
    pub rates: ImageRates,
    pub image_tokens: ImageTokens,
    /// The most a call writes, image, text and thinking together.
    pub max_output_tokens: u64,
}

/// US dollars per million tokens: input, text and thinking output, and the image's own tokens.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImageRates {
    pub input: f64,
    pub output: f64,
    pub image: f64,
}

/// The image tokens one image of each size counts as.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ImageTokens {
    #[serde(rename = "1K")]
    pub one_k: u64,
    #[serde(rename = "2K")]
    pub two_k: u64,
    #[serde(rename = "4K")]
    pub four_k: u64,
}

/// One transcription model dictation can use (contracts/product-api.md, "Dictation"), billed by
/// the length of its audio rather than by tokens. The product API prices dictation with it, and
/// Otterflo Cloud's model gateway reads it through [`crate::prices::transcription_model`].
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TranscriptionModelPrice {
    pub provider: String,
    pub id: String,
    pub checked: String,
    /// US dollars per minute of audio.
    pub dollars_per_minute: f64,
}

/// Reads the file and checks it. The error lists every problem found, one per line.
pub fn parse(text: &str) -> Result<PriceFile, String> {
    let file: PriceFile =
        serde_json::from_str(text).map_err(|error| format!("it doesn't read: {error}"))?;
    let problems = file.problems();
    if problems.is_empty() {
        Ok(file)
    } else {
        Err(problems.join("\n"))
    }
}

/// A number that can be a price: finite and not below zero.
fn price(value: f64) -> bool {
    value.is_finite() && value >= 0.0
}

/// Adds a problem for each of `rates`' numbers that isn't a price.
fn rates(what: &str, rates: &Rates, problems: &mut Vec<String>) {
    for (field, value) in [
        ("input", Some(rates.input)),
        ("output", Some(rates.output)),
        ("cachedInput", rates.cached_input),
    ] {
        if let Some(value) = value
            && !price(value)
        {
            problems.push(format!("{what}: {field} is {value}, which isn't a price"));
        }
    }
}

/// `YYYY-MM-DD`, a day that exists.
fn is_day(text: &str) -> bool {
    let bytes = text.as_bytes();
    if bytes.len() != 10
        || bytes[4] != b'-'
        || bytes[7] != b'-'
        || !text
            .char_indices()
            .all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
    {
        return false;
    }
    let number = |range: std::ops::Range<usize>| text[range].parse::<u32>().unwrap_or(0);
    let (year, month, day) = (number(0..4), number(5..7), number(8..10));
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => return false,
    };
    (1..=days).contains(&day)
}

/// A provider's or a model's id: not empty, no slash (keys are `<provider>/<id>`), no spaces.
fn is_id(text: &str) -> bool {
    !text.is_empty() && !text.contains('/') && !text.chars().any(char::is_whitespace)
}

impl PriceFile {
    /// Everything wrong with the file, one sentence each.
    pub fn problems(&self) -> Vec<String> {
        let mut problems = Vec::new();
        if self.sources.is_empty() {
            problems.push("sources names no provider".to_string());
        }
        for (provider, source) in &self.sources {
            if !is_id(provider) || source.trim().is_empty() {
                problems.push(format!("sources: {provider:?} needs an id and a page"));
            }
        }
        let known = |provider: &str| self.sources.contains_key(provider);

        let writes = &self.cache_writes;
        if !(writes.five_minutes.is_finite() && writes.five_minutes >= 1.0) {
            problems.push(format!(
                "cacheWrites: fiveMinutes is {}; a write costs at least the input price",
                writes.five_minutes
            ));
        }
        if !(writes.one_hour.is_finite() && writes.one_hour >= writes.five_minutes) {
            problems.push(format!(
                "cacheWrites: oneHour is {}; it must be the dearest write, at least fiveMinutes",
                writes.one_hour
            ));
        }
        for provider in &writes.providers {
            if !known(provider) {
                problems.push(format!("cacheWrites: {provider} isn't in sources"));
            }
        }
        if !is_day(&writes.checked) {
            problems.push(format!(
                "cacheWrites: checked {:?} isn't a day",
                writes.checked
            ));
        }

        for (provider, dollars) in &self.web_searches.dollars {
            if !known(provider) {
                problems.push(format!("webSearches: {provider} isn't in sources"));
            }
            if !price(*dollars) {
                problems.push(format!("webSearches: {provider}'s {dollars} isn't a price"));
            }
        }
        if !is_day(&self.web_searches.checked) {
            problems.push(format!(
                "webSearches: checked {:?} isn't a day",
                self.web_searches.checked
            ));
        }

        if self.models.is_empty() {
            problems.push("models lists no model".to_string());
        }
        let mut keys = std::collections::BTreeSet::new();
        for model in &self.models {
            let key = format!("{}/{}", model.provider, model.id);
            if !known(&model.provider) {
                problems.push(format!("{key}: its provider isn't in sources"));
            }
            if !is_id(&model.id) {
                problems.push(format!("{key}: {:?} can't be a model id", model.id));
            }
            if !keys.insert(key.clone()) {
                problems.push(format!("{key} is in models twice"));
            }
            if !is_day(&model.checked) {
                problems.push(format!("{key}: checked {:?} isn't a day", model.checked));
            }
            rates(&format!("{key} rates"), &model.rates, &mut problems);
            if let Some(tier) = &model.long_context {
                rates(&format!("{key} longContext"), &tier.rates, &mut problems);
            }
            let mut last: Option<&str> = None;
            for change in &model.changes {
                let what = format!("{key} change from {}", change.from);
                if !is_day(&change.from) {
                    problems.push(format!("{what}: {:?} isn't a day", change.from));
                }
                if last.is_some_and(|last| last >= change.from.as_str()) {
                    problems.push(format!("{what}: changes go oldest first, one a day"));
                }
                last = Some(&change.from);
                rates(&what, &change.rates, &mut problems);
                if let Some(tier) = &change.long_context {
                    rates(&format!("{what} longContext"), &tier.rates, &mut problems);
                }
            }
        }

        let mut image_keys = std::collections::BTreeSet::new();
        for model in &self.image_models {
            let key = format!("{}/{}", model.provider, model.id);
            if !known(&model.provider) {
                problems.push(format!("{key}: its provider isn't in sources"));
            }
            if !is_id(&model.id) {
                problems.push(format!("{key}: {:?} can't be a model id", model.id));
            }
            if !image_keys.insert(key.clone()) {
                problems.push(format!("{key} is in imageModels twice"));
            }
            if !is_day(&model.checked) {
                problems.push(format!("{key}: checked {:?} isn't a day", model.checked));
            }
            let r = model.rates;
            if !(price(r.input) && price(r.output) && price(r.image)) {
                problems.push(format!("{key}: its rates must all be prices"));
            }
            let t = model.image_tokens;
            if t.one_k == 0 || t.two_k == 0 || t.four_k == 0 || model.max_output_tokens == 0 {
                problems.push(format!(
                    "{key}: every image size and maxOutputTokens needs a number of tokens"
                ));
            }
        }

        let mut transcription_keys = std::collections::BTreeSet::new();
        for model in &self.transcription_models {
            let key = format!("{}/{}", model.provider, model.id);
            if !known(&model.provider) {
                problems.push(format!("{key}: its provider isn't in sources"));
            }
            if !is_id(&model.id) {
                problems.push(format!("{key}: {:?} can't be a model id", model.id));
            }
            if !transcription_keys.insert(key.clone()) {
                problems.push(format!("{key} is in transcriptionModels twice"));
            }
            if !is_day(&model.checked) {
                problems.push(format!("{key}: checked {:?} isn't a day", model.checked));
            }
            if !price(model.dollars_per_minute) {
                problems.push(format!(
                    "{key}: dollarsPerMinute is {}, which isn't a price",
                    model.dollars_per_minute
                ));
            }
        }
        problems
    }
}
