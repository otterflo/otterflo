//! The agents a Mac runs (contracts/desktop.md, "Run my tasks on this Mac"; the API's list is
//! `MAC_AGENTS` in apps/api/src/runners/lib/runner-types.ts): each the person's own CLI, signed in
//! on their own plan, driven through its ACP adapter. Everything that differs between them is
//! here: the CLI and adapter names, the adapter's command and environment, the mode a run asks
//! for, and the words a run says when the agent isn't signed in or its plan ran out.
//!
//! One more agent is one more [`Harness`], its finding code (like src/codex), and its rows below;
//! the switch, the channel, a run and D19's card take it as they are. Antigravity (src/antigravity)
//! is the third: Google's own `agy acp`, installed and signed in by the app in a profile per
//! Otterflo account, for chats the person types only.

use std::path::PathBuf;

use serde::Serialize;

use super::limits::Usage;
use super::rules::{Rule, Rules, ToolRef};
use super::run::AgentCommand;

/// An agent a Mac runs, by its harness id.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize)]
pub enum Harness {
    /// The person's own Claude Code, through `claude-agent-acp`.
    #[serde(rename = "claude-code")]
    ClaudeCode,
    /// The person's own Codex, through `codex-acp`.
    #[serde(rename = "codex")]
    Codex,
    /// Google's own `agy acp` (it is its own ACP agent), on the person's Google plan, in the
    /// profile of their Otterflo account: for chats they type only.
    #[serde(rename = "antigravity")]
    Antigravity,
}

/// What a parent Claude Code session exports to the programs it starts. When the app (or `pnpm
/// tauri dev`) starts from inside a Claude Code session, the adapter's `claude` would otherwise
/// join that session, so they are taken out of the adapter's environment. Taking them out adds
/// nothing.
pub const CLAUDE_PARENT_SESSION_VARS: [&str; 12] = [
    "CLAUDECODE",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_CODE_HOST_SESSION_ID",
    "CLAUDE_CODE_CHILD_SESSION",
    "CLAUDE_CODE_SESSION_ATTENDED",
    "CLAUDE_CODE_MESSAGING_SOCKET",
    "CLAUDE_CODE_MESSAGING_TOKEN",
    "CLAUDE_CODE_EXECPATH",
    "CLAUDE_CODE_DESKTOP_APP_VERSION",
    "CLAUDE_EFFORT",
    "CLAUDE_PID",
    "CLAUDE_AGENT_SDK_VERSION",
];

/// What a parent Codex session exports (openai/codex, `codex-rs/protocol/src/shell_environment.rs`
/// and `codex-rs/login/src/auth/default_client.rs`). `CODEX_INTERNAL_ORIGINATOR_OVERRIDE` is
/// internal to Codex: the app never sets it, and takes it out.
pub const CODEX_PARENT_SESSION_VARS: [&str; 7] = [
    "CODEX_SESSION_ID",
    "CODEX_THREAD_ID",
    "CODEX_TOOL_CALL_ID",
    "CODEX_SANDBOX",
    "CODEX_SANDBOX_NETWORK_DISABLED",
    "CODEX_EXEC_SERVER_NOISE_AUTH_TOKEN",
    "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
];

/// The key variables Codex would sign in with: a key in the app's own environment never reaches
/// Codex or stands in for the person's own sign-in.
pub const CODEX_KEY_VARS: [&str; 3] = ["CODEX_API_KEY", "OPENAI_API_KEY", "CODEX_ACCESS_TOKEN"];

/// Everything a Codex run's adapter and the account probe take out of the app's environment: a
/// parent Codex session's variables, the key variables, and a parent Claude Code session's.
pub const CODEX_TAKEN_OUT: [&str; 22] = [
    "CODEX_SESSION_ID",
    "CODEX_THREAD_ID",
    "CODEX_TOOL_CALL_ID",
    "CODEX_SANDBOX",
    "CODEX_SANDBOX_NETWORK_DISABLED",
    "CODEX_EXEC_SERVER_NOISE_AUTH_TOKEN",
    "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
    "CODEX_API_KEY",
    "OPENAI_API_KEY",
    "CODEX_ACCESS_TOKEN",
    "CLAUDECODE",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_CODE_HOST_SESSION_ID",
    "CLAUDE_CODE_CHILD_SESSION",
    "CLAUDE_CODE_SESSION_ATTENDED",
    "CLAUDE_CODE_MESSAGING_SOCKET",
    "CLAUDE_CODE_MESSAGING_TOKEN",
    "CLAUDE_CODE_EXECPATH",
    "CLAUDE_CODE_DESKTOP_APP_VERSION",
    "CLAUDE_EFFORT",
    "CLAUDE_PID",
    "CLAUDE_AGENT_SDK_VERSION",
];

/// Everything Claude Code's adapter takes out: a parent Claude Code session's variables, and a
/// parent Codex session's (so neither agent's session leaks into the other's run).
pub const CLAUDE_TAKEN_OUT: [&str; 19] = [
    "CLAUDECODE",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_CODE_HOST_SESSION_ID",
    "CLAUDE_CODE_CHILD_SESSION",
    "CLAUDE_CODE_SESSION_ATTENDED",
    "CLAUDE_CODE_MESSAGING_SOCKET",
    "CLAUDE_CODE_MESSAGING_TOKEN",
    "CLAUDE_CODE_EXECPATH",
    "CLAUDE_CODE_DESKTOP_APP_VERSION",
    "CLAUDE_EFFORT",
    "CLAUDE_PID",
    "CLAUDE_AGENT_SDK_VERSION",
    "CODEX_SESSION_ID",
    "CODEX_THREAD_ID",
    "CODEX_TOOL_CALL_ID",
    "CODEX_SANDBOX",
    "CODEX_SANDBOX_NETWORK_DISABLED",
    "CODEX_EXEC_SERVER_NOISE_AUTH_TOKEN",
    "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
];

/// `CLAUDE_CODE_ENTRYPOINT`: which app started the session, as Claude Code tells Anthropic
/// (decided 2026-11-28). The adapter and the Agent SDK keep it; the SDK sets `sdk-ts` only when
/// it is unset. Codex has no such variable: its originator is the ACP `clientInfo.name`, which
/// `codex-acp` passes to the app-server's `initialize`.
pub const ENTRYPOINT: &str = "otterflo";

/// Claude Code's to-do tools (`TodoWrite`, or the Task tools) in the runs Otterflo starts: it
/// offers them by default only on some models, and its plan reaches the run through them, as ACP
/// `plan` updates. An environment variable of the run's process, never the person's settings.
pub const ENABLE_TODO_TOOLS: (&str, &str) = ("CLAUDE_CODE_ENABLE_TODO_TOOLS", "1");

/// Claude Code's own tools and the rule key each one follows, as the runner maps them.
const CLAUDE_TOOLS: [(&str, &str); 11] = [
    ("Bash", "shell"),
    ("Edit", "edit"),
    ("MultiEdit", "edit"),
    ("Write", "edit"),
    ("NotebookEdit", "edit"),
    ("Read", "read"),
    ("Glob", "glob"),
    ("Grep", "grep"),
    ("WebFetch", "webfetch"),
    ("WebSearch", "websearch"),
    ("Skill", "skill"),
];

/// Claude Code's name for an MCP server in its rules: anything but letters, digits, `_` and `-`
/// becomes `_`.
fn claude_server_name(server: &str) -> String {
    server.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' }).collect()
}

/// The run's rules as Claude Code permission lists: (allow, ask, deny). Claude Code checks deny,
/// then ask, then allow, and an ask or a deny from any settings layer beats an allow from any
/// other, the person's own included. So every command and every edit asks Otterflo's permission
/// handler, which rules on it (an edit by where it lands); a tool that is Off is denied outright;
/// the read and web tools go by their rule; and every MCP tool asks the handler too, which allows
/// Otterflo's own (its MCP server rules on them) and rules on the rest. An MCP server or tool
/// the rules turn Off is denied.
fn claude_permission_lists(rules: &Rules, drive_edits: Option<Rule>) -> (Vec<String>, Vec<String>, Vec<String>) {
    let (mut allow, mut ask, mut deny) = (Vec::new(), Vec::new(), Vec::new());
    for (tool, key) in CLAUDE_TOOLS {
        let rule = super::rules::rule_for(&ToolRef { rule_key: key.into(), name: key.into(), server: "sandbox".into() }, rules);
        let rule = match key {
            // Asked about whatever the rule, so the handler sees each one; Off holds here too.
            "shell" if rule != Rule::Off => Rule::Ask,
            "edit" if rule != Rule::Off || drive_edits.is_some_and(|drive| drive != Rule::Off) => Rule::Ask,
            _ => rule,
        };
        match rule {
            Rule::Allowed => allow.push(tool.to_string()),
            Rule::Ask => ask.push(tool.to_string()),
            Rule::Off => deny.push(tool.to_string()),
        }
    }
    ask.push("mcp__*".to_string());
    let mut off: Vec<String> = rules
        .iter()
        .filter(|(_, rule)| *rule == Rule::Off)
        .filter_map(|(key, _)| {
            let (server, tool) = key.split_once(':')?;
            if server.is_empty() || tool.is_empty() || server.eq_ignore_ascii_case(super::rules::OTTERFLO_SERVER) {
                return None;
            }
            Some(format!("mcp__{}__{}", claude_server_name(server), if tool == "*" { "*".to_string() } else { claude_server_name(tool) }))
        })
        .collect();
    off.sort();
    off.dedup();
    deny.extend(off);
    (allow, ask, deny)
}

/// What a Mac's Claude Code run gets with its session (the adapter's `_meta.claudeCode.options`,
/// passed to Claude Code as it starts), never written to the person's own settings files.
///
/// Otterflo's rules hold whatever the person's own settings say, as a sandbox's managed settings
/// make them hold there (contracts/agent-runs.md, "A person's Mac"):
/// - `managedSettings`: the rules as the policy tier, where only they count
///   (`allowManagedPermissionRulesOnly`) and only its hooks run (`allowManagedHooksOnly`). Claude
///   Code leaves this tier out on a Mac whose admin deployed managed settings of their own, so:
/// - `settings` (Claude Code's `--settings`): the same asks and denies, which beat any allow rule
///   of the person's or a repo's; every hook off for the run (`disableAllHooks`), so none can
///   approve a call; its own sandbox never approving commands by itself; no bypass or auto mode.
///   Its thinking summarized rather than left out (`showThinkingSummaries`), so the run passes it
///   on as `thought.delta`.
/// - `allowDangerouslySkipPermissions: false`: the adapter never starts or switches to bypass,
///   whatever the person's `defaultMode`.
///
/// `drive_edits`: the context's `driveEdits`, the rule for edits in the drive or the
/// conversation's worktree.
pub fn claude_session_options(rules: &Rules, drive_edits: Option<Rule>) -> serde_json::Value {
    let (allow, ask, deny) = claude_permission_lists(rules, drive_edits);
    serde_json::json!({
        "settings": {
            "showThinkingSummaries": true,
            "disableAllHooks": true,
            "sandbox": { "autoAllowBashIfSandboxed": false },
            "permissions": {
                "ask": ask,
                "deny": deny,
                "defaultMode": "default",
                "disableBypassPermissionsMode": "disable",
                "disableAutoMode": "disable",
            },
        },
        "managedSettings": {
            "permissions": {
                "allow": allow,
                "ask": ask,
                "deny": deny,
                "defaultMode": "default",
                "disableBypassPermissionsMode": "disable",
                "disableAutoMode": "disable",
            },
            "allowManagedPermissionRulesOnly": true,
            "allowManagedHooksOnly": true,
        },
        "allowDangerouslySkipPermissions": false,
    })
}

impl Harness {
    /// Every agent a Mac runs, in D19's order.
    pub const ALL: [Harness; 3] = [Harness::ClaudeCode, Harness::Codex, Harness::Antigravity];

    /// Whether this computer's app offers it: Antigravity is the Mac's only, for now (its pinned
    /// `agy` and its sign-in are the Mac's).
    pub fn on_this_os(self) -> bool {
        self != Harness::Antigravity || cfg!(target_os = "macos")
    }

    /// The harness id, as the API and the heartbeat name it.
    pub fn id(self) -> &'static str {
        match self {
            Harness::ClaudeCode => "claude-code",
            Harness::Codex => "codex",
            Harness::Antigravity => "antigravity",
        }
    }

    pub fn parse(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|harness| harness.id() == id)
    }

    /// "Claude Code", "Codex".
    pub fn name(self) -> &'static str {
        match self {
            Harness::ClaudeCode => "Claude Code",
            Harness::Codex => "Codex",
            Harness::Antigravity => "Antigravity",
        }
    }

    /// The person's own CLI: `claude`, `codex`.
    pub fn cli(self) -> &'static str {
        match self {
            Harness::ClaudeCode => "claude",
            Harness::Codex => "codex",
            Harness::Antigravity => "agy",
        }
    }

    /// The ACP adapter's program name.
    pub fn adapter(self) -> &'static str {
        match self {
            Harness::ClaudeCode => "claude-agent-acp",
            Harness::Codex => "codex-acp",
            // `agy acp` is its own ACP agent.
            Harness::Antigravity => "agy",
        }
    }

    /// Whose plan its runs use: "Claude", "ChatGPT".
    pub fn plan_owner(self) -> &'static str {
        match self {
            Harness::ClaudeCode => "Claude",
            Harness::Codex => "ChatGPT",
            Harness::Antigravity => "Google",
        }
    }

    /// The debug builds' stand-in for the adapter, a program named in this variable.
    pub fn override_var(self) -> &'static str {
        match self {
            Harness::ClaudeCode => "OTTERFLO_CLAUDE_ACP",
            Harness::Codex => "OTTERFLO_CODEX_ACP",
            Harness::Antigravity => "OTTERFLO_ANTIGRAVITY_ACP",
        }
    }

    /// What the app takes out of the adapter's environment.
    pub fn taken_out(self) -> &'static [&'static str] {
        match self {
            Harness::ClaudeCode => &CLAUDE_TAKEN_OUT,
            Harness::Codex => &CODEX_TAKEN_OUT,
            // Its whole environment is a clean one of its own (`antigravity::environment`).
            Harness::Antigravity => &[],
        }
    }

    /// The `run.failed` reason when the agent says nobody is signed in.
    pub fn not_signed_in(self, device: &str) -> String {
        match self {
            Harness::ClaudeCode => format!("Claude Code on {device} isn't signed in. Run claude there and sign in, then start the run again."),
            Harness::Codex => format!("Codex on {device} isn't signed in. Run codex login there, then start the run again."),
            Harness::Antigravity => {
                format!("Antigravity on {device} isn't signed in. Sign in to it in the Otterflo app there (Settings › This computer), then start the run again.")
            }
        }
    }

    /// The `run.failed` reason when the adapter isn't on this Mac.
    pub fn no_adapter(self, device: &str) -> String {
        if self == Harness::Antigravity {
            return format!("Antigravity (agy) isn't set up on {device}. Install it and sign in in the Otterflo app there (Settings › This computer), then start the run again.");
        }
        format!(
            "{}'s ACP adapter ({}) isn't installed on {device}. Install it in the Otterflo app there (Settings › This computer), then start the run again.",
            self.name(),
            self.adapter()
        )
    }

    /// The mode a run asks the adapter for, from the run's rules: Claude Code's `default` (it asks
    /// before edits and commands); Codex's `workspace-write` when commands and edits (anywhere:
    /// the rule `edit`) are both Allowed, else `read-only`, as the runner's `codex_mode` picks it.
    /// The web isn't part of it: Codex's own sandbox keeps commands off the network in either.
    pub fn mode(self, rules: &Rules) -> &'static str {
        match self {
            // Antigravity's `default` asks before edits and commands, as Claude Code's does.
            Harness::ClaudeCode | Harness::Antigravity => "default",
            Harness::Codex => {
                let sandbox = |name: &str| ToolRef { rule_key: name.into(), name: name.into(), server: "sandbox".into() };
                let all = ["shell", "edit"].iter().all(|name| super::rules::rule_for(&sandbox(name), rules) == Rule::Allowed);
                if all { "workspace-write" } else { "read-only" }
            }
        }
    }

    /// The prompt's content blocks for the run's text. Codex's adapter reads a command from the
    /// first block when its text starts with `/` (`/logout` signs the person out), so such text
    /// goes after a block holding only a line break, and is never one of its commands.
    pub fn prompt(self, text: &str) -> serde_json::Value {
        let block = |text: &str| serde_json::json!({ "type": "text", "text": text });
        match self {
            // `agy` has commands too (`/logout` signs the profile out): the same guard.
            Harness::Codex | Harness::Antigravity if text.trim_start().starts_with('/') => serde_json::json!([block("\n"), block(text)]),
            _ => serde_json::json!([block(text)]),
        }
    }
}

/// What the app found of one agent on this Mac.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentInfo {
    pub harness: Harness,
    /// The person's own CLI (`claude`, `codex`).
    pub cli: Option<PathBuf>,
    pub version: Option<String>,
    /// Its ACP adapter.
    pub adapter: Option<PathBuf>,
    /// The login shell's `PATH`.
    pub path_var: Option<String>,
    pub plan: Option<String>,
    pub email: Option<String>,
    /// How its CLI says it is signed in: Codex's `chatgpt` or `apiKey`, Claude Code's `authMethod`.
    pub method: Option<String>,
    /// A line for D19's card, such as a CLI older than its adapter expects.
    pub note: Option<String>,
    /// The plan's windows its CLI reported when the app asked (Codex's account probe), with what
    /// it said about a limit reached. None when it wasn't asked this time.
    pub usage: Option<Usage>,
}

impl AgentInfo {
    /// Nothing found yet.
    pub fn none(harness: Harness) -> Self {
        Self { harness, cli: None, version: None, adapter: None, path_var: None, plan: None, email: None, method: None, note: None, usage: None }
    }

    /// Its CLI and its adapter are both here: this Mac can run its runs.
    pub fn ready(&self) -> bool {
        self.cli.is_some() && self.adapter.is_some()
    }

    /// How a run starts the adapter: the person's own CLI, the login shell's `PATH`, the app as
    /// Claude Code's entrypoint, and without the variables this agent takes out. Nothing else.
    pub fn command(&self) -> Option<AgentCommand> {
        let (cli, adapter) = (self.cli.as_ref()?, self.adapter.as_ref()?);
        // Antigravity's command names its account's profile: `antigravity::run_command`.
        if self.harness == Harness::Antigravity {
            return None;
        }
        let mut env = match self.harness {
            Harness::ClaudeCode => vec![
                ("CLAUDE_CODE_EXECUTABLE".to_string(), cli.display().to_string()),
                ("CLAUDE_CODE_ENTRYPOINT".to_string(), ENTRYPOINT.to_string()),
                (ENABLE_TODO_TOOLS.0.to_string(), ENABLE_TODO_TOOLS.1.to_string()),
            ],
            Harness::Codex => vec![("CODEX_PATH".to_string(), cli.display().to_string())],
            Harness::Antigravity => Vec::new(),
        };
        if let Some(path) = &self.path_var {
            env.push(("PATH".to_string(), path.clone()));
        }
        let remove = self.harness.taken_out().iter().map(|name| name.to_string()).collect();
        Some(AgentCommand { program: adapter.clone(), args: Vec::new(), env, remove, inherit: None, clear: false, temp: None })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn names_each_agent_as_the_api_and_the_card_do() {
        assert_eq!(Harness::ALL.map(Harness::id), ["claude-code", "codex", "antigravity"]);
        assert_eq!(Harness::parse("antigravity"), Some(Harness::Antigravity));
        assert_eq!((Harness::Antigravity.cli(), Harness::Antigravity.plan_owner(), Harness::Antigravity.mode(&Rules::from_context(&json!({ "*": "allowed" })))), ("agy", "Google", "default"));
        assert_eq!(Harness::Antigravity.prompt("/logout"), json!([{ "type": "text", "text": "\n" }, { "type": "text", "text": "/logout" }]));
        assert!(Harness::Antigravity.not_signed_in("Alex’s Mac").starts_with("Antigravity on Alex’s Mac isn't signed in."));
        assert_eq!(Harness::parse("codex"), Some(Harness::Codex));
        assert_eq!(Harness::parse("opencode"), None);
        assert_eq!(serde_json::to_value(Harness::ClaudeCode).unwrap(), json!("claude-code"));
        assert_eq!((Harness::Codex.cli(), Harness::Codex.adapter(), Harness::Codex.plan_owner()), ("codex", "codex-acp", "ChatGPT"));
        assert_eq!(
            Harness::Codex.not_signed_in("Alex’s MacBook Pro"),
            "Codex on Alex’s MacBook Pro isn't signed in. Run codex login there, then start the run again."
        );
        assert!(Harness::Codex.no_adapter("Alex’s Mac").starts_with("Codex's ACP adapter (codex-acp) isn't installed on Alex’s Mac."));
    }

    #[test]
    fn picks_codexs_mode_from_the_runs_rules_as_the_runner_does() {
        let rules = |value: serde_json::Value| Rules::from_context(&value);
        assert_eq!(Harness::Codex.mode(&rules(json!({}))), "read-only");
        // A Mac's defaults: commands and edits outside the drive ask.
        assert_eq!(Harness::Codex.mode(&rules(json!({ "shell": "ask", "edit": "ask", "webfetch": "off" }))), "read-only");
        assert_eq!(Harness::Codex.mode(&rules(json!({ "shell": "allowed", "edit": "ask" }))), "read-only");
        // The web stays off: commands and edits still run.
        assert_eq!(Harness::Codex.mode(&rules(json!({ "shell": "allowed", "edit": "allowed", "webfetch": "off" }))), "workspace-write");
        assert_eq!(Harness::Codex.mode(&rules(json!({ "*": "allowed" }))), "workspace-write");
        assert_eq!(Harness::ClaudeCode.mode(&rules(json!({ "*": "allowed" }))), "default");
    }

    /// The tool lists in both layers, by rule. `settings` holds asks and denies only: an allow of
    /// its own would add nothing the person's settings don't.
    fn lists(options: &serde_json::Value, layer: &str) -> (Vec<String>, Vec<String>, Vec<String>) {
        let list = |name: &str| -> Vec<String> {
            options[layer]["permissions"][name].as_array().map(|items| items.iter().map(|item| item.as_str().unwrap().to_string()).collect()).unwrap_or_default()
        };
        (list("allow"), list("ask"), list("deny"))
    }

    #[test]
    fn a_macs_claude_code_run_holds_otterflos_rules_whatever_the_persons_settings_say() {
        let rules = |value: serde_json::Value| Rules::from_context(&value);
        // A Mac's defaults, as the API writes them: commands and edits outside the drive ask, the
        // drive's edits run, the web is off.
        let options = claude_session_options(&rules(json!({ "shell": "ask", "edit": "ask", "read": "allowed", "webfetch": "off", "git_push": "allowed", "git_force_push": "ask" })), Some(Rule::Allowed));
        let (allow, ask, deny) = lists(&options, "managedSettings");
        assert_eq!(allow, ["Read", "Glob", "Grep", "Skill"]);
        assert_eq!(ask, ["Bash", "Edit", "MultiEdit", "Write", "NotebookEdit", "WebSearch", "mcp__*"]);
        assert_eq!(deny, ["WebFetch"]);
        assert_eq!(lists(&options, "settings"), (Vec::new(), ask.clone(), deny.clone()));
        // Only Otterflo's rules count, and only its hooks run: the person's allow rules and hooks don't.
        assert_eq!(options["managedSettings"]["allowManagedPermissionRulesOnly"], true);
        assert_eq!(options["managedSettings"]["allowManagedHooksOnly"], true);
        // Where an admin's own managed settings leave that tier out, the flag layer still holds.
        assert_eq!(options["settings"]["disableAllHooks"], true);
        assert_eq!(options["settings"]["sandbox"]["autoAllowBashIfSandboxed"], false);
        for layer in ["settings", "managedSettings"] {
            assert_eq!(options[layer]["permissions"]["disableBypassPermissionsMode"], "disable", "{layer}");
            assert_eq!(options[layer]["permissions"]["disableAutoMode"], "disable", "{layer}");
            assert_eq!(options[layer]["permissions"]["defaultMode"], "default", "{layer}");
        }
        assert_eq!(options["allowDangerouslySkipPermissions"], false);
        assert_eq!(options["settings"]["showThinkingSummaries"], true);

        // Full access: commands and edits still come to the handler, which allows them; reads and
        // the web are allowed outright.
        let open = claude_session_options(&rules(json!({ "*": "allowed", "shell": "allowed", "edit": "allowed", "webfetch": "allowed" })), Some(Rule::Allowed));
        let (allow, ask, deny) = lists(&open, "managedSettings");
        assert_eq!(allow, ["Read", "Glob", "Grep", "WebFetch", "WebSearch", "Skill"]);
        assert_eq!(ask, ["Bash", "Edit", "MultiEdit", "Write", "NotebookEdit", "mcp__*"]);
        assert!(deny.is_empty());

        // Everything off: Claude Code's own tools are denied; MCP tools still reach the handler,
        // which allows Otterflo's own (its server rules on them) and refuses the rest.
        let off = claude_session_options(&rules(json!({ "*": "off" })), None);
        let (allow, ask, deny) = lists(&off, "managedSettings");
        assert!(allow.is_empty());
        assert_eq!(ask, ["mcp__*"]);
        assert_eq!(deny, ["Bash", "Edit", "MultiEdit", "Write", "NotebookEdit", "Read", "Glob", "Grep", "WebFetch", "WebSearch", "Skill"]);
        // Edits off everywhere but the drive still reach the handler.
        let (_, ask, deny) = lists(&claude_session_options(&rules(json!({ "edit": "off" })), Some(Rule::Allowed)), "settings");
        assert!(ask.contains(&"Edit".to_string()) && !deny.contains(&"Edit".to_string()));
        let (_, _, deny) = lists(&claude_session_options(&rules(json!({ "edit": "off" })), Some(Rule::Off)), "settings");
        assert!(deny.contains(&"Edit".to_string()));

        // An MCP server or tool turned off is denied by name; Otterflo's own is left to its server.
        let mcp = claude_session_options(&rules(json!({ "linear:*": "off", "my.server:create_issue": "off", "github:*": "allowed", "otterflo:write_file": "off", "write_file": "off" })), None);
        let (_, _, deny) = lists(&mcp, "settings");
        assert_eq!(deny.iter().filter(|name| name.starts_with("mcp__")).collect::<Vec<_>>(), ["mcp__linear__*", "mcp__my_server__create_issue"]);
    }

    #[test]
    fn never_lets_codexs_adapter_read_a_task_as_one_of_its_commands() {
        assert_eq!(Harness::Codex.prompt("Fix the tests"), json!([{ "type": "text", "text": "Fix the tests" }]));
        assert_eq!(Harness::Codex.prompt("  /logout"), json!([{ "type": "text", "text": "\n" }, { "type": "text", "text": "  /logout" }]));
        // Claude Code's adapter gets the text as it is.
        assert_eq!(Harness::ClaudeCode.prompt("/compact"), json!([{ "type": "text", "text": "/compact" }]));
    }

    #[test]
    fn starts_codexs_adapter_with_the_persons_codex_and_path_only() {
        let codex = AgentInfo {
            cli: Some("/opt/homebrew/bin/codex".into()),
            adapter: Some("/Users/alex/Library/Application Support/com.otterflo.desktop/codex-acp/node_modules/.bin/codex-acp".into()),
            path_var: Some("/opt/homebrew/bin:/usr/bin".into()),
            ..AgentInfo::none(Harness::Codex)
        };
        let command = codex.command().unwrap();
        assert_eq!(
            command.env,
            vec![("CODEX_PATH".to_string(), "/opt/homebrew/bin/codex".to_string()), ("PATH".to_string(), "/opt/homebrew/bin:/usr/bin".to_string())]
        );
        assert_eq!(command.remove, CODEX_TAKEN_OUT.map(str::to_string).to_vec());
        assert!(AgentInfo { adapter: None, ..codex.clone() }.command().is_none());
        assert!(!AgentInfo::none(Harness::Codex).ready());
        assert!(codex.ready());
    }
}

#[cfg(test)]
mod lists {
    use super::*;

    #[test]
    fn each_adapter_takes_out_both_agents_parent_sessions_and_codex_the_keys_too() {
        let set = |list: &[&str]| list.iter().map(|name| name.to_string()).collect::<std::collections::BTreeSet<_>>();
        let parents = set(&[CLAUDE_PARENT_SESSION_VARS.as_slice(), CODEX_PARENT_SESSION_VARS.as_slice()].concat());
        assert_eq!(set(&CLAUDE_TAKEN_OUT), parents);
        assert_eq!(set(&CODEX_TAKEN_OUT), set(&[parents.iter().map(String::as_str).collect::<Vec<_>>().as_slice(), CODEX_KEY_VARS.as_slice()].concat()));
    }
}
