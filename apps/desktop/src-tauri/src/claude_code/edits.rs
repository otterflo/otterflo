//! Claude Code's edits in the drives, as the hook reports them (src/bin/otterflo-hook.rs), and the
//! edits of a run on this Mac, labeled for its agent (Claude Code or Codex).
//!
//! - "Changes from this Mac" (D14) lists today's, per file.
//! - The sync engine commits the next change to an edited file within 2 minutes with a storage
//!   token labeled for Claude Code (contracts/desktop.md, "Labeling Claude Code's edits"). It
//!   reads `agent-edits.json`: the edits of the last 2 minutes, by drive and path inside it.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// How long an edit labels the next upload of its file.
pub const LABEL_FOR_SECS: u64 = 120;
/// How long the log keeps edits: "Today" in D14 never needs more.
const KEEP_SECS: u64 = 24 * 3600;
const MAX_ENTRIES: usize = 5000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// `<userId>.<workspaceId>`.
    pub drive_id: String,
    /// Inside the drive, from its root: `/Marketing/launch-plan.md`.
    pub path: String,
    pub tool: String,
    #[serde(default)]
    pub session: Option<String>,
    /// Whose edit: `claude-code` (the hook's, and older logs'), or `codex`.
    #[serde(default = "claude_code")]
    pub agent: String,
    /// Unix seconds.
    pub at: u64,
}

fn claude_code() -> String {
    LABEL_AGENTS[0].to_string()
}

/// The agents the API labels storage tokens for (contracts/desktop.md, "Agent and device labels").
pub const LABEL_AGENTS: [&str; 2] = ["claude-code", "codex"];

/// An edit's agent, as the engine is told it: one the API labels for, else Claude Code.
pub fn label_agent(agent: Option<&str>) -> &'static str {
    agent.and_then(|agent| LABEL_AGENTS.iter().find(|known| **known == agent)).copied().unwrap_or(LABEL_AGENTS[0])
}

/// One file's edits, for D14.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEdits {
    pub path: String,
    pub changes: u32,
    /// RFC 3339.
    pub last_at: String,
    /// The first edit of this file in the log was a `Write` of a file not seen before.
    pub new_file: bool,
}

/// What the engine reads: one label per recent edit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Label {
    pub domain_id: String,
    pub path: String,
    pub agent: &'static str,
    /// Unix seconds; the label holds until `at + 120`.
    pub at: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Log {
    pub entries: Vec<Entry>,
}

impl Log {
    pub fn load(path: &Path) -> Self {
        std::fs::read(path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> anyhow::Result<()> {
        crate::files::write_private(path, &serde_json::to_vec(self)?)
    }

    pub fn record(&mut self, entry: Entry) {
        let now = entry.at;
        self.entries.retain(|old| now.saturating_sub(old.at) < KEEP_SECS);
        self.entries.push(entry);
        let extra = self.entries.len().saturating_sub(MAX_ENTRIES);
        self.entries.drain(..extra);
    }

    /// A drive's edited files since `since` (Unix seconds), most recent first.
    pub fn files(&self, drive_id: &str, since: u64) -> Vec<FileEdits> {
        let mut files: Vec<(String, u32, u64, bool)> = Vec::new();
        for entry in self.entries.iter().filter(|entry| entry.drive_id == drive_id && entry.at >= since) {
            match files.iter_mut().find(|file| file.0 == entry.path) {
                Some(file) => {
                    file.1 += 1;
                    file.2 = file.2.max(entry.at);
                }
                None => files.push((entry.path.clone(), 1, entry.at, entry.tool == "Write")),
            }
        }
        files.sort_by(|a, b| b.2.cmp(&a.2).then_with(|| a.0.cmp(&b.0)));
        files
            .into_iter()
            .map(|(path, changes, last, new_file)| FileEdits { path, changes, last_at: super::rfc3339(last), new_file })
            .collect()
    }

    /// The labels the engine still needs at `now`.
    pub fn labels(&self, now: u64) -> Vec<Label> {
        self.entries
            .iter()
            .filter(|entry| now.saturating_sub(entry.at) <= LABEL_FOR_SECS)
            .map(|entry| Label { domain_id: entry.drive_id.clone(), path: entry.path.clone(), agent: label_agent(Some(&entry.agent)), at: entry.at })
            .collect()
    }
}

/// The drive an edited file is in, and its path inside it: `(drive id, "/Marketing/plan.md")`.
/// `roots` holds each drive's folders (the `~/Otterflo` link and where it points).
pub fn locate(path: &Path, roots: &[(String, PathBuf)]) -> Option<(String, String)> {
    roots
        .iter()
        .filter(|(_, root)| path != root && path.starts_with(root))
        // The longest root wins, should one drive's folder hold another's link.
        .max_by_key(|(_, root)| root.as_os_str().len())
        .map(|(id, root)| {
            let inside = path.strip_prefix(root).expect("checked");
            (id.clone(), format!("/{}", inside.display()))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(drive: &str, path: &str, tool: &str, at: u64) -> Entry {
        Entry { drive_id: drive.into(), path: path.into(), tool: tool.into(), session: None, agent: "claude-code".into(), at }
    }

    #[test]
    fn groups_today_s_edits_by_file() {
        let mut log = Log::default();
        log.record(entry("d1", "/Marketing/launch-plan.md", "Edit", 1000));
        log.record(entry("d1", "/Marketing/launch-emails.md", "Write", 1100));
        log.record(entry("d1", "/Marketing/launch-plan.md", "Edit", 1200));
        log.record(entry("d2", "/Other.md", "Edit", 1300));
        log.record(entry("d1", "/Marketing/launch-plan.md", "MultiEdit", 1250));
        let files = log.files("d1", 0);
        assert_eq!(files.len(), 2);
        assert_eq!(files[0].path, "/Marketing/launch-plan.md");
        assert_eq!(files[0].changes, 3);
        assert!(!files[0].new_file);
        assert_eq!(files[1].path, "/Marketing/launch-emails.md");
        assert!(files[1].new_file);
        assert!(log.files("d1", 1201).iter().all(|file| file.path != "/Marketing/launch-emails.md"));
    }

    #[test]
    fn keeps_a_day_and_labels_two_minutes() {
        let mut log = Log::default();
        log.record(entry("d1", "/a.md", "Edit", 10));
        log.record(entry("d1", "/b.md", "Edit", 10 + KEEP_SECS));
        assert_eq!(log.entries.len(), 1, "the day-old edit is gone");
        let now = 10 + KEEP_SECS + 60;
        assert_eq!(log.labels(now).len(), 1);
        assert_eq!(log.labels(now + LABEL_FOR_SECS).len(), 0);
        assert_eq!(log.labels(now)[0].agent, "claude-code");
    }

    #[test]
    fn labels_a_codex_runs_edit_as_codexs_and_an_older_log_as_claude_codes() {
        let mut log = Log::default();
        log.record(Entry { agent: "codex".into(), ..entry("d1", "/a.md", "Edit", 100) });
        assert_eq!(log.labels(110)[0].agent, "codex");
        let old: Entry = serde_json::from_str(r#"{"driveId":"d1","path":"/b.md","tool":"Edit","at":5}"#).unwrap();
        assert_eq!(old.agent, "claude-code");
        assert_eq!((label_agent(Some("codex")), label_agent(Some("opencode")), label_agent(None)), ("codex", "claude-code", "claude-code"));
    }

    #[test]
    fn finds_the_drive_of_a_path() {
        let roots = vec![
            ("d1".to_string(), PathBuf::from("/Users/alex/Otterflo/Acme")),
            ("d1".to_string(), PathBuf::from("/Users/alex/Library/CloudStorage/Otterflo-Acme")),
            ("d2".to_string(), PathBuf::from("/Users/alex/Otterflo/Kestrel")),
        ];
        assert_eq!(
            locate(Path::new("/Users/alex/Otterflo/Acme/Marketing/plan.md"), &roots),
            Some(("d1".into(), "/Marketing/plan.md".into()))
        );
        assert_eq!(
            locate(Path::new("/Users/alex/Library/CloudStorage/Otterflo-Acme/a.md"), &roots),
            Some(("d1".into(), "/a.md".into()))
        );
        assert_eq!(locate(Path::new("/Users/alex/Otterflo/Acme"), &roots), None);
        assert_eq!(locate(Path::new("/tmp/x.md"), &roots), None);
    }
}
