//! The person's Claude plan limits on a run on this Mac (contracts/desktop.md, "Plan limits"), as
//! Claude Code's ACP adapter passes them on, and nothing else: Otterflo never asks Anthropic for
//! usage, and never with the person's login.
//!
//! What `claude-agent-acp` passes through (read in 0.109.1, the pinned version, and 0.113.0) from
//! the Agent SDK's `rate_limit_event` (`SDKRateLimitInfo`: "rate limit information for claude.ai
//! subscription users"):
//!
//! - **While Claude Code works:** a `session/update` of kind `usage_update`, its
//!   `_meta["_claude/rateLimit"]` the info: `{ status, resetsAt, rateLimitType, utilization, … }`.
//!   It comes each time the info changes, with the next usage the adapter reports.
//! - **When a prompt fails at the limit:** the prompt's JSON-RPC error, code `-32603`, message
//!   `Internal error: <Claude Code's words>` ("You've hit your limit · resets 3:40pm …"), and `data`
//!   `{ errorKind: "rate_limit", rateLimit: <the turn's latest info> }`. Without the info (none came
//!   in the turn) `data` is `{ errorKind: "rate_limit" }`; without an error kind, only the words.
//!
//! The info's fields: `status` (`allowed`, `allowed_warning`, `rejected`), `resetsAt` (Unix
//! seconds), `rateLimitType` (`five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet`,
//! `seven_day_overage_included`, `overage`) and `utilization` (0 to 1). One window at a time: the
//! one that applies now.
//!
//! **Codex** (contracts/desktop.md, "Codex's limits"): `codex-acp` passes a limit on only as the
//! prompt's error, `data: { message, codexErrorInfo: "usageLimitExceeded", … }`. The windows come
//! from Codex's own `account/rateLimits/read`, which the account probe asks (src/codex/account.rs):
//! `primary` and `secondary`, each `{ usedPercent, windowDurationMins, resetsAt }`, and
//! `rateLimitReachedType`. Their window ids here are by length: `five_hour` (300 minutes),
//! `<n>_hour` (another of a day or less), `seven_day` (more than a day) and `monthly` (28 days or more).

use std::collections::BTreeMap;

use chrono::{DateTime, Datelike, TimeZone};
use serde::Serialize;
use serde_json::Value;

use super::acp::AcpError;

/// The `_meta` key the adapter puts the info under.
pub const META_KEY: &str = "_claude/rateLimit";

/// The windows D19's card shows, in its order (and any `<n>_hour` of Codex's after them).
/// `quota` is Antigravity's: its quota ran out in a run here, until it resets.
pub const SHOWN: [&str; 6] = ["five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet", "monthly", "quota"];

/// `codexErrorInfo` of a turn that ended at one of the ChatGPT plan's limits.
pub const CODEX_USAGE_LIMIT: &str = "usageLimitExceeded";

/// How Claude Code words a limit it reached (the Agent SDK's `USAGE_LIMIT_ERROR_PREFIXES`), for a
/// failure that came without an error kind.
const USAGE_LIMIT_WORDS: [&str; 9] = [
    "You've hit your",
    "You've reached your",
    "You're out of usage credits",
    "Your org is out of usage",
    "Your seat type doesn't include usage",
    "Your usage allocation has been disabled by your admin",
    "Your group's usage limit is set to $0",
    "You're out of extra usage",
    "Your seat type doesn't include extra usage",
];

/// The most of Claude Code's own words a failure keeps.
const SAID_CHARS: usize = 300;

/// One window of the plan, as the adapter reported it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlanLimit {
    /// `five_hour`, `seven_day`… (`rateLimitType`).
    pub window: Option<String>,
    /// `allowed`, `allowed_warning` or `rejected`.
    pub status: Option<String>,
    /// When the window resets, in Unix seconds.
    pub resets_at: Option<i64>,
    /// How much of the window is used, 0 to 100, from `utilization` (0 to 1).
    pub percent: Option<u8>,
}

impl PlanLimit {
    /// `SDKRateLimitInfo`, or None when it has nothing this app reads.
    pub fn parse(info: &Value) -> Option<Self> {
        let info = info.as_object()?;
        let window = info
            .get("rateLimitType")
            .and_then(Value::as_str)
            .filter(|name| (1..=40).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_'))
            .map(str::to_string);
        let status =
            info.get("status").and_then(Value::as_str).filter(|s| matches!(*s, "allowed" | "allowed_warning" | "rejected")).map(str::to_string);
        let seconds = |key: &str| {
            let value = info.get(key).and_then(Value::as_f64).filter(|v| v.is_finite() && *v > 0.0)?;
            // Seconds, as the SDK sends them; a value in milliseconds is read as such.
            Some(if value > 100_000_000_000.0 { (value / 1000.0) as i64 } else { value as i64 })
        };
        let resets_at =
            if window.as_deref() == Some("overage") { seconds("overageResetsAt").or_else(|| seconds("resetsAt")) } else { seconds("resetsAt") };
        // 0 to 1, as the SDK sends it; anything else isn't read.
        let percent = info.get("utilization").and_then(Value::as_f64).filter(|v| (0.0..=1.0).contains(v)).map(|v| (v * 100.0).round() as u8);
        let limit = Self { window, status, resets_at, percent };
        (limit != Self::empty()).then_some(limit)
    }

    fn empty() -> Self {
        Self { window: None, status: None, resets_at: None, percent: None }
    }

    /// The limit a `usage_update` carries, if any.
    pub fn from_update(update: &Value) -> Option<Self> {
        update.get("_meta").and_then(|meta| meta.get(META_KEY)).and_then(Self::parse)
    }

    /// "5-hour limit", for the failure's sentence.
    fn sentence_name(&self) -> String {
        match self.window.as_deref() {
            Some("five_hour") => "5-hour limit".into(),
            Some("seven_day" | "seven_day_overage_included") => "weekly limit".into(),
            Some("seven_day_opus") => "weekly Opus limit".into(),
            Some("seven_day_sonnet") => "weekly Sonnet limit".into(),
            Some("monthly") => "monthly limit".into(),
            Some("overage") => "extra usage".into(),
            Some(other) => match other.strip_suffix("_hour").and_then(|hours| hours.parse::<u32>().ok()) {
                Some(hours) => format!("{hours}-hour limit"),
                None => "usage limit".into(),
            },
            None => "usage limit".into(),
        }
    }

    /// One of Codex's windows (`{ usedPercent, windowDurationMins, resetsAt }`), or None when it
    /// has nothing this app reads. At 100% it is `rejected`.
    pub fn from_codex_window(window: &Value) -> Option<Self> {
        let window = window.as_object()?;
        let percent = window.get("usedPercent").and_then(Value::as_f64).filter(|v| v.is_finite()).map(|v| v.clamp(0.0, 100.0).round() as u8);
        let minutes = window.get("windowDurationMins").and_then(Value::as_i64).filter(|m| *m > 0);
        let resets_at = window.get("resetsAt").and_then(Value::as_f64).filter(|v| v.is_finite() && *v > 0.0).map(|v| v as i64);
        let id = minutes.map(|minutes| match minutes {
            300 => "five_hour".to_string(),
            m if m <= 24 * 60 => format!("{}_hour", (m as f64 / 60.0).round().max(1.0) as i64),
            m if m >= 28 * 24 * 60 => "monthly".to_string(),
            _ => "seven_day".to_string(),
        });
        let status = percent.map(|percent| if percent >= 100 { "rejected" } else { "allowed" }.to_string());
        let limit = Self { window: id, status, resets_at, percent };
        (limit != Self::empty()).then_some(limit)
    }
}

/// What Codex's `account/rateLimits/read` says: the `codex` limit's windows (or the single
/// snapshot's), and `rateLimitReachedType`. Nothing else is read.
pub fn codex_usage(answer: &Value) -> Usage {
    let snapshot = answer
        .get("rateLimitsByLimitId")
        .and_then(|by_id| by_id.get("codex"))
        .filter(|snapshot| snapshot.is_object())
        .or_else(|| answer.get("rateLimits"))
        .unwrap_or(&Value::Null);
    let windows = ["primary", "secondary"].iter().filter_map(|key| snapshot.get(*key)).filter_map(PlanLimit::from_codex_window).collect();
    let reached = snapshot
        .get("rateLimitReachedType")
        .and_then(Value::as_str)
        .filter(|kind| (1..=60).contains(&kind.len()) && kind.bytes().all(|b| b.is_ascii_lowercase() || b == b'_'))
        .map(str::to_string);
    Usage { windows, reached }
}

/// A Codex prompt that failed at one of the plan's limits: Codex's own words, when it said some.
pub fn codex_hit(error: &AcpError) -> Option<Option<String>> {
    let data = error.data.as_ref()?;
    if data.get("codexErrorInfo").and_then(Value::as_str) != Some(CODEX_USAGE_LIMIT) {
        return None;
    }
    let said = data.get("message").and_then(Value::as_str).map(str::trim).filter(|said| !said.is_empty()).unwrap_or(error.message.trim());
    Some((!said.is_empty()).then(|| clip(said, SAID_CHARS)))
}

/// A Codex run's `run.failed` reason at a limit: "Your ChatGPT plan's 5-hour limit ran out on
/// Alex's MacBook Pro. It resets at 3:40 PM." The window is the one at 100% (else the fuller one)
/// of what Codex reported just after; a workspace out of credits, or at its usage limit, says so.
pub fn codex_ran_out_message<Tz: TimeZone>(usage: Option<&Usage>, said: Option<&str>, device: &str, now: &DateTime<Tz>) -> String
where
    Tz::Offset: std::fmt::Display,
{
    let quoted = || said.map(|said| format!(" Codex said: {said}")).unwrap_or_default();
    match usage.and_then(|usage| usage.reached.as_deref()) {
        Some(kind) if kind.starts_with("workspace_") && kind.ends_with("_credits_depleted") => {
            return format!("Your ChatGPT workspace is out of credits on {device}. Ask its owner to add credits, then start the run again.");
        }
        Some(kind) if kind.starts_with("workspace_") => {
            return format!("Your ChatGPT workspace reached its usage limit on {device}. Ask its owner to raise it, then start the run again.");
        }
        _ => {}
    }
    let window = usage.and_then(|usage| {
        usage.windows.iter().find(|window| window.percent == Some(100)).or_else(|| usage.windows.iter().max_by_key(|window| window.percent.unwrap_or(0)))
    });
    let Some(window) = window else {
        return format!("Your ChatGPT plan's usage limit ran out on {device}.{}", if said.is_some() { quoted() } else { " Start the run again once it resets.".into() });
    };
    let first = format!("Your ChatGPT plan's {} ran out on {device}.", window.sentence_name());
    match window.resets_at {
        Some(at) => format!("{first} {}", resets_sentence(at, now)),
        None if said.is_some() => format!("{first}{}", quoted()),
        None => format!("{first} Start the run again once it resets."),
    }
}

/// The plan's windows an agent's CLI reported when asked (Codex's account probe).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Usage {
    pub windows: Vec<PlanLimit>,
    /// Codex's `rateLimitReachedType`, when a limit was reached.
    pub reached: Option<String>,
}

/// A prompt that failed at one of the plan's limits.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LimitHit {
    /// The turn's latest info, when the error carried it.
    pub limit: Option<PlanLimit>,
    /// Claude Code's own words, when they say a usage limit was reached.
    pub said: Option<String>,
    /// The plan's limit (info, or Claude Code's words), not an API rate limit.
    pub plan: bool,
}

/// Whether a prompt's error is a limit, and what it says about it.
pub fn hit(error: &AcpError) -> Option<LimitHit> {
    let data = error.data.as_ref();
    let kind = data.and_then(|data| data.get("errorKind")).and_then(Value::as_str);
    let limit = data.and_then(|data| data.get("rateLimit")).and_then(PlanLimit::parse);
    let words = error.message.trim().strip_prefix("Internal error").map(|rest| rest.trim_start_matches(':').trim()).unwrap_or(error.message.trim());
    let plain = words.replace('\u{2019}', "'");
    let said = USAGE_LIMIT_WORDS.iter().any(|start| plain.starts_with(start)).then(|| clip(words, SAID_CHARS));
    if kind != Some("rate_limit") && said.is_none() {
        return None;
    }
    let plan = limit.is_some() || said.is_some();
    let said = said.or_else(|| (!words.is_empty()).then(|| clip(words, SAID_CHARS)));
    Some(LimitHit { limit, said, plan })
}

/// The run's `run.failed` reason: "Your Claude plan's 5-hour limit ran out on Alex's MacBook Pro.
/// It resets at 3:40 PM." `last` is the latest info the session reported, for an error without
/// its own. Times are the Mac's own, in `now`'s zone.
pub fn ran_out_message<Tz: TimeZone>(hit: &LimitHit, last: Option<&PlanLimit>, device: &str, now: &DateTime<Tz>) -> String
where
    Tz::Offset: std::fmt::Display,
{
    if !hit.plan && last.is_none() {
        let said = hit.said.as_deref().map(|said| format!(" ({said})")).unwrap_or_default();
        return format!("Claude Code on {device} was rate limited{said}. Wait a few minutes, then start the run again.");
    }
    let limit = hit.limit.as_ref().or(last);
    let name = limit.map(PlanLimit::sentence_name).unwrap_or_else(|| "usage limit".into());
    let first = format!("Your Claude plan's {name} ran out on {device}.");
    match limit.and_then(|limit| limit.resets_at) {
        Some(at) => format!("{first} {}", resets_sentence(at, now)),
        None => match &hit.said {
            Some(said) => format!("{first} Claude Code said: {said}"),
            None => format!("{first} Start the run again once it resets."),
        },
    }
}

/// "It resets at 3:40 PM.", "It resets tomorrow at 9:00 AM.", "It resets on Tuesday at 9:00 AM."
/// or "It resets on December 2 at 9:00 AM.", in `now`'s zone.
pub fn resets_sentence<Tz: TimeZone>(at: i64, now: &DateTime<Tz>) -> String
where
    Tz::Offset: std::fmt::Display,
{
    let Some(when) = now.timezone().timestamp_opt(at, 0).single() else { return "Start the run again once it resets.".into() };
    if when <= *now {
        return "It has reset since, so you can start the run again.".into();
    }
    let time = when.format("%-I:%M %p");
    let days = (when.date_naive() - now.date_naive()).num_days();
    match days {
        0 => format!("It resets at {time}."),
        1 => format!("It resets tomorrow at {time}."),
        2..=6 => format!("It resets on {} at {time}.", when.format("%A")),
        _ if when.year() == now.year() => format!("It resets on {} at {time}.", when.format("%B %-d")),
        _ => format!("It resets on {} at {time}.", when.format("%B %-d, %Y")),
    }
}

/// One window on D19's card (`claudeCode.limits`).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WindowView {
    /// `five_hour`, `seven_day`, `seven_day_opus` or `seven_day_sonnet`.
    pub window: String,
    /// 0 to 100, when the adapter said.
    pub percent: Option<u8>,
    /// `allowed`, `allowed_warning` or `rejected`, when the adapter said.
    pub status: Option<String>,
    /// RFC 3339.
    pub resets_at: String,
}

/// The windows the adapter reported in this app's runs, the latest of each, for the Claude Code
/// account that ran them. Only in memory: after a restart the card shows none until a run reports
/// them again.
#[derive(Debug, Default)]
pub struct Seen {
    windows: BTreeMap<String, PlanLimit>,
    /// The Claude Code account they are for (`claude auth status`'s email).
    email: Option<String>,
}

impl Seen {
    /// A window the adapter reported. True when the card changes.
    pub fn note(&mut self, limit: &PlanLimit) -> bool {
        let Some(window) = limit.window.clone() else { return false };
        if self.windows.get(&window) == Some(limit) {
            return false;
        }
        self.windows.insert(window, limit.clone());
        true
    }

    /// What the agent's CLI reported when asked (Codex's probe): its windows replace the ones
    /// known. True when the card changes.
    pub fn replace(&mut self, windows: &[PlanLimit]) -> bool {
        let next: BTreeMap<String, PlanLimit> = windows.iter().filter_map(|w| w.window.clone().map(|id| (id, w.clone()))).collect();
        if next == self.windows {
            return false;
        }
        self.windows = next;
        true
    }

    /// The agent's account as last found: another one forgets what the last one reported.
    pub fn account(&mut self, email: Option<&str>) -> bool {
        if self.email.as_deref() == email {
            return false;
        }
        self.email = email.map(str::to_string);
        let had = !self.windows.is_empty();
        self.windows.clear();
        had
    }

    /// The card's windows: the shown ones, each until it resets (after that the adapter hasn't
    /// said how much of the new window is used).
    pub fn views(&self, now: i64) -> Vec<WindowView> {
        let hours = self.windows.keys().filter(|id| id.strip_suffix("_hour").is_some_and(|n| n.parse::<u32>().is_ok()) && id.as_str() != "five_hour");
        SHOWN
            .iter()
            .map(|window| window.to_string())
            .chain(hours.cloned())
            .filter_map(|window| {
                let limit = self.windows.get(&window)?;
                let at = limit.resets_at.filter(|at| *at > now)?;
                Some(WindowView {
                    window: window.to_string(),
                    percent: limit.percent,
                    status: limit.status.clone(),
                    resets_at: crate::claude_code::rfc3339(at as u64),
                })
            })
            .collect()
    }
}

fn clip(text: &str, max: usize) -> String {
    let text = text.trim();
    if text.chars().count() <= max {
        return text.to_string();
    }
    let cut: String = text.chars().take(max - 1).collect();
    format!("{}…", cut.trim_end())
}

#[cfg(test)]
mod tests {
    use chrono::FixedOffset;
    use serde_json::json;

    use super::*;

    /// 2026-11-28 10:00 in UTC-8.
    fn now() -> DateTime<FixedOffset> {
        FixedOffset::west_opt(8 * 3600).unwrap().with_ymd_and_hms(2026, 11, 28, 10, 0, 0).unwrap()
    }

    fn at(day: u32, hour: u32, minute: u32) -> i64 {
        FixedOffset::west_opt(8 * 3600).unwrap().with_ymd_and_hms(2026, 11, day, hour, minute, 0).unwrap().timestamp()
    }

    fn rate_limited(message: &str, data: Option<Value>) -> AcpError {
        AcpError { code: -32603, message: message.into(), data }
    }

    #[test]
    fn reads_the_adapters_rate_limit_info() {
        let info = json!({ "status": "allowed_warning", "resetsAt": 1_795_000_000, "rateLimitType": "five_hour", "utilization": 0.62, "isUsingOverage": false });
        assert_eq!(
            PlanLimit::parse(&info),
            Some(PlanLimit {
                window: Some("five_hour".into()),
                status: Some("allowed_warning".into()),
                resets_at: Some(1_795_000_000),
                percent: Some(62)
            })
        );
        // From a usage_update's _meta, milliseconds read as such, odd values left out.
        let update = json!({ "sessionUpdate": "usage_update", "used": 10, "_meta": { "_claude/rateLimit": { "status": "nope", "resetsAt": 1_795_000_000_000u64, "rateLimitType": "Five Hour!", "utilization": 7.5 } } });
        assert_eq!(PlanLimit::from_update(&update), Some(PlanLimit { window: None, status: None, resets_at: Some(1_795_000_000), percent: None }));
        assert_eq!(PlanLimit::from_update(&json!({ "sessionUpdate": "usage_update", "used": 10 })), None);
        assert_eq!(PlanLimit::parse(&json!({ "isUsingOverage": true })), None);
        // Extra usage resets when its own window does.
        let overage =
            PlanLimit::parse(&json!({ "status": "rejected", "rateLimitType": "overage", "resetsAt": 5, "overageResetsAt": 1_795_000_000 })).unwrap();
        assert_eq!(overage.resets_at, Some(1_795_000_000));
    }

    #[test]
    fn knows_a_limit_from_the_error_kind_or_claude_codes_words() {
        let info = json!({ "status": "rejected", "resetsAt": at(28, 15, 40), "rateLimitType": "five_hour", "utilization": 1 });
        let typed = hit(&rate_limited(
            "Internal error: You've hit your limit · resets 3:40pm (America/Los_Angeles)",
            Some(json!({ "errorKind": "rate_limit", "rateLimit": info })),
        ))
        .unwrap();
        assert!(typed.plan);
        assert_eq!(typed.limit.as_ref().unwrap().window.as_deref(), Some("five_hour"));
        assert_eq!(typed.said.as_deref(), Some("You've hit your limit · resets 3:40pm (America/Los_Angeles)"));
        // Words alone (no error kind), with a curly apostrophe.
        let words = hit(&rate_limited("Internal error: You’ve reached your weekly limit", None)).unwrap();
        assert_eq!((words.plan, words.limit.is_none()), (true, true));
        // An API rate limit without plan info.
        let api = hit(&rate_limited("Internal error: Too many requests", Some(json!({ "errorKind": "rate_limit" })))).unwrap();
        assert!(!api.plan);
        // Anything else is no limit.
        assert_eq!(hit(&rate_limited("Internal error", Some(json!({ "errorKind": "overloaded" })))), None);
        assert_eq!(hit(&AcpError::internal("its ACP adapter started no session.")), None);
    }

    #[test]
    fn says_which_window_ran_out_and_when_it_resets() {
        let device = "Alex’s MacBook Pro";
        let limit = |window: &str, resets: Option<i64>| PlanLimit {
            window: Some(window.into()),
            status: Some("rejected".into()),
            resets_at: resets,
            percent: Some(100),
        };
        let with = |limit: PlanLimit| LimitHit { limit: Some(limit), said: None, plan: true };
        assert_eq!(
            ran_out_message(&with(limit("five_hour", Some(at(28, 15, 40)))), None, device, &now()),
            "Your Claude plan's 5-hour limit ran out on Alex’s MacBook Pro. It resets at 3:40 PM."
        );
        assert_eq!(
            ran_out_message(&with(limit("seven_day", Some(at(29, 9, 0)))), None, device, &now()),
            "Your Claude plan's weekly limit ran out on Alex’s MacBook Pro. It resets tomorrow at 9:00 AM."
        );
        assert_eq!(
            ran_out_message(&with(limit("seven_day_opus", Some(at(30, 9, 5)))), None, device, &now()),
            "Your Claude plan's weekly Opus limit ran out on Alex’s MacBook Pro. It resets on Monday at 9:05 AM."
        );
        let later = FixedOffset::west_opt(8 * 3600).unwrap().with_ymd_and_hms(2026, 12, 12, 18, 30, 0).unwrap().timestamp();
        assert_eq!(
            ran_out_message(&with(limit("overage", Some(later))), None, device, &now()),
            "Your Claude plan's extra usage ran out on Alex’s MacBook Pro. It resets on December 12 at 6:30 PM."
        );
        // No info in the error: the session's latest; nothing at all: Claude Code's own words.
        let words = LimitHit { limit: None, said: Some("You've hit your limit · resets 3:40pm".into()), plan: true };
        assert_eq!(
            ran_out_message(&words, Some(&limit("five_hour", Some(at(28, 15, 40)))), device, &now()),
            "Your Claude plan's 5-hour limit ran out on Alex’s MacBook Pro. It resets at 3:40 PM."
        );
        assert_eq!(
            ran_out_message(&words, None, device, &now()),
            "Your Claude plan's usage limit ran out on Alex’s MacBook Pro. Claude Code said: You've hit your limit · resets 3:40pm"
        );
        assert_eq!(
            ran_out_message(&LimitHit { limit: None, said: None, plan: true }, None, device, &now()),
            "Your Claude plan's usage limit ran out on Alex’s MacBook Pro. Start the run again once it resets."
        );
        assert_eq!(
            ran_out_message(&LimitHit { limit: None, said: Some("Too many requests".into()), plan: false }, None, device, &now()),
            "Claude Code on Alex’s MacBook Pro was rate limited (Too many requests). Wait a few minutes, then start the run again."
        );
        assert_eq!(resets_sentence(at(28, 9, 0), &now()), "It has reset since, so you can start the run again.");
    }

    #[test]
    fn keeps_the_latest_of_each_window_until_it_resets_for_one_account() {
        let mut seen = Seen::default();
        assert!(!seen.account(None));
        let five = PlanLimit { window: Some("five_hour".into()), status: Some("allowed".into()), resets_at: Some(2_000), percent: Some(62) };
        assert!(seen.note(&five));
        assert!(!seen.note(&five));
        assert!(seen.note(&PlanLimit { percent: Some(64), ..five.clone() }));
        assert!(!seen.note(&PlanLimit { window: None, ..five.clone() }));
        seen.note(&PlanLimit { window: Some("seven_day".into()), status: None, resets_at: Some(9_000), percent: None });
        seen.note(&PlanLimit { window: Some("seven_day_overage_included".into()), status: None, resets_at: Some(9_000), percent: Some(3) });
        let views = seen.views(1_000);
        assert_eq!(views.iter().map(|v| v.window.as_str()).collect::<Vec<_>>(), ["five_hour", "seven_day"]);
        assert_eq!((views[0].percent, views[0].resets_at.as_str()), (Some(64), "1970-01-01T00:33:20Z"));
        // The 5-hour window reset: how much of the new one is used, the adapter hasn't said.
        assert_eq!(seen.views(2_000).len(), 1);
        // Another Claude Code account forgets them.
        assert!(seen.account(Some("sam@acme.example")));
        assert!(seen.views(0).is_empty());
    }
}
