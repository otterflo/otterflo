//! What `otterflo-mcp` (src/main.rs) and the app agree on (contracts/agents-anywhere.md, "Through
//! the Otterflo app on this Mac"): where the socket is, the one line asked and the one line
//! answered, the helper's arguments, and the sentences an agent shows when it can't be served.
//! The bridge itself (stdio to the workspace's Streamable HTTP address) is in `bridge`.

pub mod bridge;
pub mod launch;
pub mod local;
pub mod sse;

use std::collections::BTreeMap;
use std::fmt;

use serde::{Deserialize, Serialize};

/// The socket's folder on a Mac, under the person's home: the hook's (`otterflo_hook::HOOK_DIR`),
/// which the app makes 0700. Every OS's is `otterflo_hook::helper_dir`.
pub const DIR: &str = "Library/Application Support/Otterflo";
/// The app listens here while it runs (mode 0600). On Windows, a named pipe (`local`).
pub const SOCKET_NAME: &str = "mcp.sock";
/// The endpoint's name in the helpers' folder (`mcp.sock`, or `mcp.pipe` naming the pipe).
pub const ENDPOINT: &str = "mcp";
/// The app the helper opens when its socket isn't there (`open -g -b`, on a Mac).
pub const APP_BUNDLE_ID: &str = "com.otterflo.desktop";
/// The request's version.
pub const VERSION: u32 = 1;
/// A token is asked for again this long before it ends, by the helper and by the app's cache.
pub const REFRESH_BEFORE_SECS: u64 = 60;
/// A line longer than this is not the other side's.
pub const MAX_LINE: usize = 64 * 1024;

/// The refusals' codes.
pub const SIGNED_OUT: &str = "signed_out";
pub const NOT_CONNECTED: &str = "not_connected";
pub const FAILED: &str = "failed";

pub const SIGNED_OUT_MESSAGE: &str = "Otterflo isn't signed in on this computer. Open Otterflo and sign in.";
pub const NOT_RUNNING_MESSAGE: &str = "Otterflo isn't running and didn't start.";

/// "Claude Code isn't connected to Acme in Otterflo. Turn it on in Settings › This computer › Agents."
pub fn not_connected_message(agent_name: &str, workspace_name: Option<&str>) -> String {
    let workspace = workspace_name.map(str::trim).filter(|name| !name.is_empty()).unwrap_or("this workspace");
    format!("{agent_name} isn't connected to {workspace} in Otterflo. Turn it on in Settings › This computer › Agents.")
}

/// The helper's arguments, as the pointer files give them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Args {
    pub user: String,
    pub workspace: String,
    /// The pointer file's client agent (`claude-code` for `.mcp.json`).
    pub agent: String,
    /// `--local <serverId>`: start the person's own MCP server on this computer that the app keeps
    /// (its command, arguments and environment, secrets from the keychain) instead of bridging to
    /// the workspace (`launch`).
    pub local: Option<String>,
}

/// `--user <userId> --workspace <workspaceId> --agent <agent>`, as a pointer file names them.
pub fn args_for(user_id: &str, workspace_id: &str, agent: &str) -> Vec<String> {
    ["--user", user_id, "--workspace", workspace_id, "--agent", agent].into_iter().map(str::to_string).collect()
}

/// A local server's entry: `--user … --workspace … --agent … --local <serverId>`.
pub fn local_args_for(user_id: &str, workspace_id: &str, agent: &str, server_id: &str) -> Vec<String> {
    let mut args = args_for(user_id, workspace_id, agent);
    args.extend(["--local".to_string(), server_id.to_string()]);
    args
}

/// Reads `--user`, `--workspace`, `--agent` and the optional `--local` (each as `--name value` or
/// `--name=value`).
pub fn parse_args(args: impl IntoIterator<Item = String>) -> Result<Args, String> {
    let (mut user, mut workspace, mut agent, mut local) = (None, None, None, None);
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        let (name, inline) = match arg.split_once('=') {
            Some((name, value)) if name.starts_with("--") => (name.to_string(), Some(value.to_string())),
            _ => (arg.clone(), None),
        };
        let slot = match name.as_str() {
            "--user" => &mut user,
            "--workspace" => &mut workspace,
            "--agent" => &mut agent,
            "--local" => &mut local,
            _ => return Err(format!("unknown argument {arg}; expected --user, --workspace and --agent")),
        };
        let value = match inline {
            Some(value) => value,
            None => args.next().ok_or_else(|| format!("{name} needs a value"))?,
        };
        if value.trim().is_empty() || value.starts_with("--") {
            return Err(format!("{name} needs a value"));
        }
        *slot = Some(value);
    }
    Ok(Args {
        user: user.ok_or("--user is missing")?,
        workspace: workspace.ok_or("--workspace is missing")?,
        agent: agent.ok_or("--agent is missing")?,
        local,
    })
}

/// The line the helper asks with.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenRequest {
    pub v: u32,
    pub user_id: String,
    pub workspace_id: String,
    pub agent: String,
    /// Where the agent started the helper: for the app's log, never a check.
    #[serde(default)]
    pub cwd: String,
    /// The token the app gave was refused (`401`): a new one, not the cached one.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub refresh: bool,
    /// A local server's id: the app answers how to start it (`TokenAnswer::launch`), not a token.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local: Option<String>,
}

/// The line the app answers with: a token, or why not.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenAnswer {
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub access_token: Option<String>,
    /// Unix seconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    /// For a `local` ask: how to start the server.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub launch: Option<Launch>,
}

impl TokenAnswer {
    pub fn token(grant: &Grant) -> Self {
        Self { ok: true, url: Some(grant.url.clone()), access_token: Some(grant.access_token.clone()), expires_at: Some(grant.expires_at), code: None, message: None, launch: None }
    }

    pub fn refused(code: &str, message: impl Into<String>) -> Self {
        Self { ok: false, url: None, access_token: None, expires_at: None, code: Some(code.to_string()), message: Some(message.into()), launch: None }
    }

    /// How to start a local server.
    pub fn launch(launch: Launch) -> Self {
        Self { ok: true, url: None, access_token: None, expires_at: None, code: None, message: None, launch: Some(launch) }
    }

    /// The launch, or the sentence to show.
    pub fn into_launch(self) -> Result<Launch, String> {
        match (self.ok, self.launch) {
            (true, Some(launch)) if !launch.command.is_empty() => Ok(launch),
            (true, _) => Err("Otterflo answered something unexpected. Update Otterflo and try again.".into()),
            (false, _) => Err(self.message.filter(|message| !message.is_empty()).unwrap_or_else(|| "Otterflo couldn't start this server.".into())),
        }
    }

    /// The grant, or the sentence to show.
    pub fn into_grant(self) -> Result<Grant, String> {
        match (self.ok, self.url, self.access_token, self.expires_at) {
            (true, Some(url), Some(access_token), Some(expires_at)) if !url.is_empty() && !access_token.is_empty() => Ok(Grant { url, access_token, expires_at }),
            (true, ..) => Err("Otterflo answered something unexpected. Update Otterflo and try again.".into()),
            (false, ..) => Err(self.message.filter(|message| !message.is_empty()).unwrap_or_else(|| "Otterflo couldn't give this agent access.".into())),
        }
    }
}

/// Never prints the token.
impl fmt::Debug for TokenAnswer {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("TokenAnswer")
            .field("ok", &self.ok)
            .field("url", &self.url)
            .field("access_token", &self.access_token.as_ref().map(|_| "…"))
            .field("expires_at", &self.expires_at)
            .field("code", &self.code)
            .field("message", &self.message)
            .field("launch", &self.launch)
            .finish()
    }
}

/// A local server as the helper starts it: the program (absolute), its arguments, and the
/// environment it adds (secrets included, so never printed).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Launch {
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
}

/// Never prints the environment's values.
impl fmt::Debug for Launch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Launch").field("command", &self.command).field("args", &self.args).field("env", &self.env.keys().collect::<Vec<_>>()).finish()
    }
}

/// A short-lived access token for the agent's app-made client, and where to use it.
#[derive(Clone, PartialEq, Eq)]
pub struct Grant {
    /// `<API_PUBLIC_URL>/mcp/w/<workspaceId>`.
    pub url: String,
    pub access_token: String,
    /// Unix seconds.
    pub expires_at: u64,
}

impl Grant {
    /// Still good for more than `REFRESH_BEFORE_SECS`.
    pub fn fresh_at(&self, now: u64) -> bool {
        self.expires_at > now.saturating_add(REFRESH_BEFORE_SECS)
    }
}

/// Never prints the token.
impl fmt::Debug for Grant {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Grant").field("url", &self.url).field("expires_at", &self.expires_at).finish_non_exhaustive()
    }
}

pub fn now_secs() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|elapsed| elapsed.as_secs()).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn strings(args: &[&str]) -> Vec<String> {
        args.iter().map(|arg| arg.to_string()).collect()
    }

    #[test]
    fn reads_its_arguments_both_ways() {
        let args = parse_args(strings(&["--user", "u1", "--workspace=w1", "--agent", "claude-code"])).unwrap();
        assert_eq!(args, Args { user: "u1".into(), workspace: "w1".into(), agent: "claude-code".into(), local: None });
        assert_eq!(parse_args(local_args_for("u1", "w1", "codex", "s1")).unwrap().local.as_deref(), Some("s1"));
        assert_eq!(parse_args(args_for("u1", "w1", "codex")).unwrap().agent, "codex");
        assert_eq!(parse_args(strings(&["--user", "u1", "--workspace", "w1"])).unwrap_err(), "--agent is missing");
        assert_eq!(parse_args(strings(&["--user"])).unwrap_err(), "--user needs a value");
        assert_eq!(parse_args(strings(&["--user", "--workspace", "w1"])).unwrap_err(), "--user needs a value");
        assert!(parse_args(strings(&["--url", "https://api.otterflo.com/mcp"])).unwrap_err().starts_with("unknown argument --url"));
        assert!(parse_args(strings(&["u1"])).is_err());
    }

    #[test]
    fn asks_and_answers_one_line_each() {
        let request = TokenRequest { v: 1, user_id: "u1".into(), workspace_id: "w1".into(), agent: "claude-code".into(), cwd: "/Users/alex/Code/acme".into(), refresh: false, local: None };
        let line = serde_json::to_string(&request).unwrap();
        assert_eq!(line, r#"{"v":1,"userId":"u1","workspaceId":"w1","agent":"claude-code","cwd":"/Users/alex/Code/acme"}"#);
        assert_eq!(serde_json::from_str::<TokenRequest>(&line).unwrap(), request);
        let refresh: TokenRequest = serde_json::from_str(r#"{"v":1,"userId":"u1","workspaceId":"w1","agent":"codex","refresh":true}"#).unwrap();
        assert!(refresh.refresh);
        assert_eq!(refresh.cwd, "");

        let grant = Grant { url: "http://api.otterflo.localhost:4300/mcp/w/w1".into(), access_token: "eyJ.secret".into(), expires_at: 1_800_000_600 };
        let answer = serde_json::to_string(&TokenAnswer::token(&grant)).unwrap();
        assert_eq!(answer, r#"{"ok":true,"url":"http://api.otterflo.localhost:4300/mcp/w/w1","accessToken":"eyJ.secret","expiresAt":1800000600}"#);
        assert_eq!(serde_json::from_str::<TokenAnswer>(&answer).unwrap().into_grant().unwrap(), grant);

        let refused = serde_json::to_string(&TokenAnswer::refused(SIGNED_OUT, SIGNED_OUT_MESSAGE)).unwrap();
        assert_eq!(refused, r#"{"ok":false,"code":"signed_out","message":"Otterflo isn't signed in on this computer. Open Otterflo and sign in."}"#);
        assert_eq!(serde_json::from_str::<TokenAnswer>(&refused).unwrap().into_grant().unwrap_err(), SIGNED_OUT_MESSAGE);
        assert!(serde_json::from_str::<TokenAnswer>(r#"{"ok":true}"#).unwrap().into_grant().is_err());
    }

    #[test]
    fn never_prints_a_token() {
        let grant = Grant { url: "u".into(), access_token: "eyJ.secret".into(), expires_at: 1 };
        assert!(!format!("{grant:?}").contains("secret"));
        assert!(!format!("{:?}", TokenAnswer::token(&grant)).contains("secret"));
    }

    #[test]
    fn answers_a_local_ask_with_how_to_start_it_and_never_prints_its_environment() {
        let ask: TokenRequest = serde_json::from_str(r#"{"v":1,"userId":"u1","workspaceId":"w1","agent":"claude-code","local":"s1"}"#).unwrap();
        assert_eq!(ask.local.as_deref(), Some("s1"));
        let launch = Launch { command: "/usr/local/bin/npx".into(), args: vec!["-y".into(), "acme-mcp".into()], env: BTreeMap::from([("ACME_TOKEN".to_string(), "sk-secret".to_string())]) };
        let line = serde_json::to_string(&TokenAnswer::launch(launch.clone())).unwrap();
        assert_eq!(line, r#"{"ok":true,"launch":{"command":"/usr/local/bin/npx","args":["-y","acme-mcp"],"env":{"ACME_TOKEN":"sk-secret"}}}"#);
        assert_eq!(serde_json::from_str::<TokenAnswer>(&line).unwrap().into_launch().unwrap(), launch);
        assert!(!format!("{:?}", TokenAnswer::launch(launch)).contains("sk-secret"));
        assert_eq!(TokenAnswer::refused(NOT_CONNECTED, "Off here.").into_launch().unwrap_err(), "Off here.");
        assert!(serde_json::from_str::<TokenAnswer>(r#"{"ok":true}"#).unwrap().into_launch().is_err());
    }

    #[test]
    fn a_token_is_fresh_until_a_minute_before_it_ends() {
        let grant = Grant { url: "u".into(), access_token: "t".into(), expires_at: 1_000 };
        assert!(grant.fresh_at(939));
        assert!(!grant.fresh_at(940));
        assert!(!grant.fresh_at(2_000));
    }

    #[test]
    fn says_which_agent_and_workspace() {
        assert_eq!(not_connected_message("Claude Code", Some("Acme")), "Claude Code isn't connected to Acme in Otterflo. Turn it on in Settings › This computer › Agents.");
        assert_eq!(not_connected_message("Codex", None), "Codex isn't connected to this workspace in Otterflo. Turn it on in Settings › This computer › Agents.");
    }
}
