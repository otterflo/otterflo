//! Model prices and what a run's model calls cost: the same table as the worker's
//! `apps/agents/src/models/prices.ts`, in US dollars per million tokens. A model that isn't
//! here has no price: its runs report `costCents` as null, and only their time budget applies.
//! Keep this file in step with prices.ts; the test `matches_the_worker_table` reads it.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rates {
    pub input: f64,
    pub output: f64,
    /// Input tokens read from the provider's prompt cache.
    pub cached_input: Option<f64>,
}

pub struct ModelPrice {
    pub key: &'static str,
    pub rates: Rates,
    /// Higher rates for a call whose input is larger than the first number.
    pub long_context: Option<(u64, Rates)>,
    /// Price changes the source announces, by the day they start (YYYY-MM-DD, UTC).
    pub changes: &'static [(&'static str, Rates)],
}

const fn rates(input: f64, output: f64, cached: f64) -> Rates {
    Rates {
        input,
        output,
        cached_input: Some(cached),
    }
}

/// By `<provider>/<model id>`. Sources and the day each price was checked are in prices.ts.
pub const PRICES: &[ModelPrice] = &[
    // Anthropic.
    ModelPrice {
        key: "anthropic/claude-opus-5-5",
        rates: rates(4.0, 20.0, 0.2),
        long_context: None,
        changes: &[],
    },
    ModelPrice {
        key: "anthropic/claude-sonnet-5-5",
        rates: rates(2.0, 10.0, 0.1),
        long_context: None,
        changes: &[],
    },
    ModelPrice {
        key: "anthropic/claude-haiku-5-5",
        rates: rates(0.1, 0.5, 0.01),
        long_context: Some((100_000, rates(0.5, 2.5, 0.05))),
        changes: &[],
    },
    ModelPrice {
        key: "anthropic/claude-fable-5-2",
        rates: rates(8.0, 40.0, 0.2),
        long_context: None,
        changes: &[],
    },
    // OpenAI, Standard tier.
    ModelPrice {
        key: "openai/gpt-6.2-sol",
        rates: rates(2.0, 10.0, 0.1),
        long_context: Some((272_000, rates(4.0, 15.0, 0.2))),
        changes: &[],
    },
    ModelPrice {
        key: "openai/gpt-6.2-astra",
        rates: rates(8.0, 40.0, 0.4),
        long_context: Some((272_000, rates(16.0, 60.0, 0.8))),
        changes: &[],
    },
    ModelPrice {
        key: "openai/gpt-6.1-sol",
        rates: rates(2.0, 10.0, 0.1),
        long_context: Some((272_000, rates(4.0, 15.0, 0.2))),
        changes: &[],
    },
    ModelPrice {
        key: "openai/gpt-6.1-terra",
        rates: rates(1.0, 5.0, 0.05),
        long_context: Some((272_000, rates(2.0, 7.5, 0.1))),
        changes: &[],
    },
    ModelPrice {
        key: "openai/gpt-6-luna",
        rates: rates(0.1, 0.5, 0.01),
        long_context: Some((272_000, rates(0.2, 0.75, 0.02))),
        changes: &[],
    },
    ModelPrice {
        key: "openai/gpt-6-sol",
        rates: rates(2.0, 10.0, 0.2),
        long_context: Some((272_000, rates(4.0, 15.0, 0.4))),
        changes: &[],
    },
    // Google Gemini API, paid tier.
    ModelPrice {
        key: "google/gemini-4-hydrogen",
        rates: rates(1.5, 7.5, 0.075),
        long_context: None,
        changes: &[],
    },
    ModelPrice {
        key: "google/gemini-4-carbon",
        rates: rates(2.0, 10.0, 0.1),
        long_context: None,
        changes: &[("2026-12-01", rates(4.0, 20.0, 0.2))],
    },
    ModelPrice {
        key: "google/gemini-4-argon",
        rates: rates(2.0, 10.0, 0.1),
        long_context: None,
        changes: &[("2026-12-01", rates(4.0, 20.0, 0.2))],
    },
    ModelPrice {
        key: "google/gemini-3.8-flash",
        rates: rates(0.75, 3.75, 0.075),
        long_context: None,
        changes: &[("2027-01-01", rates(1.5, 7.5, 0.15))],
    },
    // Mistral.
    ModelPrice {
        key: "mistral/mistral-large-4",
        rates: rates(0.7, 2.1, 0.07),
        long_context: None,
        changes: &[],
    },
    ModelPrice {
        key: "mistral/mistral-small-2603",
        rates: rates(0.15, 0.6, 0.015),
        long_context: None,
        changes: &[],
    },
];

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

pub fn has_price(provider: &str, model: &str) -> bool {
    rates_for(provider, model, 0, Utc::now()).is_some()
}

/// The highest rates a call to the model could be billed at on `date`, whatever its size: the
/// long-context tier where there is one. For reserving a call's worst case before it runs.
pub fn highest_rates(provider: &str, model: &str, date: DateTime<Utc>) -> Option<Rates> {
    let base = rates_for(provider, model, 0, date)?;
    let long = rates_for(provider, model, u64::MAX, date).unwrap_or(base);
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

/// Cache writes cost more than plain input (Anthropic): 1.25 times the input price for five
/// minutes, twice for an hour. From https://platform.claude.com/docs/en/about-claude/pricing,
/// checked 2026-11-22. The worker prices them as plain input.
pub const CACHE_WRITE_5M: f64 = 1.25;
pub const CACHE_WRITE_1H: f64 = 2.0;

/// What one web search on the provider's side costs, in US dollars, by provider. Anthropic:
/// $10 per 1,000 searches, from the same page, checked 2026-11-22. A provider that isn't here
/// has no price for its web search, so the proxy refuses it.
pub fn web_search_dollars(provider: &str) -> Option<f64> {
    (provider == "anthropic").then_some(0.01)
}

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
    let input = usage.input_tokens;
    let rates = rates_for(provider, model, input, date)?;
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
        n => n as f64 * web_search_dollars(provider)?,
    };
    Some((tokens / 1_000_000.0 + searches) * 100.0)
}

/// Usage plus one call. Once any call has no price, the run's cost is unknown.
pub fn add_step(
    total: Usage,
    provider: &str,
    model: &str,
    step: StepUsage,
    date: DateTime<Utc>,
) -> Usage {
    let cost = step_cost_cents(provider, model, step, date);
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

    /// Every model and its base input and output prices are the same as in the worker's table.
    #[test]
    fn matches_the_worker_table() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../agents/src/models/prices.ts"
        );
        let Ok(source) = std::fs::read_to_string(path) else {
            return;
        };
        let mut seen = Vec::new();
        for line in source.lines() {
            let line = line.trim();
            let Some(rest) = line.strip_prefix('\'') else {
                continue;
            };
            let Some(end) = rest.find("':") else { continue };
            let key = &rest[..end];
            if !key.contains('/') {
                continue;
            }
            seen.push(key.to_string());
            let price = PRICES
                .iter()
                .find(|price| price.key == key)
                .unwrap_or_else(|| panic!("{key} is missing here"));
            let value = |name: &str| -> Option<f64> {
                let start = line.find(&format!("{name}: "))? + name.len() + 2;
                line[start..].split([',', ' ', '}']).next()?.parse().ok()
            };
            if let (Some(input), Some(output)) = (value("input"), value("output")) {
                assert_eq!(
                    (price.rates.input, price.rates.output),
                    (input, output),
                    "{key}"
                );
            }
        }
        assert_eq!(seen.len(), PRICES.len(), "prices.ts has {seen:?}");
    }
}
