//! `mac-runs.json` in the app's data folder: which account's workspaces run tasks on this Mac
//! (contracts/desktop.md, "Run my tasks on this Mac"). Never the token: that is in the Keychain.

use std::path::Path;

use serde::{Deserialize, Serialize};

/// D19's "If this Mac sleeps".
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WhenAway {
    /// The waiting run offers "Finish in Otterflo cloud".
    #[default]
    Ask,
    /// It only waits.
    Wait,
}

impl WhenAway {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "ask" => Some(Self::Ask),
            "wait" => Some(Self::Wait),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ask => "ask",
            Self::Wait => "wait",
        }
    }
}

/// One account's workspace that runs tasks on this Mac.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacRecord {
    pub user_id: String,
    pub workspace_id: String,
    /// The Mac's runner id in that workspace.
    pub runner_id: String,
    /// Its name there: this Mac's device name when it was turned on.
    pub name: String,
    #[serde(default)]
    pub when_away: WhenAway,
    /// "Keep this Mac awake for runs" (contracts/run-locations.md, "Keeping a Mac awake").
    #[serde(default)]
    pub keep_awake: crate::power::KeepAwake,
    /// RFC 3339.
    #[serde(default)]
    pub turned_on_at: String,
}

impl MacRecord {
    /// `<userId>.<workspaceId>`: the drive id, and the Keychain account of its token.
    pub fn key(&self) -> String {
        key(&self.user_id, &self.workspace_id)
    }
}

pub fn key(user_id: &str, workspace_id: &str) -> String {
    format!("{user_id}.{workspace_id}")
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Store {
    #[serde(default = "version")]
    pub version: u32,
    #[serde(default)]
    pub macs: Vec<MacRecord>,
}

fn version() -> u32 {
    1
}

impl Store {
    /// The file, or nothing when it is missing or unreadable.
    pub fn load(path: &Path) -> Self {
        std::fs::read(path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or(Self { version: 1, macs: Vec::new() })
    }

    pub fn save(&self, path: &Path) -> anyhow::Result<()> {
        crate::files::write_private(path, &serde_json::to_vec_pretty(self)?)
    }

    pub fn get(&self, key: &str) -> Option<&MacRecord> {
        self.macs.iter().find(|mac| mac.key() == key)
    }

    pub fn get_mut(&mut self, key: &str) -> Option<&mut MacRecord> {
        self.macs.iter_mut().find(|mac| mac.key() == key)
    }

    /// Adds or replaces the record for its account and workspace.
    pub fn put(&mut self, record: MacRecord) {
        let key = record.key();
        match self.get_mut(&key) {
            Some(existing) => *existing = record,
            None => self.macs.push(record),
        }
    }

    pub fn remove(&mut self, key: &str) -> Option<MacRecord> {
        let index = self.macs.iter().position(|mac| mac.key() == key)?;
        Some(self.macs.remove(index))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    fn record(user: &str, ws: &str) -> MacRecord {
        MacRecord {
            user_id: user.into(),
            workspace_id: ws.into(),
            runner_id: format!("runner-{ws}"),
            name: "Alex’s Mac".into(),
            when_away: WhenAway::Ask,
            keep_awake: crate::power::KeepAwake::default(),
            turned_on_at: "2026-11-27T10:00:00Z".into(),
        }
    }

    #[cfg(unix)]
    #[test]
    fn keeps_one_record_per_account_and_workspace_and_never_a_token() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mac-runs.json");
        assert_eq!(Store::load(&path).macs, vec![]);
        let mut store = Store::load(&path);
        store.put(record("u1", "w1"));
        store.put(record("u1", "w2"));
        store.put(MacRecord { when_away: WhenAway::Wait, ..record("u1", "w1") });
        store.save(&path).unwrap();
        let loaded = Store::load(&path);
        assert_eq!(loaded.macs.len(), 2);
        assert_eq!(loaded.get("u1.w1").unwrap().when_away, WhenAway::Wait);
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains("\"whenAway\": \"wait\""));
        assert!(!text.contains("ofrn_"));
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        let mut loaded = loaded;
        assert_eq!(loaded.remove("u1.w1").map(|mac| mac.workspace_id), Some("w1".into()));
        assert!(loaded.get("u1.w1").is_none());
    }

    #[test]
    fn reads_an_old_or_broken_file_as_empty_and_when_away_as_ask() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mac-runs.json");
        std::fs::write(&path, b"not json").unwrap();
        assert!(Store::load(&path).macs.is_empty());
        std::fs::write(&path, br#"{"macs":[{"userId":"u","workspaceId":"w","runnerId":"r","name":"Mac"}]}"#).unwrap();
        let store = Store::load(&path);
        assert_eq!(store.macs[0].when_away, WhenAway::Ask);
        assert_eq!(WhenAway::parse("wait"), Some(WhenAway::Wait));
        assert_eq!(WhenAway::parse("never"), None);
    }
}
