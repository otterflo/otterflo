//! Otterflo's model prices (packages/model-prices/prices.json): the rates a model's calls are billed
//! at, by the day and by the call's size, and the prices a run brings for models the table doesn't
//! have. The file is read into the crate when it compiles (the build script checks it first), so
//! everything built with this crate prices with the same table as the product API, which imports
//! the same file (apps/api/src/spend/lib/model-rates.ts). packages/model-prices/cases.json pins the
//! arithmetic in both languages.
//!
//! Days are `YYYY-MM-DD`, in UTC: a price change starts at midnight UTC of its day.

use crate::price_file::{self, PriceFile};
pub use crate::price_file::{
    CacheWrites, ImageModelPrice, ImageRates, ImageTokens, LongContext, ModelPrice, PriceChange,
    TranscriptionModelPrice, WebSearches,
};
use crate::pricing::{CACHE_WRITE_1H, Rates};
use serde::{Deserialize, Serialize};
use std::sync::LazyLock;

static FILE: LazyLock<PriceFile> = LazyLock::new(|| {
    price_file::parse(include_str!("../../../packages/model-prices/prices.json"))
        // The build script has read this same file with the same checks.
        .unwrap_or_else(|problems| panic!("packages/model-prices/prices.json: {problems}"))
});

/// The whole price file.
pub fn file() -> &'static PriceFile {
    &FILE
}

/// The table's price for `<provider>/<model>`. None: the table has no price for it.
pub fn model(provider: &str, model: &str) -> Option<&'static ModelPrice> {
    FILE.models
        .iter()
        .find(|price| price.provider == provider && price.id == model)
}

/// The table's rates on `day` for a call with `input_tokens` of input: the latest change from that
/// day or before, else the model's own, and its long-context tier when the input is over the
/// tier's threshold. None: the table has no price for the model.
pub fn rates_for(provider: &str, model: &str, input_tokens: u64, day: &str) -> Option<Rates> {
    Some(self::model(provider, model)?.rates_on(input_tokens, day))
}

impl ModelPrice {
    /// Its rates on `day` for a call with `input_tokens` of input ([`rates_for`]). A change
    /// replaces the model's rates and its tier from its day on.
    pub fn rates_on(&self, input_tokens: u64, day: &str) -> Rates {
        let (rates, tier) = self
            .changes
            .iter()
            .rev()
            .find(|change| change.from.as_str() <= day)
            .map_or((self.rates, self.long_context), |change| {
                (change.rates, change.long_context)
            });
        match tier {
            Some(tier) if input_tokens > tier.over => tier.rates,
            _ => rates,
        }
    }
}

/// The table's price for a transcription model, `<provider>/<model>` (contracts/product-api.md,
/// "Dictation"). None: the table has no price for it.
pub fn transcription_model(
    provider: &str,
    model: &str,
) -> Option<&'static TranscriptionModelPrice> {
    FILE.transcription_models
        .iter()
        .find(|price| price.provider == provider && price.id == model)
}

impl TranscriptionModelPrice {
    /// What `seconds` of audio cost, in US dollars: its minutes at the model's price, unrounded
    /// (packages/model-prices/cases.json, `transcription`). No audio, or less than none, costs nothing.
    pub fn dollars(&self, seconds: f64) -> f64 {
        if seconds.is_finite() && seconds > 0.0 {
            seconds / 60.0 * self.dollars_per_minute
        } else {
            0.0
        }
    }

    /// The same, in cents, as the ledger counts.
    pub fn cents(&self, seconds: f64) -> f64 {
        self.dollars(seconds) * 100.0
    }
}

/// What one web search on the provider's side costs, in US dollars. None: its searches have no
/// price, so the model proxy refuses them.
pub fn web_search_dollars(provider: &str) -> Option<f64> {
    FILE.web_searches.dollars.get(provider).copied()
}

/// How many times the input price a call's worst case reserves its input at: an hour's cache
/// write, the dearest, where the provider's API writes the prompt cache at a price (Anthropic's);
/// the input price elsewhere.
pub fn worst_case_write(provider: &str) -> f64 {
    if FILE.cache_writes.providers.iter().any(|p| p == provider) {
        CACHE_WRITE_1H
    } else {
        1.0
    }
}

/// A price that isn't the table's, in US dollars per million tokens, as a run's context carries
/// it (`model.prices`, contracts/spend.md, "Model prices"): a workspace's own for a model the table
/// doesn't have, the operator's for an included model, or Otterflo Cloud's for its models. Cloud
/// prices count before the table's (`over_table`): a run on the cloud's models pays the cloud's
/// rates (contracts/cloud-services.md, "Billing hooks").
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomPrice {
    pub model: String,
    pub input: f64,
    pub output: f64,
    /// Left out or null: cached input costs the input price.
    #[serde(default)]
    pub cached_input: Option<f64>,
    /// Its long-context tier (Otterflo Cloud's, for the models that have one).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub long_context: Option<CustomTier>,
    /// Set by whoever reads the context, never sent: the price counts before the table's.
    #[serde(skip)]
    pub over_table: bool,
}

/// A custom price's long-context tier: a call whose input is over `over` tokens counts at these
/// rates, the whole call.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomTier {
    pub over: u64,
    pub input: f64,
    pub output: f64,
    #[serde(default)]
    pub cached_input: Option<f64>,
}

fn checked(input: f64, output: f64, cached_input: Option<f64>) -> Option<Rates> {
    let fine = |value: f64| value.is_finite() && value >= 0.0;
    (fine(input) && fine(output) && cached_input.is_none_or(fine)).then_some(Rates {
        input,
        output,
        cached_input,
    })
}

impl CustomPrice {
    /// Its rates for a call with `input_tokens` of input: the tier's when the input is over its
    /// threshold. None when one of its numbers, its tier's included, isn't a price: a broken price
    /// is no price.
    pub fn rates(&self, input_tokens: u64) -> Option<Rates> {
        let base = checked(self.input, self.output, self.cached_input)?;
        let Some(tier) = &self.long_context else {
            return Some(base);
        };
        let long = checked(tier.input, tier.output, tier.cached_input)?;
        Some(if input_tokens > tier.over { long } else { base })
    }
}

/// The first of `custom`'s prices for the model, of the kind asked: over the table or not.
fn custom_price<'a>(
    custom: &'a [CustomPrice],
    model: &str,
    over_table: bool,
) -> Option<&'a CustomPrice> {
    custom
        .iter()
        .find(|price| price.over_table == over_table && price.model == model)
}

/// The rates for a call: a price over the table first (Otterflo Cloud's), then the table's, then
/// the run's own price for a model the table doesn't have, whatever its provider. The table wins
/// over a workspace's price, so nobody prices a model below what its provider charges. None: no
/// price.
pub fn rates_with(
    custom: &[CustomPrice],
    provider: &str,
    model: &str,
    input_tokens: u64,
    day: &str,
) -> Option<Rates> {
    if let Some(rates) =
        custom_price(custom, model, true).and_then(|price| price.rates(input_tokens))
    {
        return Some(rates);
    }
    rates_for(provider, model, input_tokens, day)
        .or_else(|| custom_price(custom, model, false)?.rates(input_tokens))
}

/// Whether the model has a price: the table's, or a sound one among `custom`.
pub fn has_price_with(custom: &[CustomPrice], provider: &str, model: &str) -> bool {
    let sound = |over_table: bool| {
        custom_price(custom, model, over_table).is_some_and(|price| price.rates(0).is_some())
    };
    sound(true) || self::model(provider, model).is_some() || sound(false)
}

/// The highest rates a call to the model could be billed at on `day`, whatever its size: the
/// long-context tier's where they are dearer. For reserving a call's worst case before it goes.
pub fn highest_rates_with(
    custom: &[CustomPrice],
    provider: &str,
    model: &str,
    day: &str,
) -> Option<Rates> {
    let base = rates_with(custom, provider, model, 0, day)?;
    let long = rates_with(custom, provider, model, u64::MAX, day).unwrap_or(base);
    let cached = match (base.cached_input, long.cached_input) {
        (Some(a), Some(b)) => Some(a.max(b)),
        (a, b) => a.or(b),
    };
    Some(Rates {
        input: base.input.max(long.input),
        output: base.output.max(long.output),
        cached_input: cached,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pricing::{CACHE_WRITE_5M, StepUsage, cost_cents, worst_case_cents};

    #[derive(Deserialize)]
    struct Cases {
        prices: Vec<PriceCase>,
        transcription: Vec<TranscriptionCase>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct TranscriptionCase {
        name: String,
        provider: String,
        model: String,
        seconds: f64,
        dollars_per_minute: Option<f64>,
        cents: Option<f64>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct PriceCase {
        name: String,
        provider: String,
        model: String,
        at: String,
        usage: CaseUsage,
        #[serde(default)]
        custom: Vec<CustomPrice>,
        #[serde(default)]
        cloud: Vec<CustomPrice>,
        rates: Option<Rates>,
        cents: Option<f64>,
        highest: Option<Rates>,
        worst_cents: Option<f64>,
    }

    /// A call's counts as the cases write them; any left out is 0.
    #[derive(Default, Deserialize)]
    #[serde(default, rename_all = "camelCase")]
    struct CaseUsage {
        input_tokens: u64,
        output_tokens: u64,
        cached_input_tokens: u64,
        cache_write_tokens: u64,
        cache_write1h_tokens: u64,
        web_searches: u64,
    }

    impl From<&CaseUsage> for StepUsage {
        fn from(usage: &CaseUsage) -> StepUsage {
            StepUsage {
                input_tokens: usage.input_tokens,
                output_tokens: usage.output_tokens,
                cached_input_tokens: usage.cached_input_tokens,
                cache_write_tokens: usage.cache_write_tokens,
                cache_write_1h_tokens: usage.cache_write1h_tokens,
                web_searches: usage.web_searches,
            }
        }
    }

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() <= 1e-9 * b.abs().max(1.0)
    }

    fn same_rates(a: Option<Rates>, b: Option<Rates>) -> bool {
        match (a, b) {
            (Some(a), Some(b)) => {
                close(a.input, b.input)
                    && close(a.output, b.output)
                    && match (a.cached_input, b.cached_input) {
                        (Some(x), Some(y)) => close(x, y),
                        (x, y) => x == y,
                    }
            }
            (a, b) => a == b,
        }
    }

    fn same_cents(a: Option<f64>, b: Option<f64>) -> bool {
        match (a, b) {
            (Some(a), Some(b)) => close(a, b),
            (a, b) => a == b,
        }
    }

    /// The cases the API's tests read too (apps/api/src/spend/lib/__tests__/model-rates.spec.ts).
    #[test]
    fn prices_calls_as_the_shared_cases_say() {
        let cases: Cases =
            serde_json::from_str(include_str!("../../../packages/model-prices/cases.json"))
                .unwrap();
        assert!(cases.prices.len() > 20);
        for case in &cases.prices {
            assert!(case.at.ends_with('Z'), "{}: `at` is in UTC", case.name);
            let day = &case.at[..10];
            let prices: Vec<CustomPrice> = case
                .cloud
                .iter()
                .map(|price| CustomPrice {
                    over_table: true,
                    ..price.clone()
                })
                .chain(case.custom.iter().cloned())
                .collect();
            let usage = StepUsage::from(&case.usage);
            let (provider, model) = (case.provider.as_str(), case.model.as_str());

            let rates = rates_with(&prices, provider, model, usage.input_tokens, day);
            assert!(
                same_rates(rates, case.rates),
                "{}: rates {rates:?}",
                case.name
            );
            let cents = rates.and_then(|r| cost_cents(r, usage, web_search_dollars(provider)));
            assert!(
                same_cents(cents, case.cents),
                "{}: cents {cents:?}",
                case.name
            );
            assert_eq!(
                has_price_with(&prices, provider, model),
                rates.is_some(),
                "{}",
                case.name
            );

            let highest = highest_rates_with(&prices, provider, model, day);
            assert!(
                same_rates(highest, case.highest),
                "{}: highest {highest:?}",
                case.name
            );
            let searches = match usage.web_searches {
                0 => Some(0.0),
                n => web_search_dollars(provider).map(|dollars| n as f64 * dollars * 100.0),
            };
            let worst = highest.zip(searches).map(|(rates, searches)| {
                worst_case_cents(rates, worst_case_write(provider), usage, searches)
            });
            assert!(
                same_cents(worst, case.worst_cents),
                "{}: worst {worst:?}",
                case.name
            );
        }
    }

    /// The cases the API's tests read too (apps/api/src/dictation/lib/__tests__/transcription.spec.ts).
    #[test]
    fn prices_transcriptions_as_the_shared_cases_say() {
        let cases: Cases =
            serde_json::from_str(include_str!("../../../packages/model-prices/cases.json"))
                .unwrap();
        assert!(cases.transcription.len() >= 3);
        for case in &cases.transcription {
            let price = transcription_model(&case.provider, &case.model);
            assert_eq!(
                price.map(|p| p.dollars_per_minute),
                case.dollars_per_minute,
                "{}",
                case.name
            );
            let cents = price.map(|p| p.cents(case.seconds));
            assert!(
                same_cents(cents, case.cents),
                "{}: cents {cents:?}",
                case.name
            );
        }
        // Nothing for no audio, or for a length that isn't one.
        let price = transcription_model("openai", "gpt-transcribe").unwrap();
        assert_eq!(price.cents(-5.0), 0.0);
        assert_eq!(price.cents(f64::NAN), 0.0);
    }

    #[test]
    fn reads_the_price_file() {
        let file = file();
        assert!(file.problems().is_empty());
        assert!(file.models.len() >= 16);
        // The build script wrote the constants from the same file.
        assert_eq!(CACHE_WRITE_5M, file.cache_writes.five_minutes);
        assert_eq!(CACHE_WRITE_1H, file.cache_writes.one_hour);
        assert_eq!(worst_case_write("anthropic"), CACHE_WRITE_1H);
        assert_eq!(worst_case_write("openai"), 1.0);
        assert_eq!(web_search_dollars("anthropic"), Some(0.01));
        assert_eq!(web_search_dollars("mistral"), None);
        assert!(model("anthropic", "claude-sonnet-5-5").is_some_and(|m| m.images));
        assert!(model("openai-compatible", "llama3.3:70b").is_none());
        assert_eq!(file.image_models.len(), 2);
        assert!(transcription_model("openai", "gpt-transcribe").is_some());
        assert_eq!(file.transcription_models.len(), 5);
        // Transcription models aren't run models, nor the other way round.
        assert!(model("openai", "gpt-transcribe").is_none());
        assert!(transcription_model("openai", "gpt-6-luna").is_none());
    }

    #[test]
    fn refuses_a_price_file_with_a_broken_price() {
        let text = include_str!("../../../packages/model-prices/prices.json");
        let mut file: serde_json::Value = serde_json::from_str(text).unwrap();
        file["models"][0]["rates"]["input"] = serde_json::json!(-1);
        file["models"][2]["changes"] = serde_json::json!([
            { "from": "2027-02-30", "rates": { "input": 1, "output": 1, "cachedInput": null }, "longContext": null }
        ]);
        file["models"][3]["id"] = file["models"][1]["id"].clone();
        let problems = price_file::parse(&file.to_string()).unwrap_err();
        assert!(
            problems.contains("claude-opus-5-5 rates: input is -1"),
            "{problems}"
        );
        assert!(
            problems.contains("\"2027-02-30\" isn't a day"),
            "{problems}"
        );
        assert!(
            problems.contains("anthropic/claude-sonnet-5-5 is in models twice"),
            "{problems}"
        );
        let mut transcription: serde_json::Value = serde_json::from_str(text).unwrap();
        transcription["transcriptionModels"][0]["dollarsPerMinute"] = serde_json::json!(-0.01);
        let twice = transcription["transcriptionModels"][0].clone();
        transcription["transcriptionModels"]
            .as_array_mut()
            .unwrap()
            .push(twice);
        let problems = price_file::parse(&transcription.to_string()).unwrap_err();
        assert!(
            problems.contains("elevenlabs/scribe_v3: dollarsPerMinute is -0.01"),
            "{problems}"
        );
        assert!(
            problems.contains("elevenlabs/scribe_v3 is in transcriptionModels twice"),
            "{problems}"
        );
        // A field it doesn't know, or a tier left out of a change, doesn't read at all.
        let mut typo: serde_json::Value = serde_json::from_str(text).unwrap();
        typo["models"][0]["rates"]["cachedinput"] = serde_json::json!(0.1);
        assert!(price_file::parse(&typo.to_string()).is_err());
        let mut dropped: serde_json::Value = serde_json::from_str(text).unwrap();
        dropped["models"][11]["changes"][0]
            .as_object_mut()
            .unwrap()
            .remove("longContext");
        assert!(
            price_file::parse(&dropped.to_string())
                .unwrap_err()
                .contains("longContext")
        );
    }

    #[test]
    fn a_change_brings_its_own_long_context_tier() {
        let tier = |over, input| {
            Some(LongContext {
                over,
                rates: Rates {
                    input,
                    output: 1.0,
                    cached_input: None,
                },
            })
        };
        let price = ModelPrice {
            provider: "x".into(),
            id: "m".into(),
            checked: "2026-11-21".into(),
            rates: Rates {
                input: 1.0,
                output: 1.0,
                cached_input: None,
            },
            long_context: tier(10, 2.0),
            changes: vec![PriceChange {
                from: "2026-12-01".into(),
                rates: Rates {
                    input: 3.0,
                    output: 1.0,
                    cached_input: None,
                },
                long_context: tier(20, 6.0),
            }],
            images: false,
        };
        let input = |input_tokens: u64, day: &str| price.rates_on(input_tokens, day).input;
        assert_eq!(input(10, "2026-11-30"), 1.0);
        assert_eq!(input(15, "2026-11-30"), 2.0);
        // From the change's day: its rates, and its own tier with its own threshold.
        assert_eq!(input(15, "2026-12-01"), 3.0);
        assert_eq!(input(25, "2026-12-01"), 6.0);
    }

    #[test]
    fn reads_a_cloud_price_with_its_tier_from_a_context() {
        let price: CustomPrice = serde_json::from_value(serde_json::json!({
            "model": "claude-haiku-5-5", "input": 0.1, "output": 0.5, "cachedInput": 0.01,
            "longContext": { "over": 100000, "input": 0.5, "output": 2.5, "cachedInput": 0.05 }
        }))
        .unwrap();
        assert_eq!(price.rates(100_000).map(|r| r.input), Some(0.1));
        assert_eq!(price.rates(100_001).map(|r| r.input), Some(0.5));
        // Without a tier, or with it null: the base rates at any size.
        for tier in [serde_json::json!(null), serde_json::json!("absent")] {
            let mut value = serde_json::json!({ "model": "m", "input": 1, "output": 2 });
            if tier.is_null() {
                value["longContext"] = tier;
            }
            let price: CustomPrice = serde_json::from_value(value).unwrap();
            assert_eq!(
                price.rates(u64::MAX),
                Some(Rates {
                    input: 1.0,
                    output: 2.0,
                    cached_input: None
                })
            );
        }
        // Sent on as it came, with no tier where there is none.
        let plain = CustomPrice {
            model: "m".into(),
            input: 1.0,
            output: 2.0,
            cached_input: None,
            long_context: None,
            over_table: true,
        };
        assert_eq!(
            serde_json::to_value(&plain).unwrap(),
            serde_json::json!({ "model": "m", "input": 1.0, "output": 2.0, "cachedInput": null })
        );
    }
}
