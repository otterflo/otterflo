//! The agents' pointer files (contracts/agents-anywhere.md, "The pointer files", and "Through the
//! Otterflo app on this Mac"): each agent's project file at the root, with one entry, Otterflo's
//! helper `otterflo-mcp` in this app started over stdio for the workspace and the file's client
//! agent, and the tool timeout raised to 600 seconds where the file can say. The helper gets the
//! agent's tokens from the app, so the agent has nothing to sign in to. `.mcp.json` serves Claude
//! Code, VS Code and Grok Build, so it is written while any of their switches is on, with one
//! client for the file.

use serde_json::{Value, json};

use super::generated::{MARKER, TOML_MARKER};
pub use crate::local_servers::LocalEntry;

/// One agent with a pointer file, as the Agents card lists it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AgentFile {
    /// The registry's id (`packages/agent-registry`).
    pub agent: &'static str,
    pub name: &'static str,
    /// Its file at the root.
    pub file: &'static str,
    /// The agent whose app-made client the file names (`POST …/agent-clients` `agent`): the
    /// file's one client, shared by every agent that reads it.
    pub client_agent: &'static str,
    /// The command that says it is on this Mac, on the login shell's `PATH`.
    pub command: &'static str,
    pub install_url: &'static str,
    /// What to do once its pointer is written, before the agent first uses it.
    pub first_steps: &'static str,
}

pub const AGENTS: &[AgentFile] = &[
    AgentFile {
        agent: "claude-code",
        name: "Claude Code",
        file: ".mcp.json",
        client_agent: "claude-code",
        command: "claude",
        install_url: "https://code.claude.com/docs/en/setup",
        first_steps: "Start claude in {root} and allow otterflo",
    },
    AgentFile {
        agent: "github-copilot",
        name: "VS Code with Copilot",
        file: ".mcp.json",
        client_agent: "claude-code",
        command: "code",
        install_url: "https://code.visualstudio.com/",
        first_steps: "Open {root} in VS Code and trust the otterflo server",
    },
    AgentFile {
        agent: "grok-build",
        name: "Grok Build",
        file: ".mcp.json",
        client_agent: "claude-code",
        command: "grok",
        install_url: "https://docs.x.ai/build",
        first_steps: "Start grok in {root}",
    },
    AgentFile {
        agent: "codex",
        name: "Codex",
        file: ".codex/config.toml",
        client_agent: "codex",
        command: "codex",
        install_url: "https://developers.openai.com/codex",
        first_steps: "Start codex in {root} and trust the folder",
    },
    AgentFile {
        agent: "cursor",
        name: "Cursor",
        file: ".cursor/mcp.json",
        client_agent: "cursor",
        command: "cursor",
        install_url: "https://cursor.com/download",
        first_steps: "Open {root} in Cursor, then turn on otterflo in its MCP settings",
    },
    AgentFile {
        agent: "gemini-cli",
        name: "Gemini CLI",
        file: ".gemini/settings.json",
        client_agent: "gemini-cli",
        command: "gemini",
        install_url: "https://geminicli.com/docs/get-started",
        first_steps: "Start gemini in {root}",
    },
    AgentFile {
        agent: "opencode",
        name: "OpenCode",
        file: "opencode.json",
        client_agent: "opencode",
        command: "opencode",
        install_url: "https://opencode.ai/docs",
        first_steps: "Start opencode in {root}",
    },
    AgentFile {
        agent: "antigravity",
        name: "Antigravity",
        file: ".agents/mcp_config.json",
        client_agent: "antigravity",
        command: "agy",
        install_url: "https://antigravity.google/download",
        first_steps: "Open {root} in Antigravity",
    },
    AgentFile {
        agent: "kiro",
        name: "Kiro",
        file: ".kiro/settings/mcp.json",
        client_agent: "kiro",
        command: "kiro",
        install_url: "https://kiro.dev/downloads",
        first_steps: "Open {root} in Kiro",
    },
];

pub fn find(agent: &str) -> Option<&'static AgentFile> {
    AGENTS.iter().find(|entry| entry.agent == agent)
}

/// The agents that read `file`, in the card's order.
pub fn readers(file: &str) -> impl Iterator<Item = &'static AgentFile> + '_ {
    AGENTS.iter().filter(move |entry| entry.file == file)
}

/// The tool timeout pointer files set where they can, so a call held for an approval can wait.
pub const TOOL_TIMEOUT_SECS: u64 = 600;

/// The agent the file's one client is for: `claude-code` for `.mcp.json`.
pub fn client_agent_of(file: &str) -> Option<&'static str> {
    readers(file).next().map(|entry| entry.client_agent)
}

/// What a pointer needs: the helper in this app, and whose and which agent's it is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pointer {
    /// `otterflo-mcp` in the running app (`H`): `<…>.app/Contents/Helpers/otterflo-mcp`.
    pub helper: String,
    pub user_id: String,
    pub workspace_id: String,
    /// The file's client agent: the helper asks for this agent's token.
    pub agent: String,
    /// The workspace's slug: Gemini CLI's server is `otterflo-<slug>`.
    pub slug: String,
}

impl Pointer {
    /// `--user <userId> --workspace <workspaceId> --agent <agent>` (`A`).
    pub fn args(&self) -> Vec<String> {
        otterflo_mcp::args_for(&self.user_id, &self.workspace_id, &self.agent)
    }

    /// The helper and its arguments, as one command.
    pub fn command(&self) -> Vec<String> {
        let mut command = vec![self.helper.clone()];
        command.extend(self.args());
        command
    }
}

/// `<API_PUBLIC_URL>/mcp/w/<workspaceId>`: the UUID, never the slug, so the file keeps working.
pub fn server_url(api_url: &str, workspace_id: &str) -> String {
    format!("{}/mcp/w/{workspace_id}", api_url.trim_end_matches('/'))
}

/// Gemini CLI keeps sign-ins by server name alone, so its server is named per workspace.
pub fn gemini_server(slug: &str) -> String {
    let clean: String = slug
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c.to_ascii_lowercase() } else { '-' })
        .collect();
    let clean = clean.trim_matches('-');
    if clean.is_empty() { "otterflo".into() } else { format!("otterflo-{clean}") }
}

/// The marker's text, for `.mcp.json`'s `$comment`.
fn comment() -> String {
    MARKER.trim_start_matches("<!-- ").trim_end_matches(" -->").to_string()
}

fn pretty(value: Value) -> String {
    format!("{}\n", serde_json::to_string_pretty(&value).expect("JSON"))
}

/// A string as TOML writes one: quoted, with `\` and `"` escaped.
fn toml_string(value: &str) -> String {
    let mut out = String::from("\"");
    for c in value.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            c if c.is_control() => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// The file's text for its agent (or agents), per the contract's tables: each starts the helper
/// (contracts/agents-anywhere.md, "Through the Otterflo app on this Mac", "The entries"), then one
/// entry per local server the person added on this computer (`crate::local_servers`), each the
/// same helper with `--local <serverId>`: the app tells it how to start the server, so the file
/// holds no command line of theirs and no secret.
pub fn content(file: &str, pointer: &Pointer, locals: &[LocalEntry]) -> Option<String> {
    let helper = &pointer.helper;
    let args = pointer.args();
    let timeout_ms = TOOL_TIMEOUT_SECS * 1000;
    let local_args = |entry: &LocalEntry| otterflo_mcp::local_args_for(&pointer.user_id, &pointer.workspace_id, &pointer.agent, &entry.server_id);
    // `{ command, args }` entries: the JSON files' own shape for the local servers.
    let plain = |servers: &mut serde_json::Map<String, Value>, extra: Value| {
        for entry in locals {
            let mut value = json!({ "command": helper, "args": local_args(entry) });
            if let (Some(object), Value::Object(extra)) = (value.as_object_mut(), &extra) {
                object.extend(extra.clone());
            }
            servers.entry(entry.name.clone()).or_insert(value);
        }
    };
    let text = match file {
        ".mcp.json" => {
            let mut servers = serde_json::Map::new();
            servers.insert("otterflo".into(), json!({ "type": "stdio", "command": helper, "args": args, "timeout": timeout_ms }));
            plain(&mut servers, json!({ "type": "stdio" }));
            pretty(json!({ "$comment": comment(), "mcpServers": servers }))
        }
        ".codex/config.toml" => {
            let list = |args: &[String]| args.iter().map(|arg| toml_string(arg)).collect::<Vec<_>>().join(", ");
            let mut text = format!("{TOML_MARKER}\n\n[mcp_servers.otterflo]\ncommand = {}\nargs = [{}]\ntool_timeout_sec = {TOOL_TIMEOUT_SECS}\n", toml_string(helper), list(&args));
            for entry in locals {
                text.push_str(&format!("\n[mcp_servers.{}]\ncommand = {}\nargs = [{}]\n", entry.name, toml_string(helper), list(&local_args(entry))));
            }
            text
        }
        ".cursor/mcp.json" | ".kiro/settings/mcp.json" => {
            let mut servers = serde_json::Map::new();
            servers.insert("otterflo".into(), json!({ "command": helper, "args": args }));
            plain(&mut servers, json!({}));
            pretty(json!({ "mcpServers": servers }))
        }
        ".gemini/settings.json" => {
            let mut servers = serde_json::Map::new();
            servers.insert(gemini_server(&pointer.slug), json!({ "command": helper, "args": args, "timeout": timeout_ms }));
            plain(&mut servers, json!({}));
            pretty(json!({ "mcpServers": servers, "context": { "fileName": ["AGENTS.md"] } }))
        }
        "opencode.json" => {
            let mut servers = serde_json::Map::new();
            servers.insert("otterflo".into(), json!({ "type": "local", "command": pointer.command(), "timeout": timeout_ms }));
            for entry in locals {
                let mut command = vec![helper.clone()];
                command.extend(local_args(entry));
                servers.entry(entry.name.clone()).or_insert(json!({ "type": "local", "command": command }));
            }
            pretty(json!({ "$schema": "https://opencode.ai/config.json", "mcp": servers }))
        }
        ".agents/mcp_config.json" => {
            let mut servers = serde_json::Map::new();
            servers.insert("otterflo".into(), json!({ "command": helper, "args": args, "timeoutSeconds": TOOL_TIMEOUT_SECS }));
            plain(&mut servers, json!({}));
            pretty(json!({ "mcpServers": servers }))
        }
        _ => return None,
    };
    Some(text)
}

/// The name an agent's tools are under: `otterflo`, or Gemini CLI's `otterflo-<slug>`.
pub fn server_name(agent: &str, slug: &str) -> String {
    if agent == "gemini-cli" { gemini_server(slug) } else { "otterflo".into() }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HELPER: &str = "/Applications/Otterflo.app/Contents/Helpers/otterflo-mcp";
    const WORKSPACE: &str = "6f1c3d20-0000-4000-8000-000000000001";

    fn pointer(agent: &str) -> Pointer {
        Pointer { helper: HELPER.into(), user_id: "u1".into(), workspace_id: WORKSPACE.into(), agent: agent.into(), slug: "acme".into() }
    }

    fn json_of(file: &str) -> Value {
        let agent = client_agent_of(file).unwrap();
        serde_json::from_str(&content(file, &pointer(agent), &[]).unwrap()).unwrap()
    }

    fn args(agent: &str) -> Value {
        json!(["--user", "u1", "--workspace", WORKSPACE, "--agent", agent])
    }

    #[test]
    fn writes_claude_codes_file_with_the_marker_as_its_comment() {
        let value = json_of(".mcp.json");
        assert_eq!(value["$comment"], "Generated by Otterflo. Don't edit: change it in Otterflo (see the top of AGENTS.md).");
        assert_eq!(value["mcpServers"]["otterflo"], json!({ "type": "stdio", "command": HELPER, "args": args("claude-code"), "timeout": 600000 }));
        assert_eq!(value["mcpServers"].as_object().unwrap().len(), 1, "one server only");
        // No address, client or callback: the helper gets the tokens.
        let text = content(".mcp.json", &pointer("claude-code"), &[]).unwrap();
        for gone in ["\"url\"", "oauth", "clientId", "callbackPort", "/mcp/w/"] {
            assert!(!text.contains(gone), "{gone}");
        }
        // Claude Code refuses Copilot CLI's `tools` key: never written.
        assert!(value["mcpServers"]["otterflo"].get("tools").is_none());
    }

    #[test]
    fn writes_each_agents_own_entry() {
        let codex = content(".codex/config.toml", &pointer("codex"), &[]).unwrap();
        assert!(codex.starts_with(TOML_MARKER));
        let entry = format!("\n\n[mcp_servers.otterflo]\ncommand = \"{HELPER}\"\nargs = [\"--user\", \"u1\", \"--workspace\", \"{WORKSPACE}\", \"--agent\", \"codex\"]\ntool_timeout_sec = 600\n");
        assert!(codex.ends_with(&entry), "{codex}");
        assert!(!codex.contains("oauth"));
        assert_eq!(json_of(".cursor/mcp.json"), json!({ "mcpServers": { "otterflo": { "command": HELPER, "args": args("cursor") } } }));
        let gemini = json_of(".gemini/settings.json");
        assert_eq!(gemini["mcpServers"], json!({ "otterflo-acme": { "command": HELPER, "args": args("gemini-cli"), "timeout": 600000 } }));
        assert_eq!(gemini["context"]["fileName"], json!(["AGENTS.md"]));
        let opencode = json_of("opencode.json");
        assert_eq!(opencode["$schema"], "https://opencode.ai/config.json");
        assert_eq!(opencode["mcp"]["otterflo"], json!({ "type": "local", "command": [HELPER, "--user", "u1", "--workspace", WORKSPACE, "--agent", "opencode"], "timeout": 600000 }));
        assert_eq!(json_of(".agents/mcp_config.json"), json!({ "mcpServers": { "otterflo": { "command": HELPER, "args": args("antigravity"), "timeoutSeconds": 600 } } }));
        assert_eq!(json_of(".kiro/settings/mcp.json"), json!({ "mcpServers": { "otterflo": { "command": HELPER, "args": args("kiro") } } }));
        assert!(content("unknown.json", &pointer("claude-code"), &[]).is_none());
    }

    #[test]
    fn each_local_server_is_one_more_entry_starting_the_helper() {
        let locals = [LocalEntry { name: "acme-crm".into(), server_id: "lm_1".into() }, LocalEntry { name: "notes".into(), server_id: "lm_2".into() }];
        let local = |agent: &str, id: &str| json!(["--user", "u1", "--workspace", WORKSPACE, "--agent", agent, "--local", id]);
        let read = |file: &str| -> Value {
            let agent = client_agent_of(file).unwrap();
            serde_json::from_str(&content(file, &pointer(agent), &locals).unwrap()).unwrap()
        };
        let claude = read(".mcp.json");
        let names: Vec<&String> = claude["mcpServers"].as_object().unwrap().keys().collect();
        assert_eq!(names, ["otterflo", "acme-crm", "notes"]);
        assert_eq!(claude["mcpServers"]["acme-crm"], json!({ "command": HELPER, "args": local("claude-code", "lm_1"), "type": "stdio" }));
        assert_eq!(read(".cursor/mcp.json")["mcpServers"]["notes"], json!({ "command": HELPER, "args": local("cursor", "lm_2") }));
        assert_eq!(read(".kiro/settings/mcp.json")["mcpServers"]["notes"]["args"], local("kiro", "lm_2"));
        assert_eq!(read(".agents/mcp_config.json")["mcpServers"]["acme-crm"]["args"], local("antigravity", "lm_1"));
        assert_eq!(read(".gemini/settings.json")["mcpServers"]["acme-crm"]["args"], local("gemini-cli", "lm_1"));
        let opencode = read("opencode.json");
        assert_eq!(opencode["mcp"]["notes"], json!({ "type": "local", "command": [HELPER, "--user", "u1", "--workspace", WORKSPACE, "--agent", "opencode", "--local", "lm_2"] }));
        let codex = content(".codex/config.toml", &pointer("codex"), &locals).unwrap();
        assert!(
            codex.ends_with(&format!("\n[mcp_servers.notes]\ncommand = \"{HELPER}\"\nargs = [\"--user\", \"u1\", \"--workspace\", \"{WORKSPACE}\", \"--agent\", \"codex\", \"--local\", \"lm_2\"]\n")),
            "{codex}"
        );
        assert!(codex.contains("[mcp_servers.acme-crm]"));
        // Otterflo's own entry is never replaced by a local one of the same name.
        let clash = [LocalEntry { name: "otterflo".into(), server_id: "lm_3".into() }];
        let value: Value = serde_json::from_str(&content(".mcp.json", &pointer("claude-code"), &clash).unwrap()).unwrap();
        assert_eq!(value["mcpServers"]["otterflo"]["args"], args("claude-code"));
    }

    #[test]
    fn a_helper_path_with_spaces_and_quotes_stays_one_value() {
        let odd = Pointer { helper: r#"/Users/alex/Apps/My "Otterflo".app/Contents/Helpers/otterflo-mcp"#.into(), ..pointer("codex") };
        let codex = content(".codex/config.toml", &odd, &[]).unwrap();
        assert!(codex.contains(r#"command = "/Users/alex/Apps/My \"Otterflo\".app/Contents/Helpers/otterflo-mcp""#), "{codex}");
        let value: Value = serde_json::from_str(&content(".mcp.json", &odd, &[]).unwrap()).unwrap();
        assert_eq!(value["mcpServers"]["otterflo"]["command"], odd.helper.as_str());
    }

    #[test]
    fn names_the_file_each_agent_reads_and_who_shares_one() {
        assert_eq!(readers(".mcp.json").map(|entry| entry.agent).collect::<Vec<_>>(), ["claude-code", "github-copilot", "grok-build"]);
        assert!(readers(".mcp.json").all(|entry| entry.client_agent == "claude-code"));
        assert_eq!(client_agent_of(".mcp.json"), Some("claude-code"));
        assert_eq!(client_agent_of(".codex/config.toml"), Some("codex"));
        assert_eq!(find("codex").unwrap().file, ".codex/config.toml");
        assert_eq!(server_name("gemini-cli", "Acme Software"), "otterflo-acme-software");
        assert_eq!(server_name("codex", "acme"), "otterflo");
        assert_eq!(toml_string("a\"b\\c"), "\"a\\\"b\\\\c\"");
    }

    #[test]
    fn no_first_step_is_a_sign_in() {
        for entry in AGENTS {
            let steps = entry.first_steps.to_lowercase();
            assert!(!steps.contains("sign in") && !steps.contains("login") && !steps.contains("auth"), "{}: {}", entry.agent, entry.first_steps);
        }
        assert_eq!(find("claude-code").unwrap().first_steps, "Start claude in {root} and allow otterflo");
    }
}

