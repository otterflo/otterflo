//! Sessions on a remote runner (contracts/run-locations.md, "Sessions on a server"): a server
//! keeps a conversation's sandbox between its runs, paused with `docker pause` between them, as
//! server runners do (`sessions.rs`).
//!
//! - [`FileSessionStore`]: the records in `sessions.json` in the runner's data folder (`0600`),
//!   beside `runs.json`, in place of Redis; each session's copy of its folder in
//!   `sessions/<sessionId>.json`. Each change rewrites the file whole, aside first.
//! - [`RunnerSessionsApi`]: a session's state and its storage token for an eviction, with the
//!   runner token (`/v1/runner/sessions/:sessionId/state`, `…/storage-token`): its own sessions
//!   only, the API answers `404` for any other.
//! - Sessions the API ends come as work-poll items (`{ type: "session", session: { id, action:
//!   "end", reason } }`), recorded with [`FileSessionStore::end`]; the next sweep removes their
//!   sandboxes.
//!
//! A runner that starts again keeps its sessions and their paused sandboxes; the runs it was
//! working on still end.

use crate::api::{Api, ApiError, ExpiredApproval, StorageToken};
use crate::protocol::RunContext;
use crate::remote::client::Channel;
use crate::sessions::{SessionRecord, SessionStore, WarmRecord};
use crate::workspace::Snapshot;
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[derive(Default, Serialize, Deserialize)]
struct SessionsFile {
    #[serde(default)]
    records: BTreeMap<String, SessionRecord>,
    /// Sessions the API ended, with when (ms), until the sweep removed them.
    #[serde(default)]
    ended: BTreeMap<String, i64>,
    #[serde(default)]
    warm: BTreeMap<String, WarmRecord>,
}

/// A remote runner's session records, in its data folder.
pub struct FileSessionStore {
    path: PathBuf,
    /// `sessions/`: each session's copy of its folder.
    files_dir: PathBuf,
    state: Mutex<SessionsFile>,
}

/// Writes `bytes` readable by this user only: aside, then in place.
fn write_private(path: &Path, bytes: &[u8]) -> anyhow::Result<()> {
    use std::io::Write;
    let aside = path.with_extension("json.new");
    let _ = std::fs::remove_file(&aside);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&aside)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    std::fs::rename(&aside, path)?;
    Ok(())
}

fn is_session_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

impl FileSessionStore {
    /// Reads `sessions.json` in `data_dir`, or starts an empty one. A file that can't be read is
    /// set aside (`sessions.json.unreadable`), and its sessions' sandboxes are removed by the
    /// sweep for what no record holds.
    pub fn open(data_dir: &Path) -> anyhow::Result<FileSessionStore> {
        let path = data_dir.join("sessions.json");
        let files_dir = data_dir.join("sessions");
        crate::remote::store::private_dir(&files_dir)?;
        let state = match std::fs::read(&path) {
            Ok(bytes) => match serde_json::from_slice::<SessionsFile>(&bytes) {
                Ok(file) => file,
                Err(error) => {
                    let aside = path.with_extension("json.unreadable");
                    tracing::warn!(
                        "The runner's sessions {} can't be read ({error}); set aside as {}",
                        path.display(),
                        aside.display()
                    );
                    let _ = std::fs::rename(&path, &aside);
                    SessionsFile::default()
                }
            },
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => SessionsFile::default(),
            Err(error) => return Err(error.into()),
        };
        Ok(FileSessionStore {
            path,
            files_dir,
            state: Mutex::new(state),
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    fn save(&self, state: &SessionsFile) -> anyhow::Result<()> {
        write_private(&self.path, &serde_json::to_vec_pretty(state)?)
    }

    fn change<T>(&self, change: impl FnOnce(&mut SessionsFile) -> T) -> anyhow::Result<T> {
        let mut state = self.state.lock().unwrap();
        let out = change(&mut state);
        self.save(&state)?;
        Ok(out)
    }

    fn files_path(&self, session_id: &str) -> anyhow::Result<PathBuf> {
        if !is_session_id(session_id) {
            anyhow::bail!("not a session id: {session_id:?}");
        }
        Ok(self.files_dir.join(format!("{session_id}.json")))
    }

    /// The API ended a session (a work-poll item): the sweep removes its sandbox.
    pub fn end(&self, session_id: &str) -> anyhow::Result<()> {
        let now = chrono::Utc::now().timestamp_millis();
        self.change(|state| {
            state.ended.entry(session_id.to_string()).or_insert(now);
        })
    }
}

#[async_trait]
impl SessionStore for FileSessionStore {
    async fn get(&self, key: &str) -> anyhow::Result<Option<SessionRecord>> {
        Ok(self.state.lock().unwrap().records.get(key).cloned())
    }
    async fn put(&self, record: &SessionRecord) -> anyhow::Result<()> {
        self.change(|state| {
            state.records.insert(record.key.clone(), record.clone());
        })
    }
    async fn remove(&self, key: &str, session_id: &str) -> anyhow::Result<bool> {
        self.change(|state| {
            if state
                .records
                .get(key)
                .is_some_and(|record| record.session_id == session_id)
            {
                state.records.remove(key);
                true
            } else {
                false
            }
        })
    }
    async fn list(&self) -> anyhow::Result<Vec<SessionRecord>> {
        Ok(self
            .state
            .lock()
            .unwrap()
            .records
            .values()
            .cloned()
            .collect())
    }
    async fn files(&self, session_id: &str) -> anyhow::Result<Option<Snapshot>> {
        let path = self.files_path(session_id)?;
        match std::fs::read(&path) {
            Ok(bytes) => Ok(serde_json::from_slice(&bytes).ok()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error.into()),
        }
    }
    async fn put_files(
        &self,
        session_id: &str,
        snapshot: &Snapshot,
        _ttl: Duration,
    ) -> anyhow::Result<()> {
        write_private(
            &self.files_path(session_id)?,
            &serde_json::to_vec(snapshot)?,
        )
    }
    async fn drop_files(&self, session_id: &str) -> anyhow::Result<()> {
        match std::fs::remove_file(self.files_path(session_id)?) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error.into()),
        }
    }
    async fn ended(&self) -> anyhow::Result<HashMap<String, i64>> {
        Ok(self
            .state
            .lock()
            .unwrap()
            .ended
            .iter()
            .map(|(id, at)| (id.clone(), *at))
            .collect())
    }
    async fn is_ended(&self, session_id: &str) -> anyhow::Result<bool> {
        Ok(self.state.lock().unwrap().ended.contains_key(session_id))
    }
    async fn forget_ended(&self, session_id: &str) -> anyhow::Result<()> {
        self.change(|state| {
            state.ended.remove(session_id);
        })
    }
    async fn forget_ended_before(&self, ms: i64) -> anyhow::Result<()> {
        self.change(|state| state.ended.retain(|_, at| *at >= ms))
    }
    async fn add_warm(&self, record: &WarmRecord) -> anyhow::Result<()> {
        self.change(|state| {
            state.warm.insert(record.sandbox_id.clone(), record.clone());
        })
    }
    async fn list_warm(&self) -> anyhow::Result<Vec<WarmRecord>> {
        Ok(self.state.lock().unwrap().warm.values().cloned().collect())
    }
    async fn take_warm(&self, sandbox_id: &str) -> anyhow::Result<bool> {
        self.change(|state| state.warm.remove(sandbox_id).is_some())
    }
}

/// The session calls a remote runner makes with its runner token. Runs' calls go with their
/// leases (`RemoteRuns`); these are never asked for a run.
pub struct RunnerSessionsApi {
    pub channel: Arc<Channel>,
}

fn not_for_runs() -> ApiError {
    ApiError {
        status: 501,
        message: "The runner token opens no run.".into(),
    }
}

#[async_trait]
impl Api for RunnerSessionsApi {
    async fn context(&self, _run_id: &str) -> Result<RunContext, ApiError> {
        Err(not_for_runs())
    }
    async fn storage_token(&self, _run_id: &str) -> Result<StorageToken, ApiError> {
        Err(not_for_runs())
    }
    async fn expire_approval(
        &self,
        _run_id: &str,
        _approval_id: &str,
    ) -> Result<ExpiredApproval, ApiError> {
        Err(not_for_runs())
    }
    async fn session_state(
        &self,
        session_id: &str,
        state: &str,
        sandbox_id: Option<&str>,
        reason: Option<&str>,
    ) -> Result<(), ApiError> {
        self.channel
            .session_state(session_id, state, sandbox_id, reason)
            .await
    }
    async fn session_storage_token(&self, session_id: &str) -> Result<StorageToken, ApiError> {
        self.channel.session_storage_token(session_id).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sessions::SessionState;

    fn dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("otterflo-sessions-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn record(key: &str, session: &str) -> SessionRecord {
        SessionRecord {
            key: key.into(),
            session_id: session.into(),
            owner: "remote-r1".into(),
            provider: "docker".into(),
            sandbox_id: "otterflo-sandbox-1".into(),
            label: session.into(),
            image: "otterflo-sandbox:claude-code-0.109.1".into(),
            network: "internal".into(),
            workdir: "/workspace".into(),
            folder: Some("/Marketing".into()),
            state: SessionState::Paused,
            created_at: 1,
            last_used_at: 2,
            agent_session: Some("acp-1".into()),
            run_id: None,
            memory_bytes: None,
            storage_url: None,
            view: false,
            waiting_until: None,
            view_scope: Vec::new(),
        }
    }

    #[tokio::test]
    async fn keeps_sessions_in_a_private_file_across_a_restart() {
        let dir = dir("restart");
        let store = FileSessionStore::open(&dir).unwrap();
        store.put(&record("chat:c1", "s1")).await.unwrap();
        store.put(&record("task:t1", "s2")).await.unwrap();
        let snapshot = Snapshot {
            folder: "/Marketing".into(),
            workdir: "/workspace".into(),
            ..Default::default()
        };
        store
            .put_files("s1", &snapshot, Duration::from_secs(60))
            .await
            .unwrap();
        store.end("s2").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(store.path()), 0o600);
            assert_eq!(mode(&dir.join("sessions")), 0o700);
            assert_eq!(mode(&dir.join("sessions/s1.json")), 0o600);
        }
        // The runner starts again.
        let store = FileSessionStore::open(&dir).unwrap();
        assert_eq!(
            store.get("chat:c1").await.unwrap(),
            Some(record("chat:c1", "s1"))
        );
        assert_eq!(store.list().await.unwrap().len(), 2);
        assert_eq!(
            store.files("s1").await.unwrap().unwrap().folder,
            "/Marketing"
        );
        assert!(store.is_ended("s2").await.unwrap());
        // Removed only while it is still that session's.
        assert!(!store.remove("chat:c1", "s9").await.unwrap());
        assert!(store.remove("chat:c1", "s1").await.unwrap());
        store.drop_files("s1").await.unwrap();
        store.drop_files("s1").await.unwrap();
        assert!(store.files("s1").await.unwrap().is_none());
        store.forget_ended("s2").await.unwrap();
        assert!(store.ended().await.unwrap().is_empty());
        // A path that leaves the folder is never a session's.
        assert!(store.files("../runs").await.is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn sets_aside_a_file_it_cant_read() {
        let dir = dir("unreadable");
        std::fs::write(dir.join("sessions.json"), b"{ not json").unwrap();
        let store = FileSessionStore::open(&dir).unwrap();
        assert!(store.list().await.unwrap().is_empty());
        assert!(dir.join("sessions.json.unreadable").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
