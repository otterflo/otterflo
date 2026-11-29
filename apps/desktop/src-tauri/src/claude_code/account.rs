//! What "Run my tasks on this Mac" needs to know about the person's Claude Code
//! (contracts/desktop.md, "Claude Code" and "Run my tasks on this Mac"):
//!
//! - **Its sign-in, as Claude Code reports it:** `claude auth status` prints JSON. The app keeps
//!   only `authMethod`, the account's email and its plan (`subscriptionType`). Never a token, a
//!   key or a credential file: the app doesn't look for them.
//! - **Its ACP adapter:** `claude-agent-acp`, found on the login shell's `PATH` as `claude` is,
//!   else the one the app installed (./adapter_install.rs). It drives the person's own `claude`
//!   (`CLAUDE_CODE_EXECUTABLE`) for a run sent to this Mac. Debug builds only:
//!   `OTTERFLO_CLAUDE_ACP=<program>` stands in for it (the live check's scripted agent).

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::Value;
use tokio::process::Command;

/// The adapter's program name.
pub const ADAPTER: &str = "claude-agent-acp";

/// What `claude auth status` said about the sign-in.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AuthStatus {
    /// `none`, `claude.ai`, `oauth_token`, `api_key`, `api_key_helper` or `third_party`.
    pub auth_method: Option<String>,
    pub email: Option<String>,
    /// "Max", "Pro", "Team"…, from `subscriptionType`.
    pub plan: Option<String>,
}

/// Reads `claude auth status`'s JSON, keeping only the method, the email and the plan.
pub fn parse_auth_status(output: &str) -> Option<AuthStatus> {
    let start = output.find('{')?;
    let value: Value = serde_json::from_str(output[start..].trim()).ok()?;
    let text = |pointers: &[&str]| {
        pointers
            .iter()
            .find_map(|pointer| value.pointer(pointer).and_then(Value::as_str).map(str::trim).filter(|text| !text.is_empty()).map(str::to_string))
    };
    let email = text(&["/email", "/account/email", "/emailAddress", "/account/emailAddress"])
        .filter(|email| email.len() <= 254 && email.contains('@') && !email.chars().any(char::is_whitespace));
    let plan = text(&["/subscriptionType", "/account/subscriptionType", "/plan"]).and_then(|plan| plan_name(&plan));
    Some(AuthStatus { auth_method: text(&["/authMethod"]), email, plan })
}

/// `max` → `Max`, `claude_max` → `Max`, `team` → `Team`. At most 40 letters, digits and spaces.
pub fn plan_name(raw: &str) -> Option<String> {
    let lower = raw.trim().to_lowercase();
    let word = lower.strip_prefix("claude_").or_else(|| lower.strip_prefix("claude ")).unwrap_or(&lower);
    let words: Vec<String> = word
        .split(|c: char| c == '_' || c == '-' || c.is_whitespace())
        .filter(|part| !part.is_empty())
        .map(|part| {
            let mut chars = part.chars();
            chars.next().map(|first| first.to_uppercase().chain(chars).collect()).unwrap_or_default()
        })
        .collect();
    let plan = words.join(" ");
    (!plan.is_empty() && plan.len() <= 40 && plan.chars().all(|c| c.is_ascii_alphanumeric() || c == ' ')).then_some(plan)
}

/// `claude auth status`, at most 10 seconds. None: it failed, or printed nothing readable.
pub async fn auth_status(claude: &Path, path_var: &str) -> Option<AuthStatus> {
    let mut command = Command::new(claude);
    command.args(["auth", "status"]).env("PATH", path_var).stdin(std::process::Stdio::null()).kill_on_drop(true);
    let output = tokio::time::timeout(Duration::from_secs(10), command.output()).await.ok()?.ok()?;
    // Exit code 1 means signed out; its JSON still says so.
    parse_auth_status(&String::from_utf8_lossy(&output.stdout))
}

fn executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path).map(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0).unwrap_or(false)
}

/// The debug builds' stand-in for the adapter, when `OTTERFLO_CLAUDE_ACP` names a program.
pub fn adapter_override() -> Option<PathBuf> {
    if !cfg!(debug_assertions) {
        return None;
    }
    std::env::var("OTTERFLO_CLAUDE_ACP").ok().map(PathBuf::from).filter(|path| path.is_absolute() && executable(path))
}

/// `claude-agent-acp`: the stand-in (debug builds), then each `PATH` folder in order, then
/// beside `claude` (an npm prefix holds both), then the app's own install (`installed`, from
/// `adapter_install::installed`): the person's own adapter overrides the app's.
pub fn find_adapter(path_var: Option<&str>, claude: Option<&Path>, installed: Option<PathBuf>) -> Option<PathBuf> {
    adapter_override().or_else(|| find_adapter_in(path_var, claude, executable)).or(installed)
}

pub fn find_adapter_in(path_var: Option<&str>, claude: Option<&Path>, is_executable: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    path_var
        .into_iter()
        .flat_map(|path| path.split(':'))
        .filter(|dir| !dir.is_empty() && dir.starts_with('/'))
        .map(|dir| Path::new(dir).join(ADAPTER))
        .chain(claude.and_then(Path::parent).map(|dir| dir.join(ADAPTER)))
        .find(|candidate| is_executable(candidate))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_the_method_the_email_and_the_plan() {
        let status = parse_auth_status(
            r#"{"loggedIn":true,"authMethod":"claude.ai","email":"alex@acme.example","subscriptionType":"max","orgName":"Acme","configDirectory":"/Users/alex/.claude","accessToken":"never-kept"}"#,
        )
        .unwrap();
        assert_eq!(status, AuthStatus { auth_method: Some("claude.ai".into()), email: Some("alex@acme.example".into()), plan: Some("Max".into()) });
        let nested = parse_auth_status(
            "Checking…\n{\"authMethod\":\"claude.ai\",\"account\":{\"emailAddress\":\"sam@acme.example\",\"subscriptionType\":\"claude_team\"}}",
        )
        .unwrap();
        assert_eq!((nested.email.as_deref(), nested.plan.as_deref()), (Some("sam@acme.example"), Some("Team")));
        let signed_out = parse_auth_status(r#"{"loggedIn":false,"authMethod":"none"}"#).unwrap();
        assert_eq!(signed_out, AuthStatus { auth_method: Some("none".into()), email: None, plan: None });
        assert_eq!(parse_auth_status("Logged in as alex"), None);
        assert_eq!(parse_auth_status(r#"{"email":"not an email","subscriptionType":"<b>"}"#).unwrap(), AuthStatus::default());
    }

    #[test]
    fn names_plans_plainly() {
        assert_eq!(plan_name("pro").as_deref(), Some("Pro"));
        assert_eq!(plan_name("claude_max").as_deref(), Some("Max"));
        assert_eq!(plan_name("enterprise").as_deref(), Some("Enterprise"));
        assert_eq!(plan_name("max_20x").as_deref(), Some("Max 20x"));
        assert_eq!(plan_name(""), None);
        assert_eq!(plan_name(&"x".repeat(50)), None);
    }

    #[test]
    fn finds_the_adapter_on_the_path_then_beside_claude() {
        let has = |found: &'static [&'static str]| move |path: &Path| found.iter().any(|f| Path::new(f) == path);
        assert_eq!(
            find_adapter_in(Some("/usr/bin:/opt/homebrew/bin"), None, has(&["/opt/homebrew/bin/claude-agent-acp"])),
            Some(PathBuf::from("/opt/homebrew/bin/claude-agent-acp"))
        );
        assert_eq!(
            find_adapter_in(
                Some("/usr/bin"),
                Some(Path::new("/Users/alex/.npm-global/bin/claude")),
                has(&["/Users/alex/.npm-global/bin/claude-agent-acp"])
            ),
            Some(PathBuf::from("/Users/alex/.npm-global/bin/claude-agent-acp"))
        );
        assert_eq!(find_adapter_in(Some("bin:"), None, has(&["bin/claude-agent-acp"])), None);
        assert_eq!(find_adapter_in(None, None, has(&[])), None);
        // The app's own install comes last.
        if adapter_override().is_none() {
            let own =
                PathBuf::from("/Users/alex/Library/Application Support/com.otterflo.desktop/claude-agent-acp/node_modules/.bin/claude-agent-acp");
            assert_eq!(find_adapter(Some("/nonexistent"), None, Some(own.clone())), Some(own));
            assert_eq!(find_adapter(Some("/nonexistent"), None, None), None);
        }
    }
}
