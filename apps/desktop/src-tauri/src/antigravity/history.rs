//! What `agy`'s own session log says about a turn, and the words a run ends with when Google
//! turned it down (contracts/desktop.md, "Antigravity's limits").
//!
//! `agy` ends a turn whose request Google refused (a 429, `RESOURCE_EXHAUSTED`) with `end_turn` and
//! a chat message, not an error: the error is only in its session log, a SQLite file of the
//! profile's own (`antigravity-acp/conversations/<sessionId>.db`), as the turn's last step with
//! `step_type` 17. The app reads that one step's first 16 KiB, read-only, with macOS's own
//! `/usr/bin/sqlite3`, as T3 Code does with Node's. Nothing else in the profile is read: never
//! its sign-in. A turn that ends with `stopReason: "refusal"` is the quota ("QUOTA_EXHAUSTED").
//!
//! Otterflo never asks Google about the plan's allowance and never runs `agy -p /usage`: only
//! what a run's own answers and its own log say.

use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::{DateTime, TimeZone};

/// The step type of an error in `agy`'s log.
pub const ERROR_STEP: i64 = 17;
const PAYLOAD_BYTES: usize = 16 * 1024;
const SQLITE: &str = "/usr/bin/sqlite3";

/// The session log of a session in a profile's app data folder, or None for an id that isn't one
/// of `agy`'s, or a log that is a link or not a file.
pub fn log_of(app_data: &Path, session_id: &str) -> Option<PathBuf> {
    let valid = !session_id.is_empty() && session_id.len() <= 128 && session_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if !valid {
        return None;
    }
    let path = app_data.join("conversations").join(format!("{session_id}.db"));
    let meta = std::fs::symlink_metadata(&path).ok()?;
    meta.is_file().then_some(path)
}

async fn query(log: &Path, sql: &str) -> Option<String> {
    let run = crate::platform::command(SQLITE)
        .args(["-readonly", "-batch", "-noheader", "-list", "-cmd", ".timeout 100"])
        .arg(log)
        .arg(sql)
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true)
        .output();
    let out = tokio::time::timeout(Duration::from_secs(5), run).await.ok()?.ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// The log's last step, before a prompt: the turn's own steps come after it. -1 for an empty or
/// missing log.
pub async fn last_step(log: Option<&Path>) -> i64 {
    let Some(log) = log else { return -1 };
    query(log, "SELECT coalesce(max(idx), -1) FROM steps;").await.and_then(|text| text.parse().ok()).unwrap_or(-1)
}

/// The text of the error the turn ended with: its last step after `after`, when that is an error.
pub async fn turn_error(log: &Path, after: i64) -> Option<String> {
    let sql = format!("SELECT step_type, hex(substr(step_payload, 1, {PAYLOAD_BYTES})) FROM steps WHERE idx > {after} ORDER BY idx DESC LIMIT 1;");
    let row = query(log, &sql).await?;
    let (kind, hex) = row.split_once('|')?;
    if kind.trim().parse::<i64>().ok()? != ERROR_STEP {
        return None;
    }
    let bytes: Vec<u8> = (0..hex.len() / 2).filter_map(|i| u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).ok()).collect();
    // The payload is a protobuf message: its text is what counts.
    let text: String = String::from_utf8_lossy(&bytes).chars().map(|c| if c.is_control() && c != '\n' { ' ' } else { c }).collect();
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    (!text.is_empty()).then_some(text)
}

/// What a turn Google turned down says.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refused {
    /// The plan's quota ran out (`QUOTA_EXHAUSTED`, or a refusal), not only a 429.
    pub quota: bool,
    /// A 429, or `RESOURCE_EXHAUSTED`.
    pub exhausted: bool,
    /// When it resets, in Unix seconds, when the text says.
    pub resets_at: Option<i64>,
    /// Google's own words, cut short.
    pub said: String,
}

/// Reads an error step's text: whether it is the quota or a 429, and when it resets
/// (`quotaResetTimeStamp`, else now plus `quotaResetDelay`, `retryDelay` or "Resets in 4m42s").
pub fn refused(text: &str, now: i64) -> Option<Refused> {
    let exhausted = text.contains("RESOURCE_EXHAUSTED") || text.contains("Error 429") || text.contains("(code 429)");
    let quota = text.contains("reason:QUOTA_EXHAUSTED") || text.contains("Individual quota reached") || text.contains("QUOTA_EXHAUSTED");
    if !exhausted && !quota {
        return None;
    }
    let after = |key: &str| text.find(key).map(|at| &text[at + key.len()..]);
    let stamp = after("quotaResetTimeStamp:")
        .map(|rest| rest.split(|c: char| c.is_whitespace() || c == ']').next().unwrap_or_default())
        .and_then(|stamp| DateTime::parse_from_rfc3339(stamp).ok())
        .map(|at| at.timestamp());
    let delay = || ["quotaResetDelay:", "retryDelay:", "Resets in "].iter().find_map(|key| after(key).and_then(go_duration));
    let resets_at = stamp.or_else(|| delay().map(|seconds| now + seconds.ceil() as i64));
    Some(Refused { quota, exhausted, resets_at, said: crate::mac_runs::rules::clip(text, 300) })
}

/// A Go duration at the start of `text` ("4m42s", "3600s", "1h", "250ms"), in seconds.
pub fn go_duration(text: &str) -> Option<f64> {
    let mut total = 0.0;
    let mut rest = text.trim_start();
    let mut any = false;
    loop {
        let digits = rest.find(|c: char| !(c.is_ascii_digit() || c == '.')).unwrap_or(rest.len());
        // A number ("42", "3.5"), not the sentence's last period.
        let Some(number) = (digits > 0).then(|| rest[..digits].parse::<f64>().ok()).flatten() else { break };
        let tail = &rest[digits..];
        let (seconds, len) = [("ms", 0.001), ("us", 0.000_001), ("µs", 0.000_001), ("ns", 0.000_000_001), ("h", 3600.0), ("m", 60.0), ("s", 1.0)]
            .iter()
            .find(|(unit, _)| tail.starts_with(unit))
            .map(|(unit, scale)| (number * scale, unit.len()))?;
        total += seconds;
        any = true;
        rest = &tail[len..];
    }
    (any && total > 0.0).then_some(total)
}

/// The `run.failed` reason when the quota ran out: "You've reached your Antigravity quota for this
/// period on Alex's MacBook Pro. It resets at 3:40 PM." The reset only when Google said it.
pub fn quota_message<Tz: TimeZone>(device: &str, resets_at: Option<i64>, now: &DateTime<Tz>) -> String
where
    Tz::Offset: std::fmt::Display,
{
    let first = format!("You've reached your Antigravity quota for this period on {device}.");
    match resets_at {
        Some(at) => format!("{first} {}", crate::mac_runs::limits::resets_sentence(at, now)),
        None => format!("{first} Start the run again once it resets."),
    }
}

/// The reason for a 429 that doesn't say it is the quota: worded as a usage limit, honestly.
pub fn exhausted_message<Tz: TimeZone>(device: &str, resets_at: Option<i64>, now: &DateTime<Tz>) -> String
where
    Tz::Offset: std::fmt::Display,
{
    let first = format!(
        "Google stopped this run on {device} with a usage limit (429 RESOURCE_EXHAUSTED). It may be your Antigravity quota, or Google may have refused this use."
    );
    match resets_at {
        Some(at) => format!("{first} {}", crate::mac_runs::limits::resets_sentence(at, now)),
        None => format!("{first} Wait a while, then start the run again."),
    }
}

/// The reason for a turn that ended on an error step of another kind.
pub fn error_message(device: &str, said: &str) -> String {
    format!("Antigravity on {device} stopped this turn because of an error: {}", crate::mac_runs::rules::clip(said, 300))
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use chrono::FixedOffset;

    use super::*;

    fn now() -> DateTime<FixedOffset> {
        // 2026-11-28 15:00 at UTC-8.
        FixedOffset::west_opt(8 * 3600).unwrap().with_ymd_and_hms(2026, 11, 28, 15, 0, 0).unwrap()
    }

    #[test]
    fn reads_the_quota_and_its_reset_from_googles_words() {
        let t = now().timestamp();
        let quota = refused("RESOURCE_EXHAUSTED (code 429): Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 4m42s.", t).unwrap();
        assert!(quota.quota && quota.exhausted);
        assert_eq!(quota.resets_at, Some(t + 282));
        let stamped = refused(
            "Error 429, Message: Quota exhausted for test model., Status: RESOURCE_EXHAUSTED, Details: [map[@type:type.googleapis.com/google.rpc.RetryInfo retryDelay:42s] map[@type:type.googleapis.com/google.rpc.ErrorInfo domain:googleapis.com metadata:map[quotaResetDelay:3600s quotaResetTimeStamp:2026-11-28T23:40:00Z] reason:QUOTA_EXHAUSTED]]",
            t,
        )
        .unwrap();
        assert!(stamped.quota);
        assert_eq!(stamped.resets_at, Some(DateTime::parse_from_rfc3339("2026-11-28T23:40:00Z").unwrap().timestamp()));
        let plain = refused(
            "Error 429, Message: Resource has been exhausted (e.g. check quota)., Status: RESOURCE_EXHAUSTED, Details: [map[@type:type.googleapis.com/google.rpc.ErrorInfo domain:cloudcode-pa.googleapis.com reason:RATE_LIMIT_EXCEEDED] map[@type:type.googleapis.com/google.rpc.RetryInfo retryDelay:42s]]",
            t,
        )
        .unwrap();
        assert!(!plain.quota && plain.exhausted);
        assert_eq!(plain.resets_at, Some(t + 42));
        assert_eq!(refused("PERMISSION_DENIED (code 403): Verify your account to continue.", t), None);
        assert_eq!(go_duration("1h2m3.5s"), Some(3723.5));
        assert_eq!(go_duration("soon"), None);
    }

    #[test]
    fn words_the_quota_and_a_429_honestly() {
        let at = DateTime::parse_from_rfc3339("2026-11-28T23:40:00Z").unwrap().timestamp();
        assert_eq!(
            quota_message("Alex’s MacBook Pro", Some(at), &now()),
            "You've reached your Antigravity quota for this period on Alex’s MacBook Pro. It resets at 3:40 PM."
        );
        assert_eq!(
            quota_message("Alex’s MacBook Pro", None, &now()),
            "You've reached your Antigravity quota for this period on Alex’s MacBook Pro. Start the run again once it resets."
        );
        assert_eq!(
            exhausted_message("Alex’s MacBook Pro", None, &now()),
            "Google stopped this run on Alex’s MacBook Pro with a usage limit (429 RESOURCE_EXHAUSTED). It may be your Antigravity quota, or Google may have refused this use. Wait a while, then start the run again."
        );
    }

    #[tokio::test]
    async fn reads_the_turns_last_step_from_agys_own_log_read_only() {
        if !Path::new(SQLITE).exists() {
            eprintln!("skipped: no {SQLITE}");
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let conversations = dir.path().join("conversations");
        std::fs::create_dir(&conversations).unwrap();
        let log = conversations.join("c0ffee-1.db");
        let text = "RESOURCE_EXHAUSTED (code 429): Individual quota reached. Resets in 4m42s.";
        let hex: String = [&[0x0a, 0x4c][..], text.as_bytes()].concat().iter().map(|b| format!("{b:02x}")).collect();
        let sql = format!(
            "CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, step_payload BLOB, status INTEGER);
             INSERT INTO steps VALUES (0, 15, x'00', 3), (1, 15, x'00', 3), (2, {ERROR_STEP}, x'{hex}', 3);"
        );
        assert!(std::process::Command::new(SQLITE).arg(&log).arg(&sql).status().unwrap().success());
        assert_eq!(log_of(dir.path(), "c0ffee-1").as_deref(), Some(log.as_path()));
        assert_eq!(log_of(dir.path(), "../c0ffee-1"), None);
        assert_eq!(log_of(dir.path(), "missing"), None);
        assert_eq!(last_step(Some(&log)).await, 2);
        assert_eq!(last_step(None).await, -1);
        let said = turn_error(&log, 1).await.unwrap();
        assert!(said.contains("Individual quota reached. Resets in 4m42s."), "{said}");
        // Nothing after the prompt's first step, or a last step that isn't an error: nothing to say.
        assert_eq!(turn_error(&log, 2).await, None);
        let ok = conversations.join("ok.db");
        std::process::Command::new(SQLITE).arg(&ok).arg("CREATE TABLE steps (idx INTEGER, step_type INTEGER, step_payload BLOB); INSERT INTO steps VALUES (0, 15, x'00');").status().unwrap();
        assert_eq!(turn_error(&ok, -1).await, None);
        // A link in its place is never read.
        std::os::unix::fs::symlink(&log, conversations.join("linked.db")).unwrap();
        assert_eq!(log_of(dir.path(), "linked"), None);
    }
}
