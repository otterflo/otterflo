//! Upgrading a folder (contracts/agents-anywhere.md, "Upgrading a folder"): the key-based Claude
//! Code connection the app made before agents signed in (`claude mcp add --scope local …
//! otterflo-<slug>` with a workspace API key) is removed with `claude mcp remove`, its key deleted,
//! and Claude Code's switch turned on with OAuth instead. The person's own root files moved aside
//! (generated.rs) can become their personal instructions ("Add to my instructions"). The same
//! `claude mcp add` and `remove` keep a drive clone's entry, which starts `otterflo-mcp`
//! (local_mcp.rs).

use std::path::Path;
use std::time::Duration;

use tokio::process::Command;

/// What the Agents card says once the key connection is replaced.
pub const UPGRADED: &str = "Claude Code now reaches Otterflo through this app: nothing to sign in to.";

/// The person's instructions may be at most this long (contracts/agents-anywhere.md, "AGENTS.md").
pub const PERSONAL_LIMIT: usize = 4_000;

pub fn remove_args(name: &str) -> Vec<String> {
    ["mcp", "remove", "--scope", "local", name].into_iter().map(str::to_string).collect()
}

/// Claude Code's answer when the server isn't there: removing it again is fine.
pub fn says_not_found(output: &str) -> bool {
    let lower = output.to_lowercase();
    lower.contains("no mcp server") || lower.contains("not found") || lower.contains("does not exist")
}

/// What Claude Code printed, short, with anything that looks like a key taken out.
pub fn redact(output: &str) -> String {
    output
        .trim()
        .lines()
        .take(6)
        .map(|line| line.split_whitespace().map(|word| if word.contains("ofk_") { "ofk_…" } else { word }).collect::<Vec<_>>().join(" "))
        .collect::<Vec<_>>()
        .join("\n")
}

/// `claude mcp add --scope local <server> -- <otterflo-mcp> --user … --workspace … --agent …`: the
/// entry for one folder, starting the helper over stdio (local_mcp.rs).
pub fn add_args(name: &str, command: &[String]) -> Vec<String> {
    let mut args: Vec<String> = ["mcp", "add", "--scope", "local", name, "--"].into_iter().map(str::to_string).collect();
    args.extend(command.iter().cloned());
    args
}

/// Claude Code's answer when the server is there already: adding it again is fine.
pub fn says_exists(output: &str) -> bool {
    output.to_lowercase().contains("already exists")
}

/// Runs `claude <args>` in `folder`, with the login shell's `PATH`, for at most 30 seconds: whether
/// it succeeded, and what it printed.
async fn run_claude(claude: &Path, folder: &Path, path_var: &str, args: Vec<String>) -> anyhow::Result<(bool, String)> {
    let mut command = Command::new(claude);
    command.args(args).current_dir(folder).env("PATH", path_var).stdin(std::process::Stdio::null()).kill_on_drop(true);
    let output = tokio::time::timeout(Duration::from_secs(30), command.output())
        .await
        .map_err(|_| anyhow::anyhow!("Claude Code took too long to answer."))??;
    let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
    text.push_str(&String::from_utf8_lossy(&output.stderr));
    Ok((output.status.success(), text))
}

/// `claude mcp remove --scope local <server>` in `folder`, with the login shell's `PATH`, for at
/// most 30 seconds. Ok when it went, or was gone already.
pub async fn remove_key_connection(claude: &Path, folder: &Path, path_var: &str, server: &str) -> anyhow::Result<()> {
    let (ok, text) = run_claude(claude, folder, path_var, remove_args(server)).await?;
    if ok || says_not_found(&text) {
        return Ok(());
    }
    anyhow::bail!("Claude Code couldn't remove the old connection: {}", redact(&text))
}

/// `claude mcp add --scope local …` in `folder`, the same way. Ok when it is there.
pub async fn add_local_server(claude: &Path, folder: &Path, path_var: &str, name: &str, command: &[String]) -> anyhow::Result<()> {
    let (ok, text) = run_claude(claude, folder, path_var, add_args(name, command)).await?;
    if ok || says_exists(&text) {
        return Ok(());
    }
    anyhow::bail!("Claude Code couldn't add Otterflo for {}: {}", folder.display(), redact(&text))
}

/// The person's instructions with their old root file's text added at the end, within the
/// limit; an error in words when it doesn't fit.
pub fn with_old_file(current: &str, old: &str, name: &str) -> Result<String, String> {
    let old = old.lines().skip_while(|line| line.starts_with("<!--")).collect::<Vec<_>>().join("\n");
    let old = old.trim();
    if old.is_empty() {
        return Err(format!("Your old {name} is empty: nothing to add."));
    }
    let joined = if current.trim().is_empty() { old.to_string() } else { format!("{}\n\n{old}", current.trim_end()) };
    if joined.chars().count() > PERSONAL_LIMIT {
        return Err(format!(
            "Your instructions can be at most {PERSONAL_LIMIT} characters, and your old {name} would make them longer. Copy what matters from .otterflo/your-files/{name} in Settings › Agents."
        ));
    }
    Ok(joined)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removes_the_old_connection_by_name_and_keeps_keys_out_of_messages() {
        assert_eq!(remove_args("otterflo-acme"), ["mcp", "remove", "--scope", "local", "otterflo-acme"]);
        assert!(says_not_found("No MCP server found with name: otterflo-acme"));
        assert!(!says_not_found("Permission denied"));
        assert_eq!(redact("Failed with ofk_secret123 in it\n"), "Failed with ofk_… in it");
    }

    #[test]
    fn adds_the_helpers_entry_for_one_folder() {
        let helper = "/Applications/Otterflo.app/Contents/Helpers/otterflo-mcp";
        let command: Vec<String> = [helper, "--user", "u1", "--workspace", "w1", "--agent", "claude-code"].map(str::to_string).to_vec();
        assert_eq!(add_args("otterflo", &command), ["mcp", "add", "--scope", "local", "otterflo", "--", helper, "--user", "u1", "--workspace", "w1", "--agent", "claude-code"]);
        assert!(says_exists("MCP server otterflo-acme already exists in local config"));
        assert!(!says_exists("Permission denied"));
    }

    #[test]
    fn adds_an_old_file_to_the_persons_instructions_within_their_limit() {
        assert_eq!(with_old_file("", "# Mine\n\nShort answers.\n", "AGENTS.md").unwrap(), "# Mine\n\nShort answers.");
        assert_eq!(with_old_file("Be brief.\n", "Use tabs.", "AGENTS.md").unwrap(), "Be brief.\n\nUse tabs.");
        assert!(with_old_file("", "\n\n", "AGENTS.md").unwrap_err().contains("empty"));
        assert!(with_old_file(&"x".repeat(3_990), "more than ten characters", "AGENTS.md").unwrap_err().contains("at most 4000"));
    }
}
