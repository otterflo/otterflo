//! The agents' pointer files (contracts/agents-anywhere.md, "The pointer files"): each agent's
//! project file at the root, with one entry, Otterflo's MCP server at the workspace's own
//! address, the client the app made for it and its callback port, and the tool timeout raised to
//! 600 seconds where the file can say. `.mcp.json` serves Claude Code, VS Code and Grok Build, so
//! it is written while any of their switches is on, with one client for the file.

use serde_json::{Value, json};

use super::generated::{MARKER, TOML_MARKER};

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
    /// What to do once its pointer is written, before it is signed in.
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
        first_steps: "Start claude in {root}, allow otterflo, then run /mcp",
    },
    AgentFile {
        agent: "github-copilot",
        name: "VS Code with Copilot",
        file: ".mcp.json",
        client_agent: "claude-code",
        command: "code",
        install_url: "https://code.visualstudio.com/",
        first_steps: "Open {root} in VS Code, trust the otterflo server, then sign in when it asks",
    },
    AgentFile {
        agent: "grok-build",
        name: "Grok Build",
        file: ".mcp.json",
        client_agent: "claude-code",
        command: "grok",
        install_url: "https://docs.x.ai/build",
        first_steps: "Start grok in {root}, then sign in to otterflo when it asks",
    },
    AgentFile {
        agent: "codex",
        name: "Codex",
        file: ".codex/config.toml",
        client_agent: "codex",
        command: "codex",
        install_url: "https://developers.openai.com/codex",
        first_steps: "Trust {root} in Codex, then run codex mcp login otterflo",
    },
    AgentFile {
        agent: "cursor",
        name: "Cursor",
        file: ".cursor/mcp.json",
        client_agent: "cursor",
        command: "cursor",
        install_url: "https://cursor.com/download",
        first_steps: "Open {root} in Cursor, then turn on otterflo in its MCP settings and sign in",
    },
    AgentFile {
        agent: "gemini-cli",
        name: "Gemini CLI",
        file: ".gemini/settings.json",
        client_agent: "gemini-cli",
        command: "gemini",
        install_url: "https://geminicli.com/docs/get-started",
        first_steps: "Start gemini in {root}, then run /mcp auth {server}",
    },
    AgentFile {
        agent: "opencode",
        name: "OpenCode",
        file: "opencode.json",
        client_agent: "opencode",
        command: "opencode",
        install_url: "https://opencode.ai/docs",
        first_steps: "Run opencode mcp auth otterflo in {root}",
    },
    AgentFile {
        agent: "antigravity",
        name: "Antigravity",
        file: ".agents/mcp_config.json",
        client_agent: "antigravity",
        command: "agy",
        install_url: "https://antigravity.google/download",
        first_steps: "Open {root} in Antigravity, then sign in to otterflo when it asks",
    },
    AgentFile {
        agent: "kiro",
        name: "Kiro",
        file: ".kiro/settings/mcp.json",
        client_agent: "kiro",
        command: "kiro",
        install_url: "https://kiro.dev/downloads",
        first_steps: "Open {root} in Kiro, then sign in to otterflo from its MCP panel",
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

/// What a pointer needs: the workspace's MCP address and the file's app-made client.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pointer {
    /// `<API_PUBLIC_URL>/mcp/w/<workspaceId>`.
    pub server_url: String,
    pub client_id: String,
    /// Null for agents whose callback is fixed (Cursor, Antigravity).
    pub callback_port: Option<u16>,
    /// The workspace's slug: Gemini CLI's server is `otterflo-<slug>`.
    pub slug: String,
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

/// The file's text for its agent (or agents), per the contract's table.
pub fn content(file: &str, pointer: &Pointer) -> Option<String> {
    let url = &pointer.server_url;
    let client = &pointer.client_id;
    let port = pointer.callback_port;
    let text = match file {
        ".mcp.json" => {
            let mut oauth = json!({ "clientId": client });
            if let Some(port) = port {
                oauth["callbackPort"] = json!(port);
            }
            pretty(json!({
                "$comment": comment(),
                "mcpServers": { "otterflo": { "type": "http", "url": url, "oauth": oauth, "timeout": TOOL_TIMEOUT_SECS * 1000 } }
            }))
        }
        ".codex/config.toml" => {
            let mut text = format!("{TOML_MARKER}\n\n[mcp_servers.otterflo]\nurl = {}\ntool_timeout_sec = {TOOL_TIMEOUT_SECS}\n\n[mcp_servers.otterflo.oauth]\nclient_id = {}\n", toml_string(url), toml_string(client));
            if let Some(port) = port {
                text.push_str(&format!("callback_port = {port}\n"));
            }
            text
        }
        ".cursor/mcp.json" => pretty(json!({ "mcpServers": { "otterflo": { "url": url, "auth": { "CLIENT_ID": client } } } })),
        ".gemini/settings.json" => {
            let mut oauth = json!({ "clientId": client });
            if let Some(port) = port {
                oauth["redirectUri"] = json!(format!("http://localhost:{port}/oauth/callback"));
            }
            let mut servers = serde_json::Map::new();
            servers.insert(gemini_server(&pointer.slug), json!({ "type": "http", "url": url, "oauth": oauth, "timeout": TOOL_TIMEOUT_SECS * 1000 }));
            pretty(json!({ "mcpServers": servers, "context": { "fileName": ["AGENTS.md"] } }))
        }
        "opencode.json" => {
            let mut oauth = json!({ "clientId": client });
            if let Some(port) = port {
                oauth["callbackPort"] = json!(port);
            }
            pretty(json!({
                "$schema": "https://opencode.ai/config.json",
                "mcp": { "otterflo": { "type": "remote", "url": url, "oauth": oauth, "timeout": TOOL_TIMEOUT_SECS * 1000 } }
            }))
        }
        ".agents/mcp_config.json" => pretty(json!({ "mcpServers": { "otterflo": { "serverUrl": url, "oauth": { "clientId": client }, "timeoutSeconds": TOOL_TIMEOUT_SECS } } })),
        ".kiro/settings/mcp.json" => {
            let mut oauth = json!({ "clientId": client });
            if let Some(port) = port {
                oauth["redirectUri"] = json!(format!("http://127.0.0.1:{port}/oauth/callback"));
            }
            pretty(json!({ "mcpServers": { "otterflo": { "url": url, "oauth": oauth } } }))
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

    fn pointer() -> Pointer {
        Pointer { server_url: server_url("http://api.otterflo.localhost:4300/", "6f1c3d20-0000-4000-8000-000000000001"), client_id: "client-1".into(), callback_port: Some(47312), slug: "acme".into() }
    }

    fn json_of(file: &str) -> Value {
        serde_json::from_str(&content(file, &pointer()).unwrap()).unwrap()
    }

    #[test]
    fn writes_claude_codes_file_with_the_marker_as_its_comment() {
        let value = json_of(".mcp.json");
        assert_eq!(value["$comment"], "Generated by Otterflo. Don't edit: change it in Otterflo (see the top of AGENTS.md).");
        assert_eq!(
            value["mcpServers"]["otterflo"],
            json!({ "type": "http", "url": "http://api.otterflo.localhost:4300/mcp/w/6f1c3d20-0000-4000-8000-000000000001", "oauth": { "clientId": "client-1", "callbackPort": 47312 }, "timeout": 600000 })
        );
        assert_eq!(value["mcpServers"].as_object().unwrap().len(), 1, "one server only");
        // Claude Code refuses Copilot CLI's `tools` key: never written.
        assert!(value["mcpServers"]["otterflo"].get("tools").is_none());
    }

    #[test]
    fn writes_each_agents_own_entry() {
        let codex = content(".codex/config.toml", &pointer()).unwrap();
        assert!(codex.starts_with(TOML_MARKER));
        assert!(codex.contains("[mcp_servers.otterflo]\nurl = \"http://api.otterflo.localhost:4300/mcp/w/6f1c3d20-0000-4000-8000-000000000001\"\ntool_timeout_sec = 600\n"));
        assert!(codex.contains("[mcp_servers.otterflo.oauth]\nclient_id = \"client-1\"\ncallback_port = 47312\n"));
        assert!(!codex.contains("oauth_resource"), "it would send resource twice");
        assert_eq!(json_of(".cursor/mcp.json"), json!({ "mcpServers": { "otterflo": { "url": pointer().server_url, "auth": { "CLIENT_ID": "client-1" } } } }));
        let gemini = json_of(".gemini/settings.json");
        assert_eq!(gemini["mcpServers"]["otterflo-acme"]["oauth"]["redirectUri"], "http://localhost:47312/oauth/callback");
        assert_eq!(gemini["mcpServers"]["otterflo-acme"]["timeout"], 600000);
        assert_eq!(gemini["context"]["fileName"], json!(["AGENTS.md"]));
        let opencode = json_of("opencode.json");
        assert_eq!(opencode["$schema"], "https://opencode.ai/config.json");
        assert_eq!(opencode["mcp"]["otterflo"]["type"], "remote");
        assert_eq!(opencode["mcp"]["otterflo"]["oauth"]["callbackPort"], 47312);
        assert_eq!(json_of(".agents/mcp_config.json")["mcpServers"]["otterflo"]["timeoutSeconds"], 600);
        assert_eq!(json_of(".kiro/settings/mcp.json")["mcpServers"]["otterflo"]["oauth"]["redirectUri"], "http://127.0.0.1:47312/oauth/callback");
        assert!(content("unknown.json", &pointer()).is_none());
    }

    #[test]
    fn names_the_file_each_agent_reads_and_who_shares_one() {
        assert_eq!(readers(".mcp.json").map(|entry| entry.agent).collect::<Vec<_>>(), ["claude-code", "github-copilot", "grok-build"]);
        assert!(readers(".mcp.json").all(|entry| entry.client_agent == "claude-code"));
        assert_eq!(find("codex").unwrap().file, ".codex/config.toml");
        assert_eq!(server_name("gemini-cli", "Acme Software"), "otterflo-acme-software");
        assert_eq!(server_name("codex", "acme"), "otterflo");
        assert_eq!(toml_string("a\"b\\c"), "\"a\\\"b\\\\c\"");
    }
}
