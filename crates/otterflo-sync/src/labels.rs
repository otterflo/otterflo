//! Claude Code's edits, as the app records them from its hook (`contracts/desktop.md`,
//! "Labeling Claude Code's edits"): the engine commits the next change to such a file, within 2
//! minutes of the edit, with a storage token labeled `{ agent: "claude-code", device }`.
//!
//! The labels are JSON, `[{ "domainId", "path", "agent": "claude-code", "at" }]`, with `path`
//! inside the drive (`/Marketing/plan.md`) and `at` in Unix seconds. The engine reads two files:
//!
//! - `<state dir>/agent-edits.json`, the drive's own, which [`record`] writes (the app calls
//!   `record_agent_edit` with the drive's engine folder). Labels used are removed from it.
//! - `agent-edits.json` at the top of the App Group container, every drive's, which the app
//!   writes whole after each edit. The engine finds it from the container's layout
//!   (`<container>/Drives/<domain id>/engine` is the state folder) and takes its drive's
//!   entries. It never writes that file; labels used are remembered in the state instead.
//!
//! A label is used once: one commit after the edits, whichever file it came from.

use std::fs::{File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;

use crate::error::Result;
use crate::state::State;
use crate::token::now_secs;

/// The file's name, in either place.
pub const LABELS_FILE: &str = "agent-edits.json";
/// How long an edit labels the next commit of its file.
pub const LABEL_SECS: i64 = 120;
/// The agents the API labels tokens for (`contracts/desktop.md`, "Agent and device labels"):
/// others are ignored.
const AGENTS: &[&str] = &["claude-code", "codex"];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    domain_id: Option<String>,
    path: String,
    agent: String,
    at: i64,
}

/// Where a drive's labels are.
pub(crate) struct Labels {
    /// `<state dir>/agent-edits.json`.
    own: PathBuf,
    /// The container's file and this drive's domain id, when the state folder is where the
    /// contract puts it.
    shared: Option<(PathBuf, String)>,
}

impl Labels {
    pub fn for_state_dir(state_dir: &Path) -> Self {
        Self {
            own: state_dir.join(LABELS_FILE),
            shared: shared_file(state_dir),
        }
    }

    /// The agent whose edit of the file at `path` (a storage path) labels this commit, if any.
    /// The labels found are used up.
    pub fn take(&self, state: &State, path: &str) -> Result<Option<String>> {
        let now = now_secs();
        let key = path_key(path);
        let fresh = |entry: &Entry| {
            path_key(&entry.path) == key
                && AGENTS.contains(&entry.agent.as_str())
                && now - entry.at <= LABEL_SECS
                && entry.at - now <= 5
        };
        let mut found: Vec<Entry> = Vec::new();

        if let Some((file, domain_id)) = &self.shared {
            for entry in read(file) {
                if entry.domain_id.as_deref() == Some(domain_id.as_str())
                    && fresh(&entry)
                    && !state.label_used(&key, entry.at)?
                {
                    found.push(entry);
                }
            }
        }

        if self.own.exists() {
            let _lock = lock(&self.own)?;
            let entries = read(&self.own);
            let (used, kept): (Vec<Entry>, Vec<Entry>) =
                entries.into_iter().partition(|entry| fresh(entry));
            let kept: Vec<Entry> = kept
                .into_iter()
                .filter(|entry| now - entry.at <= LABEL_SECS)
                .collect();
            if !used.is_empty() {
                write(&self.own, &kept)?;
            }
            found.extend(used.into_iter().filter(|entry| {
                // Already used through the container's file.
                !state.label_used(&key, entry.at).unwrap_or(false)
            }));
        }

        let Some(latest) = found.iter().max_by_key(|entry| entry.at) else {
            return Ok(None);
        };
        let agent = latest.agent.clone();
        for entry in &found {
            state.use_label(&key, entry.at)?;
        }
        Ok(Some(agent))
    }
}

/// Records that `agent` changed the file at `path` (a storage path, `/Marketing/plan.md`) in
/// the drive whose engine state is in `state_dir`.
pub fn record(state_dir: &Path, path: &str, agent: &str) -> Result<()> {
    std::fs::create_dir_all(state_dir)?;
    let file = state_dir.join(LABELS_FILE);
    let _lock = lock(&file)?;
    let now = now_secs();
    let mut entries: Vec<Entry> = read(&file)
        .into_iter()
        .filter(|entry| now - entry.at <= LABEL_SECS)
        .collect();
    entries.push(Entry {
        domain_id: domain_of(state_dir),
        path: normalized_path(path),
        agent: agent.to_string(),
        at: now,
    });
    write(&file, &entries)?;
    Ok(())
}

/// `<container>/agent-edits.json` and the domain id, for a state folder at
/// `<container>/Drives/<domain id>/engine` (`contracts/desktop.md`, "What the app and the
/// extension share").
fn shared_file(state_dir: &Path) -> Option<(PathBuf, String)> {
    let domain_dir = state_dir.parent()?;
    let drives = domain_dir.parent()?;
    if state_dir.file_name()? != "engine" || drives.file_name()? != "Drives" {
        return None;
    }
    let domain_id = domain_dir.file_name()?.to_str()?.to_string();
    Some((drives.parent()?.join(LABELS_FILE), domain_id))
}

fn domain_of(state_dir: &Path) -> Option<String> {
    shared_file(state_dir).map(|(_, domain_id)| domain_id)
}

fn read(file: &Path) -> Vec<Entry> {
    std::fs::read(file)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn write(file: &Path, entries: &[Entry]) -> io::Result<()> {
    let temp = file.with_extension(format!("json.{}", uuid::Uuid::new_v4().simple()));
    std::fs::write(&temp, serde_json::to_vec_pretty(entries)?)?;
    std::fs::rename(&temp, file)
}

/// An exclusive lock beside the file, held while it is read and written.
fn lock(file: &Path) -> io::Result<File> {
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(file.with_extension("lock"))?;
    lock.lock()?;
    Ok(lock)
}

fn normalized_path(path: &str) -> String {
    format!("/{}", path.nfc().collect::<String>().trim_matches('/'))
}

/// Paths compare as names in a folder do: Unicode-normalized, without regard to case.
pub(crate) fn path_key(path: &str) -> String {
    normalized_path(path).to_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dirs(name: &str) -> (PathBuf, PathBuf) {
        let container =
            crate::test_dir().join(format!("labels-{name}-{}", uuid::Uuid::new_v4().simple()));
        let state_dir = container.join("Drives").join("u1.w1").join("engine");
        std::fs::create_dir_all(&state_dir).unwrap();
        (container, state_dir)
    }

    fn put_shared(container: &Path, entries: serde_json::Value) {
        std::fs::write(container.join(LABELS_FILE), entries.to_string()).unwrap();
    }

    #[test]
    fn the_drives_own_labels_are_used_once() {
        let (container, state_dir) = dirs("own");
        let state = State::open(&state_dir).unwrap();
        let labels = Labels::for_state_dir(&state_dir);
        record(&state_dir, "Marketing/Plan.md", "claude-code").unwrap();
        record(&state_dir, "/Marketing/other.md", "claude-code").unwrap();
        assert_eq!(
            labels
                .take(&state, "/marketing/plan.md")
                .unwrap()
                .as_deref(),
            Some("claude-code")
        );
        assert_eq!(labels.take(&state, "/Marketing/Plan.md").unwrap(), None);
        // The other file's label stays in the file.
        let left = read(&state_dir.join(LABELS_FILE));
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].path, "/Marketing/other.md");
        assert_eq!(left[0].domain_id.as_deref(), Some("u1.w1"));
        std::fs::remove_dir_all(container).unwrap();
    }

    #[test]
    fn the_containers_labels_count_for_their_drive_only_and_once() {
        let (container, state_dir) = dirs("shared");
        let state = State::open(&state_dir).unwrap();
        let labels = Labels::for_state_dir(&state_dir);
        let now = now_secs();
        put_shared(
            &container,
            serde_json::json!([
                { "domainId": "u1.w2", "path": "/Sales/deck.md", "agent": "claude-code", "at": now },
                { "domainId": "u1.w1", "path": "/Sales/old.md", "agent": "claude-code", "at": now - 300 },
                { "domainId": "u1.w1", "path": "/Sales/other-agent.md", "agent": "someone-else", "at": now },
                { "domainId": "u1.w1", "path": "/Sales/pricing.md", "agent": "claude-code", "at": now - 10 },
            ]),
        );
        assert_eq!(
            labels.take(&state, "/Sales/deck.md").unwrap(),
            None,
            "another drive's"
        );
        assert_eq!(
            labels.take(&state, "/Sales/old.md").unwrap(),
            None,
            "too old"
        );
        assert_eq!(labels.take(&state, "/Sales/other-agent.md").unwrap(), None);
        assert_eq!(
            labels.take(&state, "/Sales/pricing.md").unwrap().as_deref(),
            Some("claude-code")
        );
        // The app rewrites its file with the same entry: it doesn't count twice.
        assert_eq!(labels.take(&state, "/Sales/pricing.md").unwrap(), None);
        // A new edit of the same file does.
        put_shared(
            &container,
            serde_json::json!([
                { "domainId": "u1.w1", "path": "/Sales/pricing.md", "agent": "claude-code", "at": now - 10 },
                { "domainId": "u1.w1", "path": "/Sales/pricing.md", "agent": "claude-code", "at": now + 1 },
            ]),
        );
        assert_eq!(
            labels.take(&state, "/Sales/pricing.md").unwrap().as_deref(),
            Some("claude-code")
        );
        std::fs::remove_dir_all(container).unwrap();
    }

    #[test]
    fn the_container_is_found_from_the_layout_only() {
        assert_eq!(
            shared_file(Path::new("/g/Drives/u1.w1/engine")),
            Some((PathBuf::from("/g/agent-edits.json"), "u1.w1".to_string()))
        );
        assert_eq!(shared_file(Path::new("/tmp/mirror/.otterflo-sync")), None);
        assert_eq!(shared_file(Path::new("/g/Other/u1.w1/engine")), None);
        assert_eq!(
            path_key("Marketing/Cafe\u{301}.md"),
            "/marketing/caf\u{e9}.md"
        );
    }
}
