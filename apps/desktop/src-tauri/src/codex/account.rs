//! What "Run my tasks on this Mac" needs to know about the person's Codex (contracts/desktop.md,
//! "Codex"):
//!
//! - **Its account and limits, as Codex reports them (the account probe).** The person's own
//!   `codex app-server`, for a moment, in an empty folder of the app's: `initialize` (Otterflo's
//!   `clientInfo`), `initialized`, `account/read { refreshToken: false }` and
//!   `account/rateLimits/read`, then the app-server ends with its process group. The app keeps the
//!   account's type, email and plan, and the windows; never a token. It never reads `auth.json` or
//!   the Keychain item, and never calls `getAuthStatus`, `account/login/*`, `account/logout` or
//!   `account/chatgptAuthTokens/*`. Codex asks OpenAI itself.
//! - **Its ACP adapter:** `codex-acp`, on the login shell's `PATH`, beside `codex`, else the one
//!   the app installed (src/claude_code/adapter_install.rs). Debug builds only:
//!   `OTTERFLO_CODEX_ACP=<program>` stands in for it.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

use crate::claude_code::detect::executable;
use crate::mac_runs::agents::{CODEX_TAKEN_OUT, Harness};
use crate::mac_runs::limits::{self, Usage};

/// The adapter's program name.
pub const ADAPTER: &str = "codex-acp";
/// The longest the probe takes.
pub const PROBE_LIMIT: Duration = Duration::from_secs(20);

/// What Codex's `account/read` said about the account: never a token.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Account {
    /// `chatgpt` or `apiKey` (`amazonBedrock`, `gcp` as Codex names them).
    pub method: Option<String>,
    pub email: Option<String>,
    /// "Plus", "Pro", "Business"…, from `planType`; none for a key.
    pub plan: Option<String>,
}

/// What one probe learned.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Probe {
    /// None: Codex isn't signed in.
    pub account: Option<Account>,
    /// None: Codex had no limits to say (signed out, or a key).
    pub usage: Option<Usage>,
}

/// `account/read`'s answer, keeping only the type, the email and the plan.
pub fn parse_account(answer: &Value) -> Option<Account> {
    let account = answer.get("account").filter(|account| account.is_object())?;
    let method = account
        .get("type")
        .and_then(Value::as_str)
        .filter(|kind| (1..=40).contains(&kind.len()) && kind.bytes().all(|b| b.is_ascii_alphanumeric()))
        .map(str::to_string);
    let email = account
        .get("email")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|email| email.len() <= 254 && email.contains('@') && !email.chars().any(char::is_whitespace))
        .map(str::to_string);
    let plan = match method.as_deref() {
        Some("chatgpt") => account.get("planType").and_then(Value::as_str).and_then(plan_name),
        _ => None,
    };
    Some(Account { method, email, plan })
}

/// Codex's `planType` in plain words: `plus` → "Plus", `prolite` → "Pro", `business` → "Business".
/// At most 40 letters, digits and spaces; `unknown` is none.
pub fn plan_name(raw: &str) -> Option<String> {
    let lower = raw.trim().to_ascii_lowercase();
    let known = match lower.as_str() {
        "" | "unknown" => return None,
        "free" => "Free",
        "go" => "Go",
        "plus" => "Plus",
        "pro" | "prolite" | "promax" => "Pro",
        "team" | "business" => "Business",
        "enterprise" | "ent26" => "Enterprise",
        "edu" | "edu_plus" | "edu_pro" => "Edu",
        other if other.starts_with("self_serve_business") => "Business",
        other if other.starts_with("enterprise_") => "Enterprise",
        other => {
            let words: Vec<String> = other
                .split(|c: char| c == '_' || c == '-' || c.is_whitespace())
                .filter(|word| !word.is_empty())
                .map(|word| {
                    let mut chars = word.chars();
                    chars.next().map(|first| first.to_uppercase().chain(chars).collect()).unwrap_or_default()
                })
                .collect();
            let plan = words.join(" ");
            return (!plan.is_empty() && plan.len() <= 40 && plan.chars().all(|c| c.is_ascii_alphanumeric() || c == ' ')).then_some(plan);
        }
    };
    Some(known.to_string())
}

/// The debug builds' stand-in for the adapter, when `OTTERFLO_CODEX_ACP` names a program.
pub fn adapter_override() -> Option<PathBuf> {
    if !cfg!(debug_assertions) {
        return None;
    }
    std::env::var(Harness::Codex.override_var()).ok().map(PathBuf::from).filter(|path| path.is_absolute() && executable(path))
}

/// `codex-acp`: the stand-in (debug builds), then each `PATH` folder, then beside `codex`, then
/// the app's own install (`installed`): the person's own adapter overrides the app's.
pub fn find_adapter(path_var: Option<&str>, codex: Option<&Path>, installed: Option<PathBuf>) -> Option<PathBuf> {
    adapter_override().or_else(|| find_adapter_in(path_var, codex, executable)).or(installed)
}

pub fn find_adapter_in(path_var: Option<&str>, codex: Option<&Path>, is_executable: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    let beside: Vec<PathBuf> = codex.and_then(Path::parent).map(|dir| dir.join(ADAPTER)).into_iter().collect();
    crate::platform::find_program(path_var, ADAPTER, &beside, is_executable)
}

/// The account probe: the person's own `codex app-server` in `folder` (empty, the app's own),
/// with the app's environment less what a run takes out, the login shell's `PATH`, and `env`
/// (tests only). None when it didn't answer `initialize` within [`PROBE_LIMIT`].
pub async fn probe(codex: &Path, path_var: &str, folder: &Path, env: &[(String, String)]) -> Option<Probe> {
    probe_within(codex, path_var, folder, env, PROBE_LIMIT).await
}

async fn probe_within(codex: &Path, path_var: &str, folder: &Path, env: &[(String, String)], limit: Duration) -> Option<Probe> {
    let _ = std::fs::create_dir_all(folder);
    let mut command = crate::platform::command(codex);
    crate::platform::own_group(&mut command)
        .arg("app-server")
        .current_dir(folder)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    for name in CODEX_TAKEN_OUT {
        command.env_remove(name);
    }
    command.env("PATH", path_var);
    command.envs(env.iter().map(|(name, value)| (name.as_str(), value.as_str())));
    let mut child = command.spawn().ok()?;
    let answered = tokio::time::timeout(limit, converse(&mut child)).await.ok().flatten();
    // It leaves start-up work (git fetches) in its process group: that ends too.
    crate::mac_runs::run::end_process(&mut child).await;
    answered
}

async fn converse(child: &mut tokio::process::Child) -> Option<Probe> {
    let mut stdin = child.stdin.take()?;
    let mut lines = BufReader::new(child.stdout.take()?).lines();
    let client = json!({ "name": "otterflo-desktop", "title": "Otterflo", "version": env!("CARGO_PKG_VERSION") });
    // Codex's app-server speaks JSON-RPC without the "jsonrpc" field, one message a line.
    let messages = [
        json!({ "id": 1, "method": "initialize", "params": { "clientInfo": client } }),
        json!({ "method": "initialized" }),
        json!({ "id": 2, "method": "account/read", "params": { "refreshToken": false } }),
        json!({ "id": 3, "method": "account/rateLimits/read" }),
    ];
    for message in &messages {
        stdin.write_all(format!("{message}\n").as_bytes()).await.ok()?;
    }
    stdin.flush().await.ok()?;
    let (mut initialized, mut account, mut usage) = (false, None::<Option<Account>>, None::<Option<Usage>>);
    while let Ok(Some(line)) = lines.next_line().await {
        let Ok(message) = serde_json::from_str::<Value>(line.trim()) else { continue };
        // Only answers to this probe's own requests; notifications and Codex's requests are left alone.
        if message.get("method").is_some() {
            continue;
        }
        let result = message.get("result").filter(|result| !result.is_null());
        match message.get("id").and_then(Value::as_u64) {
            Some(1) => {
                result?;
                initialized = true;
            }
            Some(2) => account = Some(result.and_then(parse_account)),
            Some(3) => usage = Some(result.map(limits::codex_usage).filter(|usage| !usage.windows.is_empty() || usage.reached.is_some())),
            _ => {}
        }
        if initialized && account.is_some() && usage.is_some() {
            break;
        }
    }
    drop(stdin);
    initialized.then(|| Probe { account: account.flatten(), usage: usage.flatten() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_the_type_the_email_and_the_plan() {
        let chatgpt = json!({
            "account": { "type": "chatgpt", "email": "alex@acme.example", "planType": "plus", "workspaceName": "Acme" },
            "userId": "user-123",
            "requiresOpenaiAuth": true,
            "accessToken": "eyJ-never-kept",
        });
        assert_eq!(
            parse_account(&chatgpt),
            Some(Account { method: Some("chatgpt".into()), email: Some("alex@acme.example".into()), plan: Some("Plus".into()) })
        );
        // The person's own key: no plan, no email.
        assert_eq!(parse_account(&json!({ "account": { "type": "apiKey" }, "requiresOpenaiAuth": true })), Some(Account { method: Some("apiKey".into()), email: None, plan: None }));
        // Signed out.
        assert_eq!(parse_account(&json!({ "account": null, "requiresOpenaiAuth": true })), None);
        assert_eq!(
            parse_account(&json!({ "account": { "type": "chat gpt!", "email": "not an email", "planType": "<b>" } })),
            Some(Account::default())
        );
    }

    #[test]
    fn names_plans_plainly() {
        let names: Vec<Option<String>> = ["plus", "prolite", "promax", "pro", "go", "free", "team", "business", "self_serve_business_usage_based", "enterprise_cbp_automation", "ent26", "edu_pro", "sci_plus", "unknown", ""]
            .iter()
            .map(|raw| plan_name(raw))
            .collect();
        let expected = ["Plus", "Pro", "Pro", "Pro", "Go", "Free", "Business", "Business", "Business", "Enterprise", "Enterprise", "Edu", "Sci Plus"];
        assert_eq!(names[..13].iter().map(|name| name.as_deref().unwrap()).collect::<Vec<_>>(), expected);
        assert_eq!((names[13].clone(), names[14].clone()), (None, None));
        assert_eq!(plan_name(&"x".repeat(50)), None);
    }

    #[cfg(unix)]
    #[test]
    fn finds_the_adapter_on_the_path_then_beside_codex_then_the_apps_own() {
        let has = |found: &'static [&'static str]| move |path: &Path| found.iter().any(|f| Path::new(f) == path);
        assert_eq!(find_adapter_in(Some("/usr/bin:/opt/homebrew/bin"), None, has(&["/opt/homebrew/bin/codex-acp"])), Some(PathBuf::from("/opt/homebrew/bin/codex-acp")));
        assert_eq!(
            find_adapter_in(Some("/usr/bin"), Some(Path::new("/Users/alex/.npm-global/bin/codex")), has(&["/Users/alex/.npm-global/bin/codex-acp"])),
            Some(PathBuf::from("/Users/alex/.npm-global/bin/codex-acp"))
        );
        assert_eq!(find_adapter_in(Some("bin"), None, has(&["bin/codex-acp"])), None);
        if adapter_override().is_none() {
            let own = PathBuf::from("/Users/alex/Library/Application Support/com.otterflo.desktop/codex-acp/node_modules/.bin/codex-acp");
            assert_eq!(find_adapter(Some("/nonexistent"), None, Some(own.clone())), Some(own));
        }
    }

    #[cfg(unix)]
    /// A scripted `codex app-server` as a real process: it answers the probe, writes what it was
    /// asked and its environment, and leaves a child running in its process group, as Codex's
    /// start-up work does.
    const SCRIPTED_APP_SERVER: &str = r#"#!/usr/bin/env node
const fs = require("fs");
const { spawn } = require("child_process");
if (process.argv[2] !== "app-server") process.exit(2);
const seen = { argv: process.argv.slice(2), cwd: process.cwd(), env: Object.keys(process.env).filter((k) => k.startsWith("CODEX") || k === "OPENAI_API_KEY"), asked: [] };
const lingering = spawn("/bin/sleep", ["30"], { stdio: "ignore" });
fs.writeFileSync(process.env.PROBE_PID, String(lingering.pid));
const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  seen.asked.push({ method: m.method, params: m.params ?? null, jsonrpc: m.jsonrpc ?? null });
  fs.writeFileSync(process.env.PROBE_SAW, JSON.stringify(seen));
  if (process.env.HANG) return;
  if (m.method === "initialize") send({ id: m.id, result: { userAgent: "codex", codexHome: "/tmp/x", platformFamily: "unix", platformOs: "macos" } });
  if (m.method === "initialized") send({ method: "remoteControl/status/changed", params: { status: "disabled" } });
  if (m.method === "account/read") send({ id: m.id, result: JSON.parse(process.env.ACCOUNT) });
  if (m.method === "account/rateLimits/read") {
    if (process.env.LIMITS) send({ id: m.id, result: JSON.parse(process.env.LIMITS) });
    else send({ id: m.id, error: { code: -32600, message: "codex account authentication required to read rate limits" } });
  }
});
"#;

    #[cfg(unix)]
    fn node() -> bool {
        std::process::Command::new("node").arg("--version").output().is_ok_and(|output| output.status.success())
    }

    #[cfg(unix)]
    fn alive(pid: &str) -> bool {
        std::process::Command::new("/bin/kill").args(["-0", pid]).stderr(Stdio::null()).status().is_ok_and(|status| status.success())
    }

    /// Whether `pid` ends within 5 seconds, where on its own the lingering child lives 30. The
    /// probe returns once the app-server itself has ended. The rest of its process group got the
    /// same signal but ends on its own time: when it next runs, and then, as an orphan, once its
    /// new parent (init, or a subreaper) reaps it. Until then `kill -0` still finds it, and on a
    /// busy Linux runner that can take longer than a look right after the probe.
    #[cfg(unix)]
    async fn ended(pid: &str) -> bool {
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while alive(pid) {
            if std::time::Instant::now() >= deadline {
                return false;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        true
    }

    #[cfg(unix)]
    async fn scripted(account: Value, limits: Option<Value>, hang: bool) -> (Option<Probe>, Value, String, Duration) {
        let dir = tempfile::tempdir().unwrap();
        let codex = dir.path().join("codex");
        std::fs::write(&codex, SCRIPTED_APP_SERVER).unwrap();
        crate::platform::set_mode(&codex, 0o755).unwrap();
        let (saw, pid) = (dir.path().join("saw.json"), dir.path().join("pid"));
        let home = dir.path().join("codex-home");
        std::fs::create_dir_all(&home).unwrap();
        let mut env = vec![
            ("PROBE_SAW".to_string(), saw.display().to_string()),
            ("PROBE_PID".to_string(), pid.display().to_string()),
            ("ACCOUNT".to_string(), account.to_string()),
            // An empty CODEX_HOME of the test's own: no real login is ever found.
            ("CODEX_HOME".to_string(), home.display().to_string()),
        ];
        if let Some(limits) = limits {
            env.push(("LIMITS".to_string(), limits.to_string()));
        }
        if hang {
            env.push(("HANG".to_string(), "1".to_string()));
        }
        let path_var = std::env::var("PATH").unwrap();
        let started = std::time::Instant::now();
        let limit = if hang { Duration::from_secs(1) } else { PROBE_LIMIT };
        let found = probe_within(&codex, &path_var, &dir.path().join("probe"), &env, limit).await;
        let took = started.elapsed();
        let saw: Value = serde_json::from_slice(&std::fs::read(&saw).unwrap_or_default()).unwrap_or(Value::Null);
        let pid = std::fs::read_to_string(&pid).unwrap_or_default();
        (found, saw, pid, took)
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn the_probe_asks_codex_itself_keeps_what_it_may_and_ends_its_process_group() {
        if !node() {
            eprintln!("skipping: needs node on PATH");
            return;
        }
        let account = json!({ "account": { "type": "chatgpt", "email": "alex@acme.example", "planType": "pro" }, "requiresOpenaiAuth": true, "authToken": "eyJ-never-kept" });
        let limits = json!({
            "rateLimits": { "limitId": "codex", "primary": { "usedPercent": 62, "windowDurationMins": 300, "resetsAt": 1_795_000_000 }, "secondary": { "usedPercent": 31, "windowDurationMins": 10080, "resetsAt": 1_795_400_000 }, "credits": { "hasCredits": true, "unlimited": false, "balance": "120" }, "planType": "pro", "rateLimitReachedType": null },
            "rateLimitsByLimitId": null,
        });
        let (found, saw, pid, _) = scripted(account, Some(limits), false).await;
        let found = found.expect("an answer");
        assert_eq!(found.account, Some(Account { method: Some("chatgpt".into()), email: Some("alex@acme.example".into()), plan: Some("Pro".into()) }));
        let usage = found.usage.expect("its windows");
        assert_eq!(usage.windows.iter().map(|w| (w.window.clone().unwrap(), w.percent, w.resets_at)).collect::<Vec<_>>(), [
            ("five_hour".to_string(), Some(62), Some(1_795_000_000)),
            ("seven_day".to_string(), Some(31), Some(1_795_400_000))
        ]);
        assert_eq!(usage.reached, None);
        // What it asked, in Codex's own framing, and nothing that signs in, out, or reads a token.
        let asked: Vec<&str> = saw["asked"].as_array().unwrap().iter().map(|m| m["method"].as_str().unwrap()).collect();
        assert_eq!(asked, ["initialize", "initialized", "account/read", "account/rateLimits/read"]);
        assert_eq!(saw["asked"][0]["params"]["clientInfo"]["name"], "otterflo-desktop");
        assert_eq!(saw["asked"][2]["params"], json!({ "refreshToken": false }));
        assert!(saw["asked"].as_array().unwrap().iter().all(|m| m["jsonrpc"].is_null()));
        assert_eq!(saw["argv"], json!(["app-server"]));
        // Only the test's own CODEX_HOME: no parent session's or key variable reached it.
        assert_eq!(saw["env"], json!(["CODEX_HOME"]));
        // Its lingering child ended with it.
        assert!(!pid.is_empty());
        assert!(ended(pid.trim()).await, "the app-server's process group was ended");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn the_probe_says_signed_out_and_gives_up_after_its_limit() {
        if !node() {
            eprintln!("skipping: needs node on PATH");
            return;
        }
        let (found, _, pid, _) = scripted(json!({ "account": null, "requiresOpenaiAuth": true }), None, false).await;
        assert_eq!(found, Some(Probe { account: None, usage: None }));
        assert!(ended(pid.trim()).await);
        // A Codex that never answers: no probe once the limit passes (20 s in the app; 1 s here),
        // and nothing left running.
        let (found, _, pid, took) = scripted(json!({}), None, true).await;
        assert_eq!(found, None);
        assert!(took >= Duration::from_secs(1) && took < Duration::from_secs(9), "{took:?}");
        assert!(ended(pid.trim()).await);
        assert_eq!(PROBE_LIMIT, Duration::from_secs(20));
    }
}
