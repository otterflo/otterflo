//! The person's own Claude Code (contracts/desktop.md, "Claude Code"). The app finds it, connects
//! drives to it over MCP, opens it, and labels its edits. It never installs, changes or signs in
//! to it, and never reads its login. It starts work in it only for tasks and chats the person
//! starts themselves and sends to this Mac (src/mac_runs), through its ACP adapter (./account.rs),
//! which the app installs when the person presses Install (./adapter_install.rs).

pub mod account;
pub mod adapter_install;
pub mod detect;
pub mod edits;
pub mod hooks;
pub mod mcp;
pub mod open;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use self::open::OpenApp;

/// One drive connected to Claude Code. The key itself is only in Claude Code's own settings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    pub user_id: String,
    pub workspace_id: String,
    /// The workspace API key's id, so Remove can delete it.
    pub key_id: String,
    /// `otterflo-<slug>`, the MCP server's name in Claude Code.
    pub server: String,
    /// The folder `claude mcp add` ran in.
    pub folder: PathBuf,
    /// RFC 3339.
    pub connected_at: String,
}

/// What the app keeps about Claude Code, in `claude-code.json`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Store {
    /// The app "Open in Claude Code" uses.
    #[serde(default)]
    pub open_with: OpenApp,
    /// By drive id (`<userId>.<workspaceId>`).
    #[serde(default)]
    pub connections: BTreeMap<String, Connection>,
}

impl Store {
    pub fn load(path: &Path) -> Self {
        std::fs::read(path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> anyhow::Result<()> {
        crate::files::write_private(path, &serde_json::to_vec_pretty(self)?)
    }

    /// The connections of one account, for signing it out.
    pub fn of_user(&self, user_id: &str) -> Vec<Connection> {
        self.connections.values().filter(|connection| connection.user_id == user_id).cloned().collect()
    }
}

/// The key's name in Settings › API keys: "Claude Code on Alex's Mac", at most 64 characters.
pub fn key_name(device: &str) -> String {
    format!("Claude Code on {device}").chars().take(64).collect()
}

/// RFC 3339 for now, in UTC, without pulling in a date library.
pub fn now_rfc3339() -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    rfc3339(secs)
}

pub fn rfc3339(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rest = secs % 86_400;
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z", rest / 3600, rest % 3600 / 60, rest % 60)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_are_rfc_3339() {
        assert_eq!(rfc3339(0), "1970-01-01T00:00:00Z");
        assert_eq!(rfc3339(1_795_631_624), "2026-11-25T18:33:44Z");
        assert_eq!(rfc3339(951_782_400), "2000-02-29T00:00:00Z");
    }

    #[test]
    fn key_names_fit() {
        assert_eq!(key_name("Alex's Mac"), "Claude Code on Alex's Mac");
        assert_eq!(key_name(&"x".repeat(80)).chars().count(), 64);
    }

    #[test]
    fn the_store_round_trips() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("claude-code.json");
        let mut store = Store::default();
        store.connections.insert(
            "u1.w1".into(),
            Connection {
                user_id: "u1".into(),
                workspace_id: "w1".into(),
                key_id: "k1".into(),
                server: "otterflo-acme".into(),
                folder: PathBuf::from("/Users/alex/Otterflo/Acme"),
                connected_at: "2026-11-25T09:00:00Z".into(),
            },
        );
        store.save(&path).unwrap();
        assert_eq!(Store::load(&path), store);
        assert_eq!(store.of_user("u1").len(), 1);
        assert!(store.of_user("u2").is_empty());
        assert_eq!(Store::load(&dir.path().join("none.json")).open_with, OpenApp::Terminal);
    }
}
