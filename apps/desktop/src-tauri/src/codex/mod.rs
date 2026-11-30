//! The person's own Codex (contracts/desktop.md, "Codex"). The app finds it and its ACP adapter,
//! asks it about its account and limits, and, for tasks and chats the person starts themselves
//! and sends to this Mac (src/mac_runs), starts it through `codex-acp`. It never installs,
//! changes, signs in to or signs out of Codex, and never reads its login: no `auth.json`, no
//! Keychain item, no key, no token.
//!
//! - [`detect`]: `codex` on the login shell's `PATH` and in the usual places, and its version.
//! - [`account`]: the account probe (Codex's own `app-server`, for a moment) and finding `codex-acp`.

pub mod account;
pub mod detect;

/// The `@openai/codex` the pinned adapter is built against (its dependency in
/// sandbox/codex/package-lock.json): an older `codex` may lack what the adapter calls.
pub fn built_for() -> Option<String> {
    let lock: serde_json::Value = serde_json::from_str(crate::claude_code::adapter_install::CODEX_PACKAGE_LOCK).ok()?;
    lock.pointer("/packages/node_modules~1@openai~1codex/version").and_then(serde_json::Value::as_str).map(str::to_string)
}

/// D19's line for a `codex` older than the adapter is built for, or None.
pub fn version_note(version: Option<&str>) -> Option<String> {
    let (version, built_for) = (version?, built_for()?);
    older(version, &built_for).then(|| format!("Codex {version} is older than {built_for}, which its adapter is built for. Update Codex if runs fail."))
}

/// Whether `version` is older than `than`, by their numeric parts ("0.153.4" < "0.171.0").
fn older(version: &str, than: &str) -> bool {
    let parts = |text: &str| -> Vec<u64> { text.split(['.', '-', '+']).map_while(|part| part.parse::<u64>().ok()).collect() };
    let (a, b) = (parts(version), parts(than));
    !a.is_empty() && a < b
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_when_codex_is_older_than_its_adapter_expects() {
        assert_eq!(built_for().as_deref(), Some("0.171.0"));
        assert_eq!(
            version_note(Some("0.153.4")).as_deref(),
            Some("Codex 0.153.4 is older than 0.171.0, which its adapter is built for. Update Codex if runs fail.")
        );
        assert_eq!(version_note(Some("0.171.0")), None);
        assert_eq!(version_note(Some("0.172.1")), None);
        assert_eq!(version_note(Some("1.0.0-beta")), None);
        assert_eq!(version_note(None), None);
        assert!(!older("next", "0.171.0"));
    }
}
