//! Model prices and what a run's model calls cost, in US dollars per million tokens, read from
//! each provider's own pricing page. A model that isn't here has no price, unless the workspace
//! set one (an OpenAI-compatible model: [`CustomPrice`], from the run's context): its runs report
//! `costCents` as null, and only their time budget applies. Never guess a price; leave the model
//! out instead. Keep the model lists in apps/api/src/model-providers/lib/model-catalog.ts and
//! apps/api/src/spend/lib/prices.ts in step with this file (a test there reads it).

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

// The counts, the rates and the arithmetic live in the shared crate (crates/otterflo-model-proxy),
// which Otterflo Cloud's model gateway prices with too; the table and the workspaces' own prices
// stay here.
pub use otterflo_model_proxy::pricing::{CACHE_WRITE_1H, CACHE_WRITE_5M, Rates, StepUsage};

pub struct ModelPrice {
    pub key: &'static str,
    pub rates: Rates,
    /// Higher rates for a call whose input is larger than the first number.
    pub long_context: Option<(u64, Rates)>,
    /// Price changes the source announces, by the day they start (YYYY-MM-DD, UTC).
    pub changes: &'static [(&'static str, Rates)],
    /// The model sees images (contracts/agent-runs.md, "Images in a run"). Keep
    /// `IMAGE_MODELS` in apps/api/src/model-providers/lib/model-catalog.ts in step.
    pub images: bool,
}

const fn rates(input: f64, output: f64, cached: f64) -> Rates {
    Rates {
        input,
        output,
        cached_input: Some(cached),
    }
}

/// By `<provider>/<model id>`. Each provider's source is above its models; every price was
/// checked on 2026-11-21.
pub const PRICES: &[ModelPrice] = &[
    // Anthropic: https://platform.claude.com/docs/en/about-claude/pricing
    ModelPrice {
        key: "anthropic/claude-opus-5-5",
        rates: rates(4.0, 20.0, 0.2),
        long_context: None,
        changes: &[],
        images: true,
    },
    ModelPrice {
        key: "anthropic/claude-sonnet-5-5",
        rates: rates(2.0, 10.0, 0.1),
        long_context: None,
        changes: &[],
        images: true,
    },
    ModelPrice {
        key: "anthropic/claude-haiku-5-5",
        rates: rates(0.1, 0.5, 0.01),
        long_context: Some((100_000, rates(0.5, 2.5, 0.05))),
        changes: &[],
        images: true,
    },
    ModelPrice {
        key: "anthropic/claude-fable-5-2",
        rates: rates(8.0, 40.0, 0.2),
        long_context: None,
        changes: &[],
        images: true,
    },
    // OpenAI, Standard tier: https://developers.openai.com/api/docs/pricing
    ModelPrice {
        key: "openai/gpt-6.2-sol",
        rates: rates(2.0, 10.0, 0.1),
        long_context: Some((272_000, rates(4.0, 15.0, 0.2))),
        changes: &[],
        images: true,
    },
    ModelPrice {
        key: "openai/gpt-6.2-astra",
        rates: rates(8.0, 40.0, 0.4),
        long_context: Some((272_000, rates(16.0, 60.0, 0.8))),
        changes: &[],
        images: true,
    },
    ModelPrice {
        key: "openai/gpt-6.1-sol",
        rates: rates(2.0, 10.0, 0.1),
        long_context: Some((272_000, rates(4.0, 15.0, 0.2))),
        changes: &[],
        images: true,
    },
    ModelPrice {
        key: "openai/gpt-6.1-terra",
        rates: rates(1.0, 5.0, 0.05),
        long_context: Some((272_000, rates(2.0, 7.5, 0.1))),
        changes: &[],
        images: true,
    },
    ModelPrice {
        key: "openai/gpt-6-luna",
        rates: rates(0.1, 0.5, 0.01),
        long_context: Some((272_000, rates(0.2, 0.75, 0.02))),
        changes: &[],
        images: true,
    },
    ModelPrice {
        key: "openai/gpt-6-sol",
        rates: rates(2.0, 10.0, 0.2),
        long_context: Some((272_000, rates(4.0, 15.0, 0.4))),
        changes: &[],
        images: true,
    },
    // Google Gemini API, paid tier: https://aistudio.google.com/docs/pricing
    ModelPrice {
        key: "google/gemini-4-hydrogen",
        rates: rates(1.5, 7.5, 0.075),
        long_context: None,
        changes: &[],
        images: true,
    },
    ModelPrice {
        key: "google/gemini-4-carbon",
        rates: rates(2.0, 10.0, 0.1),
        long_context: None,
        changes: &[("2026-12-01", rates(4.0, 20.0, 0.2))],
        images: true,
    },
    ModelPrice {
        key: "google/gemini-4-argon",
        rates: rates(2.0, 10.0, 0.1),
        long_context: None,
        changes: &[("2026-12-01", rates(4.0, 20.0, 0.2))],
        images: true,
    },
    ModelPrice {
        key: "google/gemini-3.8-flash",
        rates: rates(0.75, 3.75, 0.075),
        long_context: None,
        changes: &[("2027-01-01", rates(1.5, 7.5, 0.15))],
        images: true,
    },
    // Mistral: https://docs.mistral.ai/inference/pricing
    ModelPrice {
        key: "mistral/mistral-large-4",
        rates: rates(0.7, 2.1, 0.07),
        long_context: None,
        changes: &[],
        images: true,
    },
    ModelPrice {
        key: "mistral/mistral-small-2603",
        rates: rates(0.15, 0.6, 0.015),
        long_context: None,
        changes: &[],
        images: true,
    },
    // TypeSafe's Jev, Auto's decision model (contracts/model-routing.md, "Classifier"): input
    // tokens only, text and images alike; output is free. https://typesafe.ai/pricing and
    // OpenRouter's TypeSafe models, read 2026-12-10. It decides; it isn't a run's model, so
    // `images` stays false. `jev-latest` is always the newest.
    ModelPrice {
        key: "typesafe/jev-1.14",
        rates: rates(0.042, 0.0, 0.042),
        long_context: None,
        changes: &[],
        images: false,
    },
    ModelPrice {
        key: "typesafe/jev-1.13",
        rates: rates(0.042, 0.0, 0.042),
        long_context: None,
        changes: &[],
        images: false,
    },
    ModelPrice {
        key: "typesafe/jev-latest",
        rates: rates(0.042, 0.0, 0.042),
        long_context: None,
        changes: &[],
        images: false,
    },
];

/// A workspace's own price for a model the table doesn't have, in US dollars per million tokens
/// (contracts/spend.md, "Model prices"). It comes in the run's context as `model.prices`. For a
/// run on Otterflo Cloud's models they are the cloud's own prices, which win over the table
/// (`over_table`): the cloud is the provider such a run pays (contracts/cloud-services.md,
/// "Billing hooks").
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomPrice {
    pub model: String,
    pub input: f64,
    pub output: f64,
    #[serde(default)]
    pub cached_input: Option<f64>,
    /// Set by the runner, never sent: Otterflo Cloud's price, used before the table's.
    #[serde(skip)]
    pub over_table: bool,
}

impl CustomPrice {
    fn rates(&self) -> Option<Rates> {
        let fine = |value: f64| value.is_finite() && value >= 0.0;
        (fine(self.input) && fine(self.output) && self.cached_input.is_none_or(fine)).then_some(
            Rates {
                input: self.input,
                output: self.output,
                cached_input: self.cached_input,
            },
        )
    }
}

/// The rates for a call: the table's, else the workspace's own price for the model. The table
/// always wins, so a workspace can't price a model below what its provider charges. Otterflo
/// Cloud's prices (`over_table`) win over the table: a cloud run pays the cloud's rates.
pub fn rates_with(
    custom: &[CustomPrice],
    provider: &str,
    model: &str,
    input_tokens: u64,
    date: DateTime<Utc>,
) -> Option<Rates> {
    if let Some(rates) = custom
        .iter()
        .find(|price| price.over_table && price.model == model)
        .and_then(CustomPrice::rates)
    {
        return Some(rates);
    }
    rates_for(provider, model, input_tokens, date).or_else(|| {
        custom
            .iter()
            .find(|price| price.model == model)
            .and_then(CustomPrice::rates)
    })
}

/// The rates in force on `date` for a call with `input_tokens` of input. None: no price.
pub fn rates_for(
    provider: &str,
    model: &str,
    input_tokens: u64,
    date: DateTime<Utc>,
) -> Option<Rates> {
    let key = format!("{provider}/{model}");
    let price = PRICES.iter().find(|price| price.key == key)?;
    let day = date.format("%Y-%m-%d").to_string();
    let mut changes: Vec<&(&str, Rates)> = price
        .changes
        .iter()
        .filter(|(from, _)| *from <= day.as_str())
        .collect();
    changes.sort_by(|a, b| a.0.cmp(b.0));
    if let Some((_, rates)) = changes.last() {
        return Some(*rates);
    }
    // A long-context tier is only known for the base price.
    if let Some((over, rates)) = price.long_context
        && input_tokens > over
    {
        return Some(rates);
    }
    Some(price.rates)
}

/// Whether the model sees images: the table says, for the models it has (each provider's own
/// docs, read 2026-11-30: every model in it does). A run on its person's own plan (model id
/// `default`: Claude Code or Codex) uses Claude's or OpenAI's models, which all do. Any other
/// model, an OpenAI-compatible one included, doesn't.
pub fn sees_images(provider: &str, model: &str) -> bool {
    let key = format!("{provider}/{model}");
    PRICES
        .iter()
        .find(|price| price.key == key)
        .map(|price| price.images)
        .unwrap_or(model == "default" && matches!(provider, "anthropic" | "openai"))
}

pub fn has_price(provider: &str, model: &str) -> bool {
    has_price_with(&[], provider, model)
}

pub fn has_price_with(custom: &[CustomPrice], provider: &str, model: &str) -> bool {
    rates_with(custom, provider, model, 0, Utc::now()).is_some()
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
    let base = rates_with(custom, provider, model, 0, date)?;
    let long = rates_with(custom, provider, model, u64::MAX, date).unwrap_or(base);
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

/// What one web search on the provider's side costs, in US dollars, by provider. Anthropic:
/// $10 per 1,000 searches, from the same page, checked 2026-11-22. A provider that isn't here
/// has no price for its web search, so the proxy refuses it.
pub fn web_search_dollars(provider: &str) -> Option<f64> {
    (provider == "anthropic").then_some(0.01)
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

/// [`step_cost_cents`], with the workspace's own prices for models the table doesn't have.
pub fn step_cost_cents_with(
    custom: &[CustomPrice],
    provider: &str,
    model: &str,
    usage: StepUsage,
    date: DateTime<Utc>,
) -> Option<f64> {
    let rates = rates_with(custom, provider, model, usage.input_tokens, date)?;
    otterflo_model_proxy::pricing::cost_cents(rates, usage, web_search_dollars(provider))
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

/// [`add_step`], with the workspace's own prices for models the table doesn't have.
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

    #[test]
    fn says_which_models_see_images() {
        for price in PRICES {
            let (provider, model) = price.key.split_once('/').unwrap();
            // Auto's classifier decides; it is never a run's model.
            let classifier = provider == "typesafe";
            assert_eq!(sees_images(provider, model), !classifier, "{}", price.key);
        }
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
    fn prices_model_calls_with_long_context_tiers_and_changes() {
        let now = at("2026-11-22");
        let call = StepUsage::tokens;
        // claude-sonnet-5-5: $2 in, $10 out, $0.10 cached in, per million tokens.
        assert!(near(
            step_cost_cents(
                "anthropic",
                "claude-sonnet-5-5",
                call(1_000_000, 100_000, 0),
                now
            ),
            300.0
        ));
        assert!(near(
            step_cost_cents(
                "anthropic",
                "claude-sonnet-5-5",
                call(1_000_000, 0, 1_000_000),
                now
            ),
            10.0
        ));
        assert!(near(
            step_cost_cents("anthropic", "claude-haiku-5-5", call(200_000, 0, 0), now),
            10.0
        ));
        assert!(near(
            step_cost_cents("anthropic", "claude-haiku-5-5", call(50_000, 0, 0), now),
            0.5
        ));
        assert_eq!(
            rates_for(
                "google",
                "gemini-4-carbon",
                10,
                "2026-11-30T12:00:00Z".parse().unwrap()
            )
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
            step_cost_cents("openai-compatible", "llama3.3:70b", call(5, 5, 0), now),
            None
        );
        let total = add_step(
            Usage::ZERO,
            "anthropic",
            "claude-unknown",
            call(1, 1, 0),
            now,
        );
        assert_eq!(
            total,
            Usage {
                input_tokens: 1,
                output_tokens: 1,
                cost_cents: None
            }
        );
    }

    #[test]
    fn prices_cache_writes_and_web_searches() {
        let now = at("2026-11-22");
        // claude-sonnet-5-5: 1M tokens written for five minutes cost 1.25 times $2, for an hour twice.
        let writes = StepUsage {
            input_tokens: 1_000_000,
            cache_write_tokens: 1_000_000,
            ..Default::default()
        };
        assert!(near(
            step_cost_cents("anthropic", "claude-sonnet-5-5", writes, now),
            250.0
        ));
        let hour = StepUsage {
            cache_write_1h_tokens: 1_000_000,
            ..writes
        };
        assert!(near(
            step_cost_cents("anthropic", "claude-sonnet-5-5", hour, now),
            400.0
        ));
        // Ten searches at $10 per 1,000.
        let searches = StepUsage {
            web_searches: 10,
            ..Default::default()
        };
        assert!(near(
            step_cost_cents("anthropic", "claude-sonnet-5-5", searches, now),
            10.0
        ));
        assert_eq!(
            step_cost_cents("openai", "gpt-6.2-sol", searches, now),
            None
        );
    }

    #[test]
    fn knows_the_highest_rates_a_call_could_cost() {
        let now = at("2026-11-22");
        assert_eq!(
            highest_rates("anthropic", "claude-haiku-5-5", now),
            Some(rates(0.5, 2.5, 0.05))
        );
        assert_eq!(
            highest_rates("anthropic", "claude-sonnet-5-5", now),
            Some(rates(2.0, 10.0, 0.1))
        );
        assert_eq!(
            highest_rates("google", "gemini-4-carbon", at("2026-12-02")),
            Some(rates(4.0, 20.0, 0.2))
        );
        assert_eq!(highest_rates("openai-compatible", "llama", now), None);
    }

    #[test]
    fn prices_cache_reads_and_writes_at_their_own_rates() {
        let now = at("2026-11-22");
        // claude-opus-5-5: $4 in, $0.20 cached in. 1M read from the cache, 1M written for five
        // minutes, 1M for an hour, and 1M plain: 0.2 + 5 + 8 + 4 dollars.
        let usage = StepUsage {
            input_tokens: 4_000_000,
            cached_input_tokens: 1_000_000,
            cache_write_tokens: 2_000_000,
            cache_write_1h_tokens: 1_000_000,
            ..Default::default()
        };
        assert!(near(
            step_cost_cents("anthropic", "claude-opus-5-5", usage, now),
            1_720.0
        ));
    }

    #[test]
    fn prices_a_model_the_table_lacks_with_the_workspace_price() {
        let now = at("2026-11-22");
        let custom = [CustomPrice {
            model: "llama3.3:70b".into(),
            input: 0.6,
            output: 2.4,
            cached_input: None,
            over_table: false,
        }];
        let call = StepUsage::tokens(1_000_000, 100_000, 500_000);
        assert_eq!(
            step_cost_cents("openai-compatible", "llama3.3:70b", call, now),
            None
        );
        // Cached input costs the input price when the workspace gave it none.
        assert!(near(
            step_cost_cents_with(&custom, "openai-compatible", "llama3.3:70b", call, now),
            84.0
        ));
        assert!(has_price_with(&custom, "openai-compatible", "llama3.3:70b"));
        assert!(!has_price_with(&custom, "openai-compatible", "qwen3:32b"));
        assert_eq!(
            highest_rates_with(&custom, "openai-compatible", "llama3.3:70b", now),
            Some(Rates {
                input: 0.6,
                output: 2.4,
                cached_input: None
            })
        );
        // The table wins over a workspace's price, and a broken price is no price.
        let cheap = [CustomPrice {
            model: "claude-opus-5-5".into(),
            input: 0.0,
            output: 0.0,
            cached_input: None,
            over_table: false,
        }];
        assert!(near(
            step_cost_cents_with(
                &cheap,
                "anthropic",
                "claude-opus-5-5",
                StepUsage::tokens(1_000_000, 0, 0),
                now
            ),
            400.0
        ));
        let broken = [CustomPrice {
            model: "m".into(),
            input: f64::NAN,
            output: 1.0,
            cached_input: None,
            over_table: false,
        }];
        assert!(!has_price_with(&broken, "openai-compatible", "m"));
        let total = add_step_with(
            &custom,
            Usage::ZERO,
            "openai-compatible",
            "llama3.3:70b",
            StepUsage::tokens(1_000_000, 0, 0),
            now,
        );
        assert!(near(total.cost_cents, 60.0));
    }

    #[test]
    fn prices_a_cloud_run_at_otterflo_clouds_rates_over_the_table() {
        let now = at("2026-11-22");
        // The cloud charges more than the table's list price: its rates count.
        let cloud = [CustomPrice {
            model: "claude-sonnet-5-5".into(),
            input: 3.0,
            output: 15.0,
            cached_input: Some(0.3),
            over_table: true,
        }];
        let call = StepUsage::tokens(1_000_000, 100_000, 0);
        assert!(near(
            step_cost_cents_with(&cloud, "anthropic", "claude-sonnet-5-5", call, now),
            450.0
        ));
        assert!(near(
            step_cost_cents("anthropic", "claude-sonnet-5-5", call, now),
            300.0
        ));
        assert_eq!(
            highest_rates_with(&cloud, "anthropic", "claude-sonnet-5-5", now),
            Some(Rates {
                input: 3.0,
                output: 15.0,
                cached_input: Some(0.3)
            })
        );
        // Other models keep the table's.
        assert!(near(
            step_cost_cents_with(
                &cloud,
                "anthropic",
                "claude-opus-5-5",
                StepUsage::tokens(1_000_000, 0, 0),
                now
            ),
            400.0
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
