//! Connecting a drive to the person's Claude Code (contracts/desktop.md, "Connecting a drive"):
//! `claude mcp add --scope local …` in the drive's folder, so the connection lives in Claude
//! Code's own per-machine settings for that folder, never in a synced file. `claude mcp remove`
//! undoes it. These and `claude --version` are the only ways the app ever runs `claude`.

use std::path::Path;
use std::time::Duration;

use tokio::process::Command;

/// `otterflo-<workspace slug>`: the MCP server's name in Claude Code.
pub fn server_name(slug: &str) -> String {
    let clean: String = slug
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c.to_ascii_lowercase() } else { '-' })
        .collect();
    let clean = clean.trim_matches('-');
    if clean.is_empty() { "otterflo".into() } else { format!("otterflo-{clean}") }
}

/// `<API_URL>/mcp`.
pub fn mcp_url(api_url: &url::Url) -> String {
    api_url.join("/mcp").map(|url| url.to_string()).unwrap_or_else(|_| format!("{api_url}mcp"))
}

/// `claude mcp add --scope local --transport http <name> <url> --header "Authorization: Bearer <key>"`,
/// in the contract's order: `--header` takes several values, so it goes last.
pub fn add_args(name: &str, url: &str, key: &str) -> Vec<String> {
    ["mcp", "add", "--scope", "local", "--transport", "http", name, url, "--header"]
        .into_iter()
        .map(str::to_string)
        .chain([format!("Authorization: Bearer {key}")])
        .collect()
}

pub fn remove_args(name: &str) -> Vec<String> {
    ["mcp", "remove", "--scope", "local", name].into_iter().map(str::to_string).collect()
}

/// Claude Code's answer when the server isn't there: removing it again is fine.
pub fn says_not_found(output: &str) -> bool {
    let lower = output.to_lowercase();
    lower.contains("no mcp server") || lower.contains("not found") || lower.contains("does not exist")
}

/// What went wrong, for the person, with the key taken out of anything Claude Code printed.
pub fn redact(output: &str, key: Option<&str>) -> String {
    let mut text = output.trim().to_string();
    if let Some(key) = key.filter(|key| !key.is_empty()) {
        text = text.replace(key, "ofk_…");
    }
    text.lines().take(6).collect::<Vec<_>>().join("\n")
}

pub struct Run {
    pub ok: bool,
    pub output: String,
}

/// Runs `claude <args>` in `folder` with the login shell's `PATH`, for at most 30 seconds.
pub async fn run(claude: &Path, folder: &Path, path_var: &str, args: &[String]) -> anyhow::Result<Run> {
    let mut command = Command::new(claude);
    command
        .args(args)
        .current_dir(folder)
        .env("PATH", path_var)
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true);
    let output = tokio::time::timeout(Duration::from_secs(30), command.output())
        .await
        .map_err(|_| anyhow::anyhow!("Claude Code took too long to answer."))??;
    let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
    text.push_str(&String::from_utf8_lossy(&output.stderr));
    Ok(Run { ok: output.status.success(), output: text })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_servers_after_the_workspace() {
        assert_eq!(server_name("fernway"), "otterflo-fernway");
        assert_eq!(server_name("Priya's sandbox"), "otterflo-priya-s-sandbox");
        assert_eq!(server_name(""), "otterflo");
    }

    #[test]
    fn builds_the_contract_s_commands() {
        let url = mcp_url(&url::Url::parse("http://api.otterflo.localhost:4300").unwrap());
        assert_eq!(url, "http://api.otterflo.localhost:4300/mcp");
        assert_eq!(
            add_args("otterflo-fernway", &url, "ofk_abc"),
            [
                "mcp", "add", "--scope", "local", "--transport", "http", "otterflo-fernway",
                "http://api.otterflo.localhost:4300/mcp", "--header", "Authorization: Bearer ofk_abc"
            ]
        );
        assert_eq!(remove_args("otterflo-fernway"), ["mcp", "remove", "--scope", "local", "otterflo-fernway"]);
    }

    #[test]
    fn keeps_keys_out_of_messages() {
        assert_eq!(redact("Failed to add ofk_secret123 to config\n", Some("ofk_secret123")), "Failed to add ofk_… to config");
        assert!(says_not_found("No MCP server found with name: otterflo-x"));
        assert!(!says_not_found("Permission denied"));
    }
}
