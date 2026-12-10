//! What a run's model calls cost, in US dollars per million tokens. The prices are Otterflo's price
//! table, packages/model-prices/prices.json, which the shared crate (crates/otterflo-model-proxy,
//! `prices`) reads when it compiles and the product API imports, with the arithmetic both price
//! with; packages/model-prices/cases.json pins it in Rust and TypeScript. A model that isn't in the
//! table has no price unless the run's context brings one ([`CustomPrice`]): its runs report
//! `costCents` as null, and only their time budget applies. Here: the day a call is priced on,
//! which models see images, and a run's usage.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

pub use otterflo_model_proxy::prices::{CustomPrice, CustomTier, web_search_dollars};
pub use otterflo_model_proxy::pricing::{CACHE_WRITE_1H, CACHE_WRITE_5M, Rates, StepUsage};
use otterflo_model_proxy::{prices, pricing};

/// The day a call is priced on: price changes start at midnight UTC.
fn day(date: DateTime<Utc>) -> String {
    date.format("%Y-%m-%d").to_string()
}

/// The rates for a call ([`prices::rates_with`]): Otterflo Cloud's price first (`over_table`), then
/// the table's, then the run's own price for a model the table doesn't have. None: no price.
pub fn rates_with(
    custom: &[CustomPrice],
    provider: &str,
    model: &str,
    input_tokens: u64,
    date: DateTime<Utc>,
) -> Option<Rates> {
    prices::rates_with(custom, provider, model, input_tokens, &day(date))
}

/// The table's rates in force on `date` for a call with `input_tokens` of input. None: no price.
pub fn rates_for(
    provider: &str,
    model: &str,
    input_tokens: u64,
    date: DateTime<Utc>,
) -> Option<Rates> {
    prices::rates_for(provider, model, input_tokens, &day(date))
}

/// Whether the model sees images: the table says, for the models it has (each provider's own
/// docs, read 2026-11-30). A run on its person's own plan (model id `default`: Claude Code or
/// Codex) uses Claude's or OpenAI's models, which all do. Any other model, an OpenAI-compatible
/// one included, doesn't.
pub fn sees_images(provider: &str, model: &str) -> bool {
    prices::model(provider, model)
        .map(|price| price.images)
        .unwrap_or(model == "default" && matches!(provider, "anthropic" | "openai"))
}

pub fn has_price(provider: &str, model: &str) -> bool {
    has_price_with(&[], provider, model)
}

pub fn has_price_with(custom: &[CustomPrice], provider: &str, model: &str) -> bool {
    prices::has_price_with(custom, provider, model)
}

/// The highest rates a call to the model could be billed at on `date`, whatever its size: the
/// long-context tier where there is one. For reserving a call's worst case before it runs.
pub fn highest_rates(provider: &str, model: &str, date: DateTime<Utc>) -> Option<Rates> {
    highest_rates_with(&[], provider, model, date)
}

pub fn highest_rates_with(
    custom: &[CustomPrice],
    provider: &str,
    model: &str,
    date: DateTime<Utc>,
) -> Option<Rates> {
    prices::highest_rates_with(custom, provider, model, &day(date))
}

/// How many times the input price a call's worst case reserves its input at: an hour's cache write
/// on Anthropic, the input price elsewhere.
pub fn worst_case_write(provider: &str) -> f64 {
    prices::worst_case_write(provider)
}

/// A run's usage. `cost_cents` is None when a call's model has no price.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cost_cents: Option<f64>,
}

impl Usage {
    pub const ZERO: Usage = Usage {
        input_tokens: 0,
        output_tokens: 0,
        cost_cents: Some(0.0),
    };

    /// Rounded for reports: hundredths of a cent.
    pub fn rounded(self) -> Usage {
        Usage {
            cost_cents: self.cost_cents.map(|cents| (cents * 100.0).round() / 100.0),
            ..self
        }
    }
}

/// A call's cost in US cents, or None when the model (or a web search) has no price.
pub fn step_cost_cents(
    provider: &str,
    model: &str,
    usage: StepUsage,
    date: DateTime<Utc>,
) -> Option<f64> {
    step_cost_cents_with(&[], provider, model, usage, date)
}

/// [`step_cost_cents`], with the prices the run's context brings.
pub fn step_cost_cents_with(
    custom: &[CustomPrice],
    provider: &str,
    model: &str,
    usage: StepUsage,
    date: DateTime<Utc>,
) -> Option<f64> {
    let rates = rates_with(custom, provider, model, usage.input_tokens, date)?;
    pricing::cost_cents(rates, usage, web_search_dollars(provider))
}

/// Usage plus one call. Once any call has no price, the run's cost is unknown.
pub fn add_step(
    total: Usage,
    provider: &str,
    model: &str,
    step: StepUsage,
    date: DateTime<Utc>,
) -> Usage {
    add_step_with(&[], total, provider, model, step, date)
}

/// [`add_step`], with the prices the run's context brings.
pub fn add_step_with(
    custom: &[CustomPrice],
    total: Usage,
    provider: &str,
    model: &str,
    step: StepUsage,
    date: DateTime<Utc>,
) -> Usage {
    let cost = step_cost_cents_with(custom, provider, model, step, date);
    Usage {
        input_tokens: total.input_tokens + step.input_tokens,
        output_tokens: total.output_tokens + step.output_tokens,
        cost_cents: match (total.cost_cents, cost) {
            (Some(a), Some(b)) => Some(a + b),
            _ => None,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // The arithmetic's cases are shared with the API (packages/model-prices/cases.json) and run in
    // the crate's tests. These are the runner's own: the day a call is priced on, images, a run's
    // usage, and the prices a run's context brings.

    #[test]
    fn says_which_models_see_images() {
        for price in &prices::file().models {
            assert_eq!(sees_images(&price.provider, &price.id), price.images);
        }
        assert!(sees_images("anthropic", "claude-sonnet-5-5"));
        assert!(!sees_images("openai-compatible", "llama3.3:70b"));
        assert!(!sees_images("anthropic", "claude-unknown"));
        // A run on its person's own plan: Claude Code or Codex.
        assert!(sees_images("anthropic", "default") && sees_images("openai", "default"));
        assert!(!sees_images("mistral", "default"));
    }

    fn at(day: &str) -> DateTime<Utc> {
        format!("{day}T00:00:00Z").parse().unwrap()
    }

    fn near(a: Option<f64>, b: f64) -> bool {
        a.is_some_and(|a| (a - b).abs() < 1e-6)
    }

    #[test]
    fn prices_a_call_on_its_utc_day() {
        // A change starts at midnight UTC, whatever the runner's own time zone.
        let before: DateTime<Utc> = "2026-12-01T00:59:59+01:00".parse().unwrap();
        assert_eq!(
            rates_for("google", "gemini-4-carbon", 10, before)
                .unwrap()
                .input,
            2.0
        );
        assert_eq!(
            rates_for("google", "gemini-4-carbon", 10, at("2026-12-01"))
                .unwrap()
                .input,
            4.0
        );
        assert_eq!(
            highest_rates("google", "gemini-4-carbon", at("2026-12-02")),
            Some(Rates {
                input: 4.0,
                output: 20.0,
                cached_input: Some(0.2)
            })
        );
    }

    #[test]
    fn a_run_costs_the_sum_of_its_calls_until_one_has_no_price() {
        let now = at("2026-11-22");
        let call = StepUsage::tokens;
        let total = add_step(
            Usage::ZERO,
            "anthropic",
            "claude-sonnet-5-5",
            call(1_000_000, 100_000, 0),
            now,
        );
        assert!(near(total.cost_cents, 300.0));
        let total = add_step(total, "anthropic", "claude-sonnet-5-5", call(0, 0, 0), now);
        assert!(near(total.cost_cents, 300.0));
        let total = add_step(total, "anthropic", "claude-unknown", call(1, 1, 0), now);
        assert_eq!(
            total,
            Usage {
                input_tokens: 1_000_001,
                output_tokens: 100_001,
                cost_cents: None
            }
        );
        assert!(has_price("anthropic", "claude-sonnet-5-5"));
        assert!(!has_price("openai-compatible", "llama3.3:70b"));
    }

    #[test]
    fn prices_a_model_the_table_lacks_with_the_runs_price() {
        let now = at("2026-11-22");
        let custom = [CustomPrice {
            model: "llama3.3:70b".into(),
            input: 0.6,
            output: 2.4,
            cached_input: None,
            long_context: None,
            over_table: false,
        }];
        let total = add_step_with(
            &custom,
            Usage::ZERO,
            "openai-compatible",
            "llama3.3:70b",
            StepUsage::tokens(1_000_000, 0, 0),
            now,
        );
        assert!(near(total.cost_cents, 60.0));
        assert!(has_price_with(&custom, "openai-compatible", "llama3.3:70b"));
        assert!(!has_price_with(&custom, "openai-compatible", "qwen3:32b"));
    }

    /// The fix for cloud runs over a long-context threshold: Otterflo Cloud's tier comes in the
    /// context's prices and counts, as the cloud's model gateway counts it. Before, the cloud's base
    /// rates won over the table's tier at every size.
    #[test]
    fn counts_a_cloud_run_over_its_threshold_at_the_clouds_long_context_tier() {
        let now = at("2026-11-22");
        let haiku: CustomPrice = serde_json::from_value(serde_json::json!({
            "model": "claude-haiku-5-5", "input": 0.1, "output": 0.5, "cachedInput": 0.01,
            "longContext": { "over": 100000, "input": 0.5, "output": 2.5, "cachedInput": 0.05 }
        }))
        .unwrap();
        let cloud = [CustomPrice {
            over_table: true,
            ..haiku
        }];
        let long = StepUsage::tokens(150_000, 2_000, 0);
        // $0.50 in and $2.50 out per million: 7.5 + 0.5 cents, not the base rates' 1.6.
        assert!(near(
            step_cost_cents_with(&cloud, "anthropic", "claude-haiku-5-5", long, now),
            8.0
        ));
        assert!(near(
            step_cost_cents_with(
                &cloud,
                "anthropic",
                "claude-haiku-5-5",
                StepUsage::tokens(100_000, 0, 0),
                now
            ),
            1.0
        ));
        // A call's worst case is reserved at the tier's rates.
        assert_eq!(
            highest_rates_with(&cloud, "anthropic", "claude-haiku-5-5", now),
            Some(Rates {
                input: 0.5,
                output: 2.5,
                cached_input: Some(0.05)
            })
        );
        // A cloud price without a tier keeps its own rates at any size.
        let flat = [CustomPrice {
            long_context: None,
            ..cloud[0].clone()
        }];
        assert!(near(
            step_cost_cents_with(&flat, "anthropic", "claude-haiku-5-5", long, now),
            1.6
        ));
    }

    #[test]
    fn rounds_to_hundredths_of_a_cent() {
        assert_eq!(
            Usage {
                input_tokens: 1,
                output_tokens: 1,
                cost_cents: Some(0.30000000000000004)
            }
            .rounded()
            .cost_cents,
            Some(0.3)
        );
        assert_eq!(
            Usage {
                input_tokens: 1,
                output_tokens: 1,
                cost_cents: None
            }
            .rounded()
            .cost_cents,
            None
        );
    }
}
