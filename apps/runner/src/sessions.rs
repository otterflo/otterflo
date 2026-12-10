//! Sessions (contracts/agent-runs.md, "Sessions"): a sandbox belongs to a chat or a task plus
//! its person, not to one run. The session's runs share its sandbox, which is paused between
//! them, and each later run refreshes the folder's copy instead of copying it in again.
//!
//! Records live in Redis beside the runner's run records: the session's key → its sandbox, its
//! state, when it was last used, and (in a key of its own) the versions it last synced. The
//! runner sweeps them: it pauses idle sandboxes, removes those unused for `SESSION_TTL_HOURS` or
//! ended by the API (`otterflo:sessions:ended`), keeps a warm pool when asked, and on Docker
//! evicts the least recently used paused sandboxes past the paused cap, saving them first.

use crate::api::Api;
use crate::sandbox::{
    CreateOptions, ErrorCode, ExecOptions, Sandbox, SandboxError, SandboxFile, SandboxNetwork,
    SandboxProvider, command,
};
use crate::storage::{StorageClient, StorageError};
use crate::workspace::{
    self, Generated, Snapshot, SnapshotFile, format_bytes, in_git_path, is_inside, relative_to,
    same_path,
};
use async_trait::async_trait;
use futures::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{Mutex as AsyncMutex, OwnedMutexGuard};

/// Session key → record (JSON). Only runners read it.
pub const SESSIONS_KEY: &str = "otterflo:runner:sessions";
/// The versions a session last synced, one key per session id.
pub const SESSION_FILES_PREFIX: &str = "otterflo:runner:session-files:";
/// Warm sandbox id → record (JSON).
pub const WARM_KEY: &str = "otterflo:runner:warm";
/// The sessions the API ended: member the session id, score when (ms since the epoch).
pub const ENDED_KEY: &str = "otterflo:sessions:ended";
/// Label on a session's sandbox: the session id, or a warm sandbox's own id.
pub const SESSION_LABEL: &str = "dev.otterflo.session";
/// How often a runner sweeps its sessions.
pub const SWEEP_EVERY: Duration = Duration::from_secs(10);

/// The run's session, from its context (`session`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionRef {
    pub id: String,
    pub key: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SessionState {
    Resuming,
    Ready,
    Paused,
    Gone,
}

impl SessionState {
    pub fn as_str(self) -> &'static str {
        match self {
            SessionState::Resuming => "resuming",
            SessionState::Ready => "ready",
            SessionState::Paused => "paused",
            SessionState::Gone => "gone",
        }
    }
}

/// A session's sandbox, as the runners keep it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRecord {
    pub key: String,
    pub session_id: String,
    /// The runner that holds it.
    pub owner: String,
    pub provider: String,
    pub sandbox_id: String,
    /// The sandbox's `dev.otterflo.session` label: the session id, or the warm sandbox's own.
    pub label: String,
    pub image: String,
    /// `internal`, `egress` or `none`.
    pub network: String,
    pub workdir: String,
    /// The workspace folder its workdir holds a copy of.
    pub folder: Option<String>,
    pub state: SessionState,
    pub created_at: i64,
    pub last_used_at: i64,
    /// The agent's own ACP session, for `session/load` in the next run.
    #[serde(default)]
    pub agent_session: Option<String>,
    /// The run that last used it.
    #[serde(default)]
    pub run_id: Option<String>,
    /// The memory its sandbox held as it paused, for the paused cap.
    #[serde(default)]
    pub memory_bytes: Option<u64>,
    /// The storage service as the runner reached it for the session's folder, to save an evicted
    /// sandbox.
    #[serde(default)]
    pub storage_url: Option<String>,
    /// Its sandbox mounts the workspace view instead of a copy (`WORKSPACE_VIEW=fuse`,
    /// contracts/workspace-view.md, "Runs").
    #[serde(default)]
    pub view: bool,
    /// Its run is a lead waiting for the agents it started (contracts/agent-swarms.md, "Waiting
    /// and waking"): the session doesn't expire before this (ms since the epoch), though it
    /// pauses and may be evicted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub waiting_until: Option<i64>,
    /// The `write` paths its view's daemon was mounted with: a helper's. Empty: the run's folder.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub view_scope: Vec<String>,
}

impl SessionRecord {
    /// Evicted (the paused cap): the session lasts, without a sandbox until its next run.
    pub fn evicted(&self) -> bool {
        self.sandbox_id.is_empty()
    }
}

/// A paused, empty sandbox kept ready for a new session (`SESSION_WARM_POOL`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WarmRecord {
    pub sandbox_id: String,
    pub owner: String,
    pub image: String,
    pub harness: String,
    pub network: String,
    pub workdir: String,
    pub label: String,
    pub created_at: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SessionSettings {
    /// A sandbox with no run for this long is paused (`SESSION_IDLE_SECONDS`).
    pub idle: Duration,
    /// A session unused for this long ends (`SESSION_TTL_HOURS`).
    pub ttl: Duration,
    /// Paused, empty sandboxes kept per agent image (`SESSION_WARM_POOL`).
    pub warm_pool: usize,
    /// Most paused sandboxes this runner keeps (`SESSION_MAX_PAUSED`). 0: no limit.
    pub max_paused: usize,
    /// Most memory its paused sandboxes hold together, in MiB (`SESSION_PAUSED_MEMORY_MB`).
    /// 0: no limit.
    pub paused_memory_mb: u64,
}

pub const DEFAULT_SETTINGS: SessionSettings = SessionSettings {
    idle: Duration::from_secs(120),
    ttl: Duration::from_secs(24 * 3600),
    warm_pool: 0,
    max_paused: 20,
    paused_memory_mb: 0,
};

impl Default for SessionSettings {
    fn default() -> Self {
        DEFAULT_SETTINGS
    }
}

pub fn network_name(network: SandboxNetwork) -> &'static str {
    match network {
        SandboxNetwork::None => "none",
        SandboxNetwork::Internal => "internal",
        SandboxNetwork::Egress => "egress",
    }
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn millis(duration: Duration) -> i64 {
    duration.as_millis().min(i64::MAX as u128) as i64
}

// --- Where records are kept ----------------------------------------------------------------------

#[async_trait]
pub trait SessionStore: Send + Sync {
    async fn get(&self, key: &str) -> anyhow::Result<Option<SessionRecord>>;
    async fn put(&self, record: &SessionRecord) -> anyhow::Result<()>;
    /// Removes a key's record while it is still that session's. True when it did.
    async fn remove(&self, key: &str, session_id: &str) -> anyhow::Result<bool>;
    async fn list(&self) -> anyhow::Result<Vec<SessionRecord>>;
    async fn files(&self, session_id: &str) -> anyhow::Result<Option<Snapshot>>;
    async fn put_files(
        &self,
        session_id: &str,
        snapshot: &Snapshot,
        ttl: Duration,
    ) -> anyhow::Result<()>;
    async fn drop_files(&self, session_id: &str) -> anyhow::Result<()>;
    /// The sessions the API ended, with when.
    async fn ended(&self) -> anyhow::Result<HashMap<String, i64>>;
    async fn is_ended(&self, session_id: &str) -> anyhow::Result<bool>;
    async fn forget_ended(&self, session_id: &str) -> anyhow::Result<()>;
    /// Forgets ended sessions from before `ms`, which no runner held.
    async fn forget_ended_before(&self, ms: i64) -> anyhow::Result<()>;
    async fn add_warm(&self, record: &WarmRecord) -> anyhow::Result<()>;
    async fn list_warm(&self) -> anyhow::Result<Vec<WarmRecord>>;
    /// Takes a warm sandbox out of the pool. True for the one caller that took it.
    async fn take_warm(&self, sandbox_id: &str) -> anyhow::Result<bool>;
}

pub struct RedisSessionStore {
    redis: redis::aio::ConnectionManager,
}

impl RedisSessionStore {
    pub fn new(redis: redis::aio::ConnectionManager) -> Self {
        Self { redis }
    }
}

/// Deletes a hash field only while its JSON names the session.
const REMOVE_IF_SESSION: &str = r#"
local value = redis.call('HGET', KEYS[1], ARGV[1])
if not value then return 0 end
local ok, record = pcall(cjson.decode, value)
if ok and record['sessionId'] == ARGV[2] then
  return redis.call('HDEL', KEYS[1], ARGV[1])
end
return 0
"#;

#[async_trait]
impl SessionStore for RedisSessionStore {
    async fn get(&self, key: &str) -> anyhow::Result<Option<SessionRecord>> {
        let mut redis = self.redis.clone();
        let value: Option<String> = redis::cmd("HGET")
            .arg(SESSIONS_KEY)
            .arg(key)
            .query_async(&mut redis)
            .await?;
        Ok(value.and_then(|value| serde_json::from_str(&value).ok()))
    }

    async fn put(&self, record: &SessionRecord) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        let _: i64 = redis::cmd("HSET")
            .arg(SESSIONS_KEY)
            .arg(&record.key)
            .arg(serde_json::to_string(record)?)
            .query_async(&mut redis)
            .await?;
        Ok(())
    }

    async fn remove(&self, key: &str, session_id: &str) -> anyhow::Result<bool> {
        let mut redis = self.redis.clone();
        let removed: i64 = redis::cmd("EVAL")
            .arg(REMOVE_IF_SESSION)
            .arg(1)
            .arg(SESSIONS_KEY)
            .arg(key)
            .arg(session_id)
            .query_async(&mut redis)
            .await?;
        Ok(removed == 1)
    }

    async fn list(&self) -> anyhow::Result<Vec<SessionRecord>> {
        let mut redis = self.redis.clone();
        let all: HashMap<String, String> = redis::cmd("HGETALL")
            .arg(SESSIONS_KEY)
            .query_async(&mut redis)
            .await?;
        Ok(all
            .values()
            .filter_map(|value| serde_json::from_str(value).ok())
            .collect())
    }

    async fn files(&self, session_id: &str) -> anyhow::Result<Option<Snapshot>> {
        let mut redis = self.redis.clone();
        let value: Option<String> = redis::cmd("GET")
            .arg(format!("{SESSION_FILES_PREFIX}{session_id}"))
            .query_async(&mut redis)
            .await?;
        Ok(value.and_then(|value| serde_json::from_str(&value).ok()))
    }

    async fn put_files(
        &self,
        session_id: &str,
        snapshot: &Snapshot,
        ttl: Duration,
    ) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        // A day past the session's own end, in case no sweep removes it.
        let seconds = ttl.as_secs().saturating_add(24 * 3600).max(60);
        let _: String = redis::cmd("SET")
            .arg(format!("{SESSION_FILES_PREFIX}{session_id}"))
            .arg(serde_json::to_string(snapshot)?)
            .arg("EX")
            .arg(seconds)
            .query_async(&mut redis)
            .await?;
        Ok(())
    }

    async fn drop_files(&self, session_id: &str) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        let _: i64 = redis::cmd("DEL")
            .arg(format!("{SESSION_FILES_PREFIX}{session_id}"))
            .query_async(&mut redis)
            .await?;
        Ok(())
    }

    async fn ended(&self) -> anyhow::Result<HashMap<String, i64>> {
        let mut redis = self.redis.clone();
        let all: Vec<(String, f64)> = redis::cmd("ZRANGE")
            .arg(ENDED_KEY)
            .arg(0)
            .arg(-1)
            .arg("WITHSCORES")
            .query_async(&mut redis)
            .await?;
        Ok(all.into_iter().map(|(id, at)| (id, at as i64)).collect())
    }

    async fn is_ended(&self, session_id: &str) -> anyhow::Result<bool> {
        let mut redis = self.redis.clone();
        let score: Option<f64> = redis::cmd("ZSCORE")
            .arg(ENDED_KEY)
            .arg(session_id)
            .query_async(&mut redis)
            .await?;
        Ok(score.is_some())
    }

    async fn forget_ended(&self, session_id: &str) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        let _: i64 = redis::cmd("ZREM")
            .arg(ENDED_KEY)
            .arg(session_id)
            .query_async(&mut redis)
            .await?;
        Ok(())
    }

    async fn forget_ended_before(&self, ms: i64) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        let _: i64 = redis::cmd("ZREMRANGEBYSCORE")
            .arg(ENDED_KEY)
            .arg("-inf")
            .arg(format!("({ms}"))
            .query_async(&mut redis)
            .await?;
        Ok(())
    }

    async fn add_warm(&self, record: &WarmRecord) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        let _: i64 = redis::cmd("HSET")
            .arg(WARM_KEY)
            .arg(&record.sandbox_id)
            .arg(serde_json::to_string(record)?)
            .query_async(&mut redis)
            .await?;
        Ok(())
    }

    async fn list_warm(&self) -> anyhow::Result<Vec<WarmRecord>> {
        let mut redis = self.redis.clone();
        let all: HashMap<String, String> = redis::cmd("HGETALL")
            .arg(WARM_KEY)
            .query_async(&mut redis)
            .await?;
        Ok(all
            .values()
            .filter_map(|value| serde_json::from_str(value).ok())
            .collect())
    }

    async fn take_warm(&self, sandbox_id: &str) -> anyhow::Result<bool> {
        let mut redis = self.redis.clone();
        let removed: i64 = redis::cmd("HDEL")
            .arg(WARM_KEY)
            .arg(sandbox_id)
            .query_async(&mut redis)
            .await?;
        Ok(removed == 1)
    }
}

/// Records kept in memory, for tests.
#[derive(Default)]
pub struct MemorySessionStore {
    pub records: Mutex<HashMap<String, SessionRecord>>,
    pub files: Mutex<HashMap<String, Snapshot>>,
    pub ended: Mutex<HashMap<String, i64>>,
    pub warm: Mutex<HashMap<String, WarmRecord>>,
}

#[async_trait]
impl SessionStore for MemorySessionStore {
    async fn get(&self, key: &str) -> anyhow::Result<Option<SessionRecord>> {
        Ok(self.records.lock().unwrap().get(key).cloned())
    }
    async fn put(&self, record: &SessionRecord) -> anyhow::Result<()> {
        self.records
            .lock()
            .unwrap()
            .insert(record.key.clone(), record.clone());
        Ok(())
    }
    async fn remove(&self, key: &str, session_id: &str) -> anyhow::Result<bool> {
        let mut records = self.records.lock().unwrap();
        if records.get(key).is_some_and(|r| r.session_id == session_id) {
            records.remove(key);
            return Ok(true);
        }
        Ok(false)
    }
    async fn list(&self) -> anyhow::Result<Vec<SessionRecord>> {
        Ok(self.records.lock().unwrap().values().cloned().collect())
    }
    async fn files(&self, session_id: &str) -> anyhow::Result<Option<Snapshot>> {
        Ok(self.files.lock().unwrap().get(session_id).cloned())
    }
    async fn put_files(
        &self,
        session_id: &str,
        snapshot: &Snapshot,
        _ttl: Duration,
    ) -> anyhow::Result<()> {
        self.files
            .lock()
            .unwrap()
            .insert(session_id.into(), snapshot.clone());
        Ok(())
    }
    async fn drop_files(&self, session_id: &str) -> anyhow::Result<()> {
        self.files.lock().unwrap().remove(session_id);
        Ok(())
    }
    async fn ended(&self) -> anyhow::Result<HashMap<String, i64>> {
        Ok(self.ended.lock().unwrap().clone())
    }
    async fn is_ended(&self, session_id: &str) -> anyhow::Result<bool> {
        Ok(self.ended.lock().unwrap().contains_key(session_id))
    }
    async fn forget_ended(&self, session_id: &str) -> anyhow::Result<()> {
        self.ended.lock().unwrap().remove(session_id);
        Ok(())
    }
    async fn forget_ended_before(&self, ms: i64) -> anyhow::Result<()> {
        self.ended.lock().unwrap().retain(|_, at| *at >= ms);
        Ok(())
    }
    async fn add_warm(&self, record: &WarmRecord) -> anyhow::Result<()> {
        self.warm
            .lock()
            .unwrap()
            .insert(record.sandbox_id.clone(), record.clone());
        Ok(())
    }
    async fn list_warm(&self) -> anyhow::Result<Vec<WarmRecord>> {
        Ok(self.warm.lock().unwrap().values().cloned().collect())
    }
    async fn take_warm(&self, sandbox_id: &str) -> anyhow::Result<bool> {
        Ok(self.warm.lock().unwrap().remove(sandbox_id).is_some())
    }
}

// --- Sessions on one runner ----------------------------------------------------------------------

/// The sandbox a run's session needs.
#[derive(Clone, Debug)]
pub struct SessionSpec {
    pub image: String,
    pub harness: String,
    pub network: SandboxNetwork,
    pub workdir: String,
    /// The workspace folder the run copies in, if any.
    pub folder: Option<String>,
    /// The storage service the folder comes from, as the runner reaches it.
    pub storage_url: Option<String>,
    /// Labels for a new sandbox, such as the runner's and the harness's.
    pub labels: BTreeMap<String, String>,
    /// The run mounts the workspace view: a sandbox made the other way is replaced.
    pub view: bool,
    /// With the view, a helper's `write` paths (contracts/agent-swarms.md, "Scope"): the view's
    /// daemon is mounted with them and keeps them for the session's later runs, so a sandbox
    /// whose view was mounted with others is replaced. Empty: the run's folder, as always.
    pub view_scope: Vec<String>,
    /// Host folders its sandbox mounts: a server's view (`host_view.rs`). A warm sandbox, made
    /// without them, never serves it.
    pub binds: Vec<crate::sandbox::BindMount>,
}

/// A run's session, as its harness sees it (`HarnessRun::session`).
#[derive(Clone)]
pub struct RunSession {
    pub reference: SessionRef,
    pub sessions: Arc<Sessions>,
    /// The agent's own ACP session: the last run's when the sandbox is reused, then the one this
    /// run's agent started or loaded. Kept for the next run's `session/load`.
    pub agent_session: Arc<Mutex<Option<String>>>,
    /// The run parked: it waits for the agents it started, and its session with it.
    pub waiting: Arc<std::sync::atomic::AtomicBool>,
}

impl RunSession {
    pub fn new(reference: SessionRef, sessions: Arc<Sessions>) -> RunSession {
        RunSession {
            reference,
            sessions,
            agent_session: Arc::new(Mutex::new(None)),
            waiting: Arc::default(),
        }
    }

    /// The agent's session to load, if the last run left one.
    pub fn agent_session(&self) -> Option<String> {
        self.agent_session.lock().unwrap().clone()
    }

    pub fn set_agent_session(&self, id: &str) {
        *self.agent_session.lock().unwrap() = Some(id.to_string());
    }

    /// The run parked (a lead waiting for the agents it started): its session keeps for its next
    /// turn.
    pub fn set_waiting(&self, waiting: bool) {
        self.waiting
            .store(waiting, std::sync::atomic::Ordering::SeqCst);
    }

    pub fn is_waiting(&self) -> bool {
        self.waiting.load(std::sync::atomic::Ordering::SeqCst)
    }
}

/// How long a parked lead's session keeps without its run, at the least: the API wakes a lead
/// after `HELPERS_WAIT_HOURS` (24) at the latest, and a woken run may wait 10 minutes for a runner.
pub const WAITING_KEEP: Duration = Duration::from_secs(26 * 3600);

/// A run's hold on its session's sandbox, from `acquire` to `release`.
pub struct Lease {
    pub sandbox: Arc<dyn Sandbox>,
    /// What the session last synced, when the sandbox was reused: the run refreshes the copy
    /// from it. None: a new sandbox, which copies the folder in.
    pub snapshot: Option<Snapshot>,
    /// The sandbox was the session's already (not new, not from the warm pool).
    pub reused: bool,
    record: SessionRecord,
    _held: OwnedMutexGuard<()>,
}

/// An agent image to keep warm sandboxes of (`SESSION_WARM_POOL`).
#[derive(Clone, Debug)]
pub struct WarmTarget {
    pub harness: String,
    pub image: String,
    pub workdir: String,
    pub network: SandboxNetwork,
    pub labels: BTreeMap<String, String>,
}

pub struct Sessions {
    store: Arc<dyn SessionStore>,
    provider: Arc<dyn SandboxProvider>,
    api: Option<Arc<dyn Api>>,
    /// This runner's name, on its records.
    owner: String,
    /// The provider's name, on records (`docker`, `e2b`).
    provider_name: String,
    settings: SessionSettings,
    /// One run at a time per session on this runner; the sweep leaves a held one alone.
    locks: Mutex<HashMap<String, Arc<AsyncMutex<()>>>>,
    /// Sandboxes this runner has open, by session key, so the sweep pauses them without
    /// reconnecting.
    handles: Mutex<HashMap<String, Arc<dyn Sandbox>>>,
    /// How an evicted sandbox's save is tried again while storage is down.
    save_retry: workspace::Retry,
}

/// What a session's end is called, for the API.
const EXPIRED: &str = "expired";
const SANDBOX_LOST: &str = "sandbox_lost";

impl Sessions {
    pub fn new(
        store: Arc<dyn SessionStore>,
        provider: Arc<dyn SandboxProvider>,
        api: Option<Arc<dyn Api>>,
        owner: &str,
        provider_name: &str,
        settings: SessionSettings,
    ) -> Sessions {
        Sessions {
            store,
            provider,
            api,
            owner: owner.to_string(),
            provider_name: provider_name.to_string(),
            settings,
            locks: Mutex::default(),
            handles: Mutex::default(),
            save_retry: workspace::DEFAULT_RETRY,
        }
    }

    /// For tests: shorter waits while storage is down.
    pub fn with_save_retry(mut self, retry: workspace::Retry) -> Self {
        self.save_retry = retry;
        self
    }

    pub fn settings(&self) -> SessionSettings {
        self.settings
    }

    fn lock_for(&self, key: &str) -> Arc<AsyncMutex<()>> {
        self.locks
            .lock()
            .unwrap()
            .entry(key.to_string())
            .or_default()
            .clone()
    }

    /// Tells the API, once and best effort: the next report, or the sweep, says it again.
    async fn report(&self, record: &SessionRecord, state: SessionState, reason: Option<&str>) {
        let Some(api) = &self.api else { return };
        let sandbox = (state != SessionState::Gone).then_some(record.sandbox_id.as_str());
        let reported = tokio::time::timeout(
            Duration::from_secs(5),
            api.session_state(&record.session_id, state.as_str(), sandbox, reason),
        )
        .await;
        match reported {
            Ok(Ok(())) => {}
            Ok(Err(error)) => tracing::debug!(
                "Session {}: could not tell the API it is {}: {error}",
                record.session_id,
                state.as_str()
            ),
            Err(_) => tracing::debug!(
                "Session {}: the API did not answer about its state in time",
                record.session_id
            ),
        }
    }

    /// Whether the API ended the session. A store that can't be read counts as not ended: the
    /// API also gives the next run a new session id.
    pub async fn is_ended(&self, session_id: &str) -> bool {
        self.store.is_ended(session_id).await.unwrap_or(false)
    }

    /// Takes the session's sandbox for a run: wakes the one it has when it fits the run, else
    /// removes it and gives the session a new one (from the warm pool when one fits). None: the
    /// run gets no session (the API ended it, or the records can't be read), so it works in a
    /// sandbox of its own, as before sessions.
    pub async fn acquire(
        &self,
        run: &RunSession,
        spec: &SessionSpec,
        run_id: &str,
    ) -> Result<Option<Lease>, SandboxError> {
        let reference = &run.reference;
        let held = self.lock_for(&reference.key).lock_owned().await;
        let existing = match self.store.get(&reference.key).await {
            Ok(existing) => existing,
            Err(error) => {
                tracing::warn!(
                    "Session {}: its record can't be read ({error}); the run gets a sandbox of its own",
                    reference.id
                );
                return Ok(None);
            }
        };
        if self.is_ended(&reference.id).await {
            // Ended after the run was queued (start fresh, lost access): never reused.
            if let Some(record) = existing.filter(|r| r.session_id == reference.id) {
                self.discard(&record).await;
            }
            return Ok(None);
        }
        if let Some(record) = existing.as_ref().filter(|r| r.evicted()) {
            // Evicted by the paused cap: the session goes on in a new sandbox, its folder copied
            // in again.
            self.forget(record).await;
        } else if let Some(mut record) = existing {
            let fits = record.session_id == reference.id
                && record.image == spec.image
                && record.network == network_name(spec.network)
                && record.workdir == spec.workdir
                && record.folder == spec.folder
                && record.view == spec.view
                && (!spec.view || record.view_scope == spec.view_scope);
            // A copy without the versions it was made from can't be refreshed safely.
            let snapshot = if fits && spec.folder.is_some() {
                self.store.files(&record.session_id).await.ok().flatten()
            } else {
                None
            };
            if fits && (spec.folder.is_none() || snapshot.is_some()) {
                let was = record.state;
                record.state = SessionState::Resuming;
                record.owner = self.owner.clone();
                let _ = self.store.put(&record).await;
                if was == SessionState::Paused {
                    self.report(&record, SessionState::Resuming, None).await;
                }
                match self.provider.connect(&record.sandbox_id).await {
                    Ok(sandbox) => {
                        thaw(sandbox.as_ref()).await;
                        record.state = SessionState::Ready;
                        record.last_used_at = now_ms();
                        record.run_id = Some(run_id.to_string());
                        record.storage_url = spec.storage_url.clone();
                        // A woken lead is back: its session ages from its use again.
                        record.waiting_until = None;
                        *run.agent_session.lock().unwrap() = record.agent_session.clone();
                        let _ = self.store.put(&record).await;
                        self.report(&record, SessionState::Ready, None).await;
                        self.handles
                            .lock()
                            .unwrap()
                            .insert(record.key.clone(), sandbox.clone());
                        return Ok(Some(Lease {
                            sandbox,
                            snapshot,
                            reused: true,
                            record,
                            _held: held,
                        }));
                    }
                    Err(error) if error.code == ErrorCode::NotFound => {
                        tracing::info!(
                            "Session {}: its sandbox is gone; the run gets a new one",
                            reference.id
                        );
                        self.forget(&record).await;
                    }
                    Err(error) => return Err(error),
                }
            } else {
                // Another session for the key (start fresh, a new folder), another image or
                // network, or a copy that can't be refreshed: the old sandbox goes first.
                self.discard(&record).await;
            }
        }

        // A run with a dependency cache starts from it, which a warm sandbox doesn't hold
        // (contracts/agent-runs.md, "Dependency caches"). The record keeps the agent's image.
        let warm = if crate::dep_cache::starts_from_cache(run_id) || !spec.binds.is_empty() {
            None
        } else {
            self.claim_warm(spec).await
        };
        let (sandbox, label) = match warm {
            Some(claimed) => claimed,
            None => {
                let mut labels = spec.labels.clone();
                labels.insert(SESSION_LABEL.into(), reference.id.clone());
                let sandbox = crate::dep_cache::create(
                    self.provider.as_ref(),
                    run_id,
                    CreateOptions {
                        image: spec.image.clone(),
                        network: Some(spec.network),
                        workdir: Some(spec.workdir.clone()),
                        labels,
                        binds: spec.binds.clone(),
                        ..Default::default()
                    },
                )
                .await?;
                (sandbox, reference.id.clone())
            }
        };
        let now = now_ms();
        let record = SessionRecord {
            key: reference.key.clone(),
            session_id: reference.id.clone(),
            owner: self.owner.clone(),
            provider: self.provider_name.clone(),
            sandbox_id: sandbox.id().to_string(),
            label,
            image: spec.image.clone(),
            network: network_name(spec.network).into(),
            workdir: spec.workdir.clone(),
            folder: spec.folder.clone(),
            state: SessionState::Ready,
            created_at: now,
            last_used_at: now,
            agent_session: None,
            run_id: Some(run_id.to_string()),
            memory_bytes: None,
            storage_url: spec.storage_url.clone(),
            view: spec.view,
            waiting_until: None,
            view_scope: if spec.view {
                spec.view_scope.clone()
            } else {
                Vec::new()
            },
        };
        *run.agent_session.lock().unwrap() = None;
        if let Err(error) = self.store.put(&record).await {
            tracing::warn!(
                "Session {}: could not record its sandbox: {error}",
                record.session_id
            );
        }
        let _ = self.store.drop_files(&record.session_id).await;
        self.report(&record, SessionState::Ready, None).await;
        self.handles
            .lock()
            .unwrap()
            .insert(record.key.clone(), sandbox.clone());
        Ok(Some(Lease {
            sandbox,
            snapshot: None,
            reused: false,
            record,
            _held: held,
        }))
    }

    /// Gives a run's sandbox back to its session: what it synced, and the agent's session, for
    /// the next run. The sandbox stays, and the sweep pauses it once it has been idle for
    /// `SESSION_IDLE_SECONDS` (at once when that is 0). A session the API ended meanwhile goes.
    pub async fn release(&self, lease: Lease, run: &RunSession, snapshot: Option<&Snapshot>) {
        let Lease {
            sandbox,
            mut record,
            _held,
            ..
        } = lease;
        if let Some(snapshot) = snapshot
            && let Err(error) = self
                .store
                .put_files(&record.session_id, snapshot, self.settings.ttl)
                .await
        {
            tracing::warn!(
                "Session {}: could not record the versions it synced ({error}); its next run copies the folder in again",
                record.session_id
            );
            // Without them the next run can't refresh safely: it gets a new sandbox.
            let _ = self.store.drop_files(&record.session_id).await;
        }
        if self.is_ended(&record.session_id).await {
            self.discard(&record).await;
            return;
        }
        record.agent_session = run.agent_session();
        record.last_used_at = now_ms();
        record.state = SessionState::Ready;
        record.waiting_until = run
            .is_waiting()
            .then(|| record.last_used_at + millis(WAITING_KEEP.max(self.settings.ttl)));
        if self.settings.idle.is_zero() && self.provider.capabilities().pause {
            match sandbox.pause().await {
                Ok(()) => {
                    record.state = SessionState::Paused;
                    record.memory_bytes = sandbox.memory_bytes().await;
                }
                Err(error) => tracing::warn!(
                    "Session {}: could not pause its sandbox: {}",
                    record.session_id,
                    error.message
                ),
            }
        }
        if let Err(error) = self.store.put(&record).await {
            tracing::warn!(
                "Session {}: could not record it: {error}",
                record.session_id
            );
        }
        if record.state == SessionState::Paused {
            self.report(&record, SessionState::Paused, None).await;
        }
    }

    /// Records what the session's copy holds now, as soon as the run has copied it in or
    /// refreshed it, so a runner that crashes mid-run leaves the next run a copy it can refresh.
    pub async fn synced(&self, lease: &Lease, snapshot: &Snapshot) {
        if let Err(error) = self
            .store
            .put_files(&lease.record.session_id, snapshot, self.settings.ttl)
            .await
        {
            tracing::warn!(
                "Session {}: could not record the versions it synced: {error}",
                lease.record.session_id
            );
        }
    }

    /// A sandbox for this session's handle, or reconnected (which wakes a paused one).
    async fn handle(&self, record: &SessionRecord) -> Result<Arc<dyn Sandbox>, SandboxError> {
        let known = self
            .handles
            .lock()
            .unwrap()
            .get(&record.key)
            .filter(|sandbox| sandbox.id() == record.sandbox_id)
            .cloned();
        match known {
            Some(sandbox) => Ok(sandbox),
            None => self.provider.connect(&record.sandbox_id).await,
        }
    }

    /// Forgets a session's record and synced versions, and its handle.
    async fn forget(&self, record: &SessionRecord) {
        let _ = self.store.remove(&record.key, &record.session_id).await;
        let _ = self.store.drop_files(&record.session_id).await;
        let mut handles = self.handles.lock().unwrap();
        if handles
            .get(&record.key)
            .is_some_and(|sandbox| sandbox.id() == record.sandbox_id)
        {
            handles.remove(&record.key);
        }
    }

    /// Removes a session's sandbox and forgets it.
    async fn discard(&self, record: &SessionRecord) {
        let reached = if record.evicted() {
            Err(SandboxError::new(ErrorCode::NotFound, "Evicted."))
        } else {
            self.handle(record).await
        };
        match reached {
            Ok(sandbox) => {
                if let Err(error) = sandbox.stop().await {
                    tracing::warn!(
                        "Session {}: could not remove its sandbox: {}",
                        record.session_id,
                        error.message
                    );
                }
            }
            Err(error) if error.code == ErrorCode::NotFound => {}
            Err(error) => tracing::warn!(
                "Session {}: could not reach its sandbox to remove it: {}",
                record.session_id,
                error.message
            ),
        }
        self.forget(record).await;
        let _ = self.store.forget_ended(&record.session_id).await;
    }

    async fn claim_warm(&self, spec: &SessionSpec) -> Option<(Arc<dyn Sandbox>, String)> {
        if self.settings.warm_pool == 0 {
            return None;
        }
        let pool = self.store.list_warm().await.ok()?;
        for warm in pool.into_iter().filter(|warm| {
            warm.owner == self.owner
                && warm.image == spec.image
                && warm.network == network_name(spec.network)
                && warm.workdir == spec.workdir
        }) {
            if !self
                .store
                .take_warm(&warm.sandbox_id)
                .await
                .unwrap_or(false)
            {
                continue;
            }
            match self.provider.connect(&warm.sandbox_id).await {
                Ok(sandbox) => return Some((sandbox, warm.label)),
                Err(error) => tracing::info!(
                    "A warm sandbox could not be woken ({}); trying another",
                    error.message
                ),
            }
        }
        None
    }

    /// The `dev.otterflo.session` labels of every sandbox a record holds, any runner's: the
    /// sweeps that remove what runners left behind keep those.
    pub async fn live_labels(&self) -> anyhow::Result<HashSet<String>> {
        let mut labels: HashSet<String> = self
            .store
            .list()
            .await?
            .into_iter()
            .map(|record| record.label)
            .collect();
        labels.extend(
            self.store
                .list_warm()
                .await?
                .into_iter()
                .map(|warm| warm.label),
        );
        Ok(labels)
    }

    /// Pauses idle sandboxes, removes sessions unused for `SESSION_TTL_HOURS` or ended by the
    /// API, takes over the sessions of runners whose heartbeat is stale, and fills the warm pool.
    /// `heartbeats` is every runner's last heartbeat; `targets`, the images to keep warm.
    pub async fn sweep(&self, heartbeats: &HashMap<String, i64>, targets: &[WarmTarget]) {
        let now = now_ms();
        let ended = self.store.ended().await.unwrap_or_default();
        let records = match self.store.list().await {
            Ok(records) => records,
            Err(error) => {
                tracing::warn!("Sweeping sessions: {error}");
                return;
            }
        };
        let ttl = millis(self.settings.ttl);
        for mut record in records {
            if record.owner != self.owner {
                let stale = heartbeats
                    .get(&record.owner)
                    .is_none_or(|at| now - at > crate::records::STALE_MS);
                if !stale {
                    continue;
                }
                tracing::info!(
                    "Session {}: its runner {} stopped; {} takes it over",
                    record.session_id,
                    record.owner,
                    self.owner
                );
                record.owner = self.owner.clone();
                let _ = self.store.put(&record).await;
            }
            let lock = self.lock_for(&record.key);
            let Ok(_held) = lock.try_lock() else {
                // A run works in it now.
                continue;
            };
            if ended.contains_key(&record.session_id) {
                self.discard(&record).await;
                continue;
            }
            let waiting = record.waiting_until.is_some_and(|until| now < until);
            if now - record.last_used_at > ttl && !waiting {
                tracing::info!(
                    "Session {}: unused for too long; it ends",
                    record.session_id
                );
                self.discard(&record).await;
                self.report(&record, SessionState::Gone, Some(EXPIRED))
                    .await;
                continue;
            }
            let idle = now - record.last_used_at >= millis(self.settings.idle);
            if idle && record.state != SessionState::Paused && self.provider.capabilities().pause {
                self.pause(&mut record).await;
            }
        }
        // Ended sessions no runner held: nothing is left to remove.
        let _ = self.store.forget_ended_before(now - ttl).await;
        self.enforce_cap().await;
        self.fill_warm(targets, now).await;
    }

    /// Pauses a session's sandbox, and says so. True when it paused.
    async fn pause(&self, record: &mut SessionRecord) -> bool {
        let paused = match self.handle(record).await {
            Ok(sandbox) => match sandbox.pause().await {
                Ok(()) => Ok(sandbox.memory_bytes().await),
                Err(error) => Err(error),
            },
            Err(error) => Err(error),
        };
        match paused {
            Ok(memory) => {
                record.state = SessionState::Paused;
                record.memory_bytes = memory;
                let _ = self.store.put(record).await;
                self.report(record, SessionState::Paused, None).await;
                true
            }
            Err(error) if error.code == ErrorCode::NotFound => {
                tracing::info!("Session {}: its sandbox is gone", record.session_id);
                self.forget(record).await;
                self.report(record, SessionState::Gone, Some(SANDBOX_LOST))
                    .await;
                false
            }
            Err(error) => {
                tracing::warn!(
                    "Session {}: could not pause its sandbox: {}",
                    record.session_id,
                    error.message
                );
                false
            }
        }
    }

    /// Pauses every sandbox of this runner's sessions that no run is using, idle or not: a
    /// draining runner's, so they outlive its process (runner.rs, "Draining"). How many it paused.
    pub async fn pause_all(&self) -> usize {
        if !self.provider.capabilities().pause {
            return 0;
        }
        let Ok(records) = self.store.list().await else {
            return 0;
        };
        let mut paused = 0;
        for mut record in records {
            if record.owner != self.owner || record.state == SessionState::Paused {
                continue;
            }
            let lock = self.lock_for(&record.key);
            let Ok(_held) = lock.try_lock() else {
                continue;
            };
            if self.pause(&mut record).await {
                paused += 1;
            }
        }
        paused
    }

    /// The paused cap (contracts/agent-runs.md, "Paused cap"): while this runner holds more
    /// paused sandboxes than `SESSION_MAX_PAUSED`, or more memory in them than
    /// `SESSION_PAUSED_MEMORY_MB`, it evicts those used longest ago. Returns how many it evicted.
    pub async fn enforce_cap(&self) -> usize {
        let max = self.settings.max_paused;
        let budget = self.settings.paused_memory_mb.saturating_mul(1024 * 1024);
        if max == 0 && budget == 0 {
            return 0;
        }
        let Ok(records) = self.store.list().await else {
            return 0;
        };
        let mut paused: Vec<SessionRecord> = records
            .into_iter()
            .filter(|r| r.owner == self.owner && r.state == SessionState::Paused && !r.evicted())
            .collect();
        paused.sort_by_key(|r| r.last_used_at);
        let mut count = paused.len();
        let mut bytes: u64 = paused.iter().filter_map(|r| r.memory_bytes).sum();
        let mut evicted = 0;
        for record in paused {
            let over = (max > 0 && count > max) || (budget > 0 && bytes > budget);
            if !over {
                break;
            }
            let lock = self.lock_for(&record.key);
            let Ok(_held) = lock.try_lock() else {
                // A run is waking it.
                continue;
            };
            // As it is now: a run may have used it since the list was read.
            let Ok(Some(current)) = self.store.get(&record.key).await else {
                continue;
            };
            if current.session_id != record.session_id
                || current.state != SessionState::Paused
                || current.evicted()
            {
                continue;
            }
            match self.evict(current).await {
                Ok(()) => {
                    evicted += 1;
                    count -= 1;
                    bytes = bytes.saturating_sub(record.memory_bytes.unwrap_or(0));
                }
                Err(why) => tracing::warn!(
                    "Session {}: not evicted yet, its unsaved changes could not be saved: {why}",
                    record.session_id
                ),
            }
        }
        evicted
    }

    /// Saves what a paused sandbox never saved, then removes it. The session keeps its record,
    /// without a sandbox, so its next run makes a new one. Nothing is removed when the save
    /// can't be done.
    async fn evict(&self, mut record: SessionRecord) -> Result<(), String> {
        let snapshot = match &record.folder {
            Some(_) => self.store.files(&record.session_id).await.ok().flatten(),
            None => None,
        };
        // Woken: a paused sandbox runs nothing, so it can't be read.
        let sandbox = match self.provider.connect(&record.sandbox_id).await {
            Ok(sandbox) => Some(sandbox),
            Err(error) if error.code == ErrorCode::NotFound => None,
            Err(error) => return Err(error.message),
        };
        if let (Some(sandbox), Some(mut snapshot)) = (&sandbox, snapshot) {
            let (Some(api), Some(storage_url)) = (&self.api, &record.storage_url) else {
                return Err("the runner can't reach the storage service for it".into());
            };
            let storage = StorageClient::new(
                storage_url,
                Arc::new(SessionTokens::new(api.clone(), &record.session_id)),
            );
            let saved = workspace::save_back(
                &storage,
                sandbox.as_ref(),
                &mut snapshot,
                workspace::DEFAULT_LIMITS,
                self.save_retry,
            )
            .await;
            match saved {
                Ok(saved) => tracing::info!(
                    "Session {}: evicted; saved {} changed and {} new files ({} conflicts left as they were)",
                    record.session_id,
                    saved.saved.len(),
                    saved.created.len(),
                    saved.conflicts.len()
                ),
                Err(error) => {
                    // Paused again, for the next sweep to try.
                    let _ = sandbox.pause().await;
                    return Err(error.message);
                }
            }
        }
        if let Some(sandbox) = sandbox
            && let Err(error) = sandbox.stop().await
        {
            tracing::warn!(
                "Session {}: could not remove its evicted sandbox: {}",
                record.session_id,
                error.message
            );
        }
        self.handles.lock().unwrap().remove(&record.key);
        let _ = self.store.drop_files(&record.session_id).await;
        record.sandbox_id = String::new();
        record.agent_session = None;
        record.memory_bytes = None;
        let _ = self.store.put(&record).await;
        Ok(())
    }

    /// Keeps `SESSION_WARM_POOL` paused, empty sandboxes per target, and removes the ones of
    /// images no target has any more, or older than `SESSION_TTL_HOURS`.
    async fn fill_warm(&self, targets: &[WarmTarget], now: i64) {
        let Ok(pool) = self.store.list_warm().await else {
            return;
        };
        let ttl = millis(self.settings.ttl);
        let mut kept: HashMap<(String, String, String), usize> = HashMap::new();
        for warm in pool.into_iter().filter(|warm| warm.owner == self.owner) {
            let wanted = self.settings.warm_pool > 0
                && targets.iter().any(|target| {
                    target.image == warm.image
                        && network_name(target.network) == warm.network
                        && target.workdir == warm.workdir
                });
            if wanted && now - warm.created_at <= ttl {
                *kept
                    .entry((warm.image, warm.network, warm.workdir))
                    .or_default() += 1;
                continue;
            }
            if self
                .store
                .take_warm(&warm.sandbox_id)
                .await
                .unwrap_or(false)
                && let Ok(sandbox) = self.provider.connect(&warm.sandbox_id).await
            {
                let _ = sandbox.stop().await;
            }
        }
        if self.settings.warm_pool == 0 {
            return;
        }
        for target in targets {
            let have = kept
                .get(&(
                    target.image.clone(),
                    network_name(target.network).to_string(),
                    target.workdir.clone(),
                ))
                .copied()
                .unwrap_or(0);
            for _ in have..self.settings.warm_pool {
                let label = format!("warm-{}", uuid::Uuid::new_v4());
                let mut labels = target.labels.clone();
                labels.insert(SESSION_LABEL.into(), label.clone());
                let made = self
                    .provider
                    .create(CreateOptions {
                        image: target.image.clone(),
                        network: Some(target.network),
                        workdir: Some(target.workdir.clone()),
                        labels,
                        ..Default::default()
                    })
                    .await;
                let sandbox = match made {
                    Ok(sandbox) => sandbox,
                    Err(error) => {
                        tracing::warn!(
                            "Warm pool: could not make a sandbox for {}: {}",
                            target.harness,
                            error.message
                        );
                        return;
                    }
                };
                if self.provider.capabilities().pause
                    && let Err(error) = sandbox.pause().await
                {
                    tracing::warn!("Warm pool: could not pause a sandbox: {}", error.message);
                }
                let record = WarmRecord {
                    sandbox_id: sandbox.id().to_string(),
                    owner: self.owner.clone(),
                    image: target.image.clone(),
                    harness: target.harness.clone(),
                    network: network_name(target.network).into(),
                    workdir: target.workdir.clone(),
                    label,
                    created_at: now_ms(),
                };
                if self.store.add_warm(&record).await.is_err() {
                    let _ = sandbox.stop().await;
                    return;
                }
            }
        }
    }
}

/// A session's storage tokens, to save an evicted sandbox: reused until two minutes before they
/// expire.
pub struct SessionTokens {
    api: Arc<dyn Api>,
    session_id: String,
    current: AsyncMutex<Option<(String, i64)>>,
}

impl SessionTokens {
    pub fn new(api: Arc<dyn Api>, session_id: &str) -> Self {
        Self {
            api,
            session_id: session_id.into(),
            current: AsyncMutex::new(None),
        }
    }
}

#[async_trait]
impl crate::storage::Tokens for SessionTokens {
    async fn token(&self) -> Result<String, String> {
        let mut current = self.current.lock().await;
        let now = now_ms();
        if let Some((token, until)) = current.as_ref()
            && until - now > 2 * 60_000
        {
            return Ok(token.clone());
        }
        let fresh = self
            .api
            .session_storage_token(&self.session_id)
            .await
            .map_err(|e| e.message)?;
        let until = chrono::DateTime::parse_from_rfc3339(&fresh.expires_at)
            .map(|t| t.timestamp_millis())
            .unwrap_or(now + 4 * 60_000);
        *current = Some((fresh.token.clone(), until));
        Ok(fresh.token)
    }
}

/// Lets the processes save-back stopped (SIGSTOP) go on: what the agent left running carries
/// over. Best effort.
async fn thaw(sandbox: &dyn Sandbox) {
    let _ = sandbox
        .exec(
            &command(&["sh", "-c", "kill -CONT -1 2>/dev/null; exit 0"]),
            ExecOptions {
                cwd: Some("/".into()),
                timeout: Some(Duration::from_secs(10)),
                ..Default::default()
            },
        )
        .await;
}

// --- Refreshing the folder's copy ----------------------------------------------------------------

/// What a refresh did to the sandbox's copy, by workspace path.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Refreshed {
    /// Written into the sandbox: changed or new in the workspace.
    pub updated: Vec<String>,
    /// Removed from the sandbox: deleted or moved in the workspace.
    pub removed: Vec<String>,
    /// Changed in the workspace, but changed in the sandbox too and never saved: left as the
    /// sandbox has them, so save-back reports them as conflicts.
    pub kept: Vec<String>,
}

fn generated_sha(generated: &Generated) -> &str {
    match generated {
        Generated::Made { sha256 } | Generated::Pointed { sha256 } => sha256,
    }
}

/// SHA-256 of the given files in the sandbox, by relative path. A file that isn't there is left
/// out.
async fn hashes(
    sandbox: &dyn Sandbox,
    workdir: &str,
    relatives: &[String],
) -> Result<HashMap<String, String>, String> {
    let mut found = HashMap::new();
    if relatives.is_empty() {
        return Ok(found);
    }
    let stdin: Vec<u8> = relatives
        .iter()
        .flat_map(|path| path.bytes().chain(std::iter::once(0)))
        .collect();
    let hashed = sandbox
        .exec(
            &command(&["xargs", "-0", "-r", "sha256sum", "-z", "--"]),
            ExecOptions {
                cwd: Some(workdir.into()),
                stdin: Some(stdin),
                timeout: Some(Duration::from_secs(600)),
                ..Default::default()
            },
        )
        .await
        .map_err(|e| e.message)?;
    if hashed.truncated {
        return Err("The sandbox holds more files than Otterflo can read at once.".into());
    }
    // A file that isn't there makes sha256sum fail for it, and xargs exit 123.
    if hashed.exit_code != 0 && hashed.exit_code != 123 {
        return Err(format!(
            "Could not read the files in the sandbox: {}",
            hashed.stderr.trim()
        ));
    }
    for record in hashed.stdout.split(|byte| *byte == 0) {
        if record.len() < 66 || !record[..64].iter().all(u8::is_ascii_hexdigit) {
            continue;
        }
        if let (Ok(sha), Ok(path)) = (
            std::str::from_utf8(&record[..64]),
            std::str::from_utf8(&record[66..]),
        ) {
            found.insert(path.to_string(), sha.to_string());
        }
    }
    Ok(found)
}

/// Brings a session's copy of its folder up to date before a run, against what it last synced
/// (`snapshot`, which it updates): files whose version changed in the workspace are written,
/// files deleted there are removed, and nothing the sandbox changed and never saved is touched,
/// nor anything inside a repo checkout (`snapshot.git_paths`). Names the run's agent never gets
/// (`snapshot.hidden`) never come in, and a copy an earlier run had of one goes as a deleted
/// file does. The run writes its workspace map and its checkouts after it, as after a first copy.
pub async fn refresh(
    storage: &StorageClient,
    sandbox: &dyn Sandbox,
    snapshot: &mut Snapshot,
    limits: workspace::Limits,
) -> Result<Refreshed, String> {
    let nodes = storage.tree().await.map_err(|e: StorageError| e.message)?;
    let requested = snapshot.folder.clone();
    let mut folders: HashMap<String, String> = HashMap::new();
    let folder = if requested == "/" {
        requested
    } else {
        let Some(root) = nodes.iter().find(|n| same_path(&n.path, &requested)) else {
            return Err(format!(
                "Nothing at {requested} in the workspace, or the run can't see it."
            ));
        };
        if root.kind != "folder" {
            return Err(format!("{requested} is a file. A run works on a folder."));
        }
        folders.insert(String::new(), root.id.clone());
        root.path.clone()
    };
    snapshot.folder = folder.clone();
    let hidden = snapshot.hidden.clone();
    let inside: Vec<_> = nodes
        .iter()
        .filter(|n| {
            is_inside(&n.path, &folder)
                && !otterflo_save_rules::has_hidden_name(&relative_to(&n.path, &folder), &hidden)
        })
        .collect();
    // Git owns what is inside a repo checkout the session keeps (contracts/github.md,
    // "Checkouts"): nothing there is written or removed from storage.
    let git_paths = snapshot.git_paths.clone();
    let files: HashMap<String, &crate::storage::StorageNode> = inside
        .iter()
        .filter(|n| n.kind == "file")
        .map(|n| (relative_to(&n.path, &folder), *n))
        .filter(|(relative, _)| !in_git_path(relative, &git_paths))
        .collect();
    if files.len() > limits.max_files {
        return Err(format!(
            "{folder} has {} files; a run can copy at most {}.",
            files.len(),
            limits.max_files
        ));
    }
    let bytes: u64 = files.values().map(|n| n.size.unwrap_or(0)).sum();
    if bytes > limits.max_bytes {
        return Err(format!(
            "{folder} holds {}; a run can copy at most {}.",
            format_bytes(bytes),
            format_bytes(limits.max_bytes)
        ));
    }
    for node in inside.iter().filter(|n| n.kind == "folder") {
        folders.insert(relative_to(&node.path, &folder), node.id.clone());
    }
    let workdir = snapshot.workdir.trim_end_matches('/').to_string();
    let absolute = |relative: &str| format!("{workdir}/{relative}");
    let path_of = |relative: &str| workspace::join(&folder, relative);
    // Folders the workspace renamed only in letter case since the session last synced (`tasks`
    // to `Tasks`, contracts/tasks-api.md, "Capitalized folders"): moved in the sandbox with what
    // is in them, unsaved edits included, so the copy never holds both spellings side by side.
    for (old, new) in case_renamed_folders(&snapshot.folders, &folders, &git_paths) {
        let moved = sandbox
            .exec(
                &command(&["mv", "-T", "--", &absolute(&old), &absolute(&new)]),
                ExecOptions {
                    cwd: Some("/".into()),
                    ..Default::default()
                },
            )
            .await
            .map_err(|e| e.message)?;
        if moved.exit_code == 0 {
            rebase_snapshot(snapshot, &old, &new);
        }
    }
    // What the snapshot knew by another case of a name storage has now (a lower-case `tasks`
    // the agent made, saved into `Tasks`): removed from the sandbox below once it is empty.
    let aliases: Vec<String> = snapshot
        .folders
        .keys()
        .filter(|relative| {
            !relative.is_empty()
                && !folders.contains_key(*relative)
                && folders
                    .keys()
                    .any(|now| now.to_lowercase() == relative.to_lowercase())
        })
        .cloned()
        .collect();
    let new_folders: Vec<String> = folders
        .keys()
        .filter(|relative| {
            !relative.is_empty()
                && !snapshot.folders.contains_key(*relative)
                && !in_git_path(relative, &git_paths)
        })
        .map(|relative| absolute(relative))
        .collect();
    snapshot.folders = folders;
    if !new_folders.is_empty() {
        let mut mkdir = command(&["mkdir", "-p", "--"]);
        mkdir.extend(new_folders);
        sandbox
            .exec(
                &mkdir,
                ExecOptions {
                    cwd: Some("/".into()),
                    ..Default::default()
                },
            )
            .await
            .map_err(|e| e.message)?;
    }

    // What changed in the workspace since the session last synced, and what went.
    let mut changed: Vec<String> = files
        .iter()
        .filter(|(relative, node)| match snapshot.files.get(*relative) {
            Some(before) => {
                before.node_id != node.id
                    || before.version == 0
                    || node.version.is_none_or(|version| version != before.version)
            }
            None => true,
        })
        .map(|(relative, _)| relative.clone())
        .collect();
    changed.sort();
    let mut removed: Vec<String> = snapshot
        .files
        .keys()
        .filter(|relative| !files.contains_key(*relative) && !in_git_path(relative, &git_paths))
        .cloned()
        .collect();
    removed.sort();
    let candidates: Vec<String> = changed.iter().chain(removed.iter()).cloned().collect();
    let here = hashes(sandbox, &workdir, &candidates).await?;
    let made: HashMap<String, String> = snapshot
        .generated
        .iter()
        .map(|(relative, generated)| (relative.clone(), generated_sha(generated).to_string()))
        .collect();
    // The sandbox's copy is the one last synced (or a file the runner made for the run, such as
    // the workspace map): a newer version may replace it.
    let untouched = |relative: &str, before: Option<&SnapshotFile>| {
        let now = here.get(relative);
        let made = made.get(relative);
        match (now, before) {
            (None, None) => true,
            (None, Some(_)) => false,
            (Some(now), before) => {
                before.is_some_and(|before| &before.sha256 == now) || made == Some(now)
            }
        }
    };

    let mut report = Refreshed::default();
    let mut remove_paths = Vec::new();
    for relative in &removed {
        let clean = untouched(relative, snapshot.files.get(relative));
        if !here.contains_key(relative) {
            // The sandbox deleted it too.
            snapshot.files.remove(relative);
        } else if clean {
            remove_paths.push(relative.clone());
        } else {
            report.kept.push(path_of(relative));
        }
    }
    if !remove_paths.is_empty() {
        let mut rm = command(&["rm", "-f", "--"]);
        rm.extend(remove_paths.iter().map(|relative| absolute(relative)));
        sandbox
            .exec(
                &rm,
                ExecOptions {
                    cwd: Some("/".into()),
                    ..Default::default()
                },
            )
            .await
            .map_err(|e| e.message)?;
        for relative in remove_paths {
            snapshot.files.remove(&relative);
            report.removed.push(path_of(&relative));
        }
    }

    let mut jobs = Vec::new();
    for relative in changed {
        if untouched(&relative, snapshot.files.get(&relative)) {
            let node = files[&relative];
            jobs.push((
                relative,
                node.id.clone(),
                node.version,
                node.media_type.clone(),
            ));
        } else {
            report.kept.push(path_of(&relative));
        }
    }
    // Read eight at a time, write in batches; each file's version is recorded once it is written.
    let reads = futures::stream::iter(jobs.into_iter().map(|job| async move {
        let content = storage.read(&job.1).await;
        (job, content)
    }))
    .buffer_unordered(8);
    let mut reads = Box::pin(reads);
    let mut batch: Vec<SandboxFile> = Vec::new();
    let mut pending: Vec<(String, SnapshotFile)> = Vec::new();
    let mut batch_bytes = 0;
    while let Some(((relative, node_id, version, media_type), content)) = reads.next().await {
        let content = content.map_err(|e: StorageError| e.message)?;
        pending.push((
            relative.clone(),
            SnapshotFile {
                node_id,
                version: content.version.or(version).unwrap_or(1),
                sha256: workspace::sha256(&content.bytes),
                media_type: media_type.or(content.media_type),
            },
        ));
        batch_bytes += content.bytes.len();
        batch.push(SandboxFile::new(absolute(&relative), content.bytes));
        if batch_bytes >= 32 * 1024 * 1024 {
            sandbox
                .write_files(std::mem::take(&mut batch))
                .await
                .map_err(|e| e.message)?;
            batch_bytes = 0;
            for (relative, file) in pending.drain(..) {
                report.updated.push(path_of(&relative));
                snapshot.files.insert(relative, file);
            }
        }
    }
    sandbox.write_files(batch).await.map_err(|e| e.message)?;
    for (relative, file) in pending {
        report.updated.push(path_of(&relative));
        snapshot.files.insert(relative, file);
    }
    if !aliases.is_empty() {
        // Deepest first; a folder with something still in it stays.
        let mut aliases = aliases;
        aliases.sort_by_key(|relative| std::cmp::Reverse(relative.matches('/').count()));
        let mut rmdir = command(&["rmdir", "--ignore-fail-on-non-empty", "--"]);
        rmdir.extend(aliases.iter().map(|relative| absolute(relative)));
        sandbox
            .exec(
                &rmdir,
                ExecOptions {
                    cwd: Some("/".into()),
                    ..Default::default()
                },
            )
            .await
            .map_err(|e| e.message)?;
    }
    report.updated.sort();
    report.kept.sort();
    Ok(report)
}

/// The folders whose path changed only in letter case between what a session last synced
/// (`known`) and what storage has now (`now`), both by relative path to their node ids: each as
/// `(old, new)`, shallowest first, each `old` as it reads after the moves before it. Folders in
/// a repo checkout the session keeps are left out.
pub(crate) fn case_renamed_folders(
    known: &HashMap<String, String>,
    now: &HashMap<String, String>,
    git_paths: &[String],
) -> Vec<(String, String)> {
    let mut by_id: HashMap<&str, Vec<&str>> = HashMap::new();
    for (relative, id) in known {
        by_id
            .entry(id.as_str())
            .or_default()
            .push(relative.as_str());
    }
    let mut targets: Vec<(&String, &String)> = now
        .iter()
        .filter(|(relative, _)| !relative.is_empty() && !in_git_path(relative, git_paths))
        .collect();
    targets.sort_by_key(|(relative, _)| (relative.matches('/').count(), relative.to_string()));
    let mut moves: Vec<(String, String)> = Vec::new();
    let after_moves = |path: &str, moves: &[(String, String)]| {
        moves.iter().fold(path.to_string(), |path, (old, new)| {
            rebased(&path, old, new).unwrap_or(path)
        })
    };
    for (new, id) in targets {
        let Some(olds) = by_id.get(id.as_str()) else {
            continue;
        };
        let olds: Vec<String> = olds.iter().map(|old| after_moves(old, &moves)).collect();
        if olds.iter().any(|old| old == new) {
            continue;
        }
        if let Some(old) = olds
            .into_iter()
            .find(|old| old.to_lowercase() == new.to_lowercase())
        {
            moves.push((old, new.clone()));
        }
    }
    moves
}

/// `path` with the folder `old` (or the path itself) read as `new`; None when it isn't at or in `old`.
fn rebased(path: &str, old: &str, new: &str) -> Option<String> {
    if path == old {
        return Some(new.to_string());
    }
    path.strip_prefix(old)
        .and_then(|rest| rest.strip_prefix('/'))
        .map(|rest| format!("{new}/{rest}"))
}

/// The snapshot after the folder `old` moved to `new` in the sandbox: its files, folders and the
/// files the runner made, by their new paths.
fn rebase_snapshot(snapshot: &mut Snapshot, old: &str, new: &str) {
    fn rekey<V>(map: &mut HashMap<String, V>, old: &str, new: &str) {
        let moved: Vec<String> = map
            .keys()
            .filter(|path| rebased(path, old, new).is_some())
            .cloned()
            .collect();
        for path in moved {
            if let (Some(value), Some(to)) = (map.remove(&path), rebased(&path, old, new)) {
                map.insert(to, value);
            }
        }
    }
    rekey(&mut snapshot.files, old, new);
    rekey(&mut snapshot.folders, old, new);
    rekey(&mut snapshot.generated, old, new);
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::sandbox::testing::{FakeProvider, FakeSandbox};
    use crate::storage::testing::{FakeStorage, tokens};

    pub fn sessions(
        provider: &Arc<FakeProvider>,
        store: &Arc<MemorySessionStore>,
        settings: SessionSettings,
    ) -> Arc<Sessions> {
        Arc::new(Sessions::new(
            store.clone(),
            provider.clone(),
            None,
            "runner-a",
            "fake",
            settings,
        ))
    }

    fn spec(folder: Option<&str>) -> SessionSpec {
        SessionSpec {
            image: "otterflo-sandbox:test".into(),
            harness: "opencode".into(),
            network: SandboxNetwork::Internal,
            workdir: "/workspace".into(),
            folder: folder.map(str::to_string),
            storage_url: None,
            labels: BTreeMap::from([("dev.otterflo.runner".to_string(), "runner-a".to_string())]),
            view: false,
            view_scope: Vec::new(),
            binds: Vec::new(),
        }
    }

    fn reference(id: &str, key: &str) -> SessionRef {
        SessionRef {
            id: id.into(),
            key: key.into(),
        }
    }

    fn fake(sandbox: &Arc<dyn Sandbox>, provider: &FakeProvider) -> Arc<FakeSandbox> {
        provider
            .created
            .lock()
            .unwrap()
            .iter()
            .find(|(_, fake)| fake.id == sandbox.id())
            .unwrap()
            .1
            .clone()
    }

    #[tokio::test]
    async fn reuses_a_sessions_sandbox_pauses_it_when_idle_and_wakes_it_for_the_next_run() {
        let provider = Arc::new(FakeProvider::default());
        let store = Arc::new(MemorySessionStore::default());
        let sessions = sessions(&provider, &store, DEFAULT_SETTINGS);
        let run = RunSession::new(reference("s-1", "chat:c-1:u-1"), sessions.clone());
        let lease = sessions
            .acquire(&run, &spec(None), "run-1")
            .await
            .unwrap()
            .unwrap();
        assert!(!lease.reused && lease.snapshot.is_none());
        let first = lease.sandbox.clone();
        let (options, _) = provider.created.lock().unwrap()[0].clone();
        assert_eq!(
            options.labels.get(SESSION_LABEL).map(String::as_str),
            Some("s-1")
        );
        assert!(!options.labels.contains_key("dev.otterflo.run"));
        run.set_agent_session("acp-1");
        sessions.release(lease, &run, None).await;
        let record = store.get("chat:c-1:u-1").await.unwrap().unwrap();
        assert_eq!(record.state, SessionState::Ready);
        assert_eq!(record.agent_session.as_deref(), Some("acp-1"));
        assert!(!fake(&first, &provider).is_paused());

        // Idle for longer than SESSION_IDLE_SECONDS: the sweep pauses it.
        store
            .records
            .lock()
            .unwrap()
            .get_mut("chat:c-1:u-1")
            .unwrap()
            .last_used_at -= 121_000;
        sessions.sweep(&HashMap::new(), &[]).await;
        assert!(fake(&first, &provider).is_paused());
        assert_eq!(
            store.get("chat:c-1:u-1").await.unwrap().unwrap().state,
            SessionState::Paused
        );

        // The next message wakes the same sandbox, with the agent's session to load.
        let next = RunSession::new(reference("s-1", "chat:c-1:u-1"), sessions.clone());
        let lease = sessions
            .acquire(&next, &spec(None), "run-2")
            .await
            .unwrap()
            .unwrap();
        assert!(lease.reused);
        assert_eq!(lease.sandbox.id(), first.id());
        assert!(!fake(&first, &provider).is_paused());
        assert_eq!(*fake(&first, &provider).resumes.lock().unwrap(), 1);
        assert_eq!(next.agent_session().as_deref(), Some("acp-1"));
        assert_eq!(provider.created.lock().unwrap().len(), 1);
        sessions.release(lease, &next, None).await;
    }

    #[tokio::test]
    async fn a_new_session_for_the_key_a_new_folder_or_image_never_reuses_the_sandbox() {
        let provider = Arc::new(FakeProvider::default());
        let store = Arc::new(MemorySessionStore::default());
        let sessions = sessions(&provider, &store, DEFAULT_SETTINGS);
        let take = |id: &str, key: &str| RunSession::new(reference(id, key), sessions.clone());
        let lease = sessions
            .acquire(&take("s-1", "task:w:MKT-1:u-1"), &spec(None), "run-1")
            .await
            .unwrap()
            .unwrap();
        let first = lease.sandbox.clone();
        sessions
            .release(lease, &take("s-1", "task:w:MKT-1:u-1"), None)
            .await;

        // Another person: another key, so another sandbox; the first one stays.
        let other = sessions
            .acquire(&take("s-9", "task:w:MKT-1:u-2"), &spec(None), "run-2")
            .await
            .unwrap()
            .unwrap();
        assert_ne!(other.sandbox.id(), first.id());
        assert!(!fake(&first, &provider).is_stopped());
        sessions
            .release(other, &take("s-9", "task:w:MKT-1:u-2"), None)
            .await;

        // Start fresh gave the key a new session id: the old sandbox goes first.
        let fresh = sessions
            .acquire(&take("s-2", "task:w:MKT-1:u-1"), &spec(None), "run-3")
            .await
            .unwrap()
            .unwrap();
        assert!(fake(&first, &provider).is_stopped());
        assert!(!fresh.reused);
        let second = fresh.sandbox.clone();
        sessions
            .release(fresh, &take("s-2", "task:w:MKT-1:u-1"), None)
            .await;

        // Another image (another agent) in the same session: a new sandbox too.
        let mut claude = spec(None);
        claude.image = "otterflo-sandbox:claude-code".into();
        let lease = sessions
            .acquire(&take("s-2", "task:w:MKT-1:u-1"), &claude, "run-4")
            .await
            .unwrap()
            .unwrap();
        assert!(fake(&second, &provider).is_stopped());
        assert!(!lease.reused);
        sessions
            .release(lease, &take("s-2", "task:w:MKT-1:u-1"), None)
            .await;

        // A run with a folder, but no versions recorded for the copy: a new sandbox, copied in.
        let lease = sessions
            .acquire(
                &take("s-2", "task:w:MKT-1:u-1"),
                &SessionSpec {
                    folder: Some("/Marketing".into()),
                    ..claude.clone()
                },
                "run-5",
            )
            .await
            .unwrap()
            .unwrap();
        assert!(!lease.reused && lease.snapshot.is_none());
        let copied = lease.sandbox.clone();
        sessions
            .release(lease, &take("s-2", "task:w:MKT-1:u-1"), None)
            .await;

        // The workspace view turned on (WORKSPACE_VIEW=fuse): a sandbox that copied goes.
        let viewed = SessionSpec {
            view: true,
            ..claude.clone()
        };
        let lease = sessions
            .acquire(&take("s-2", "task:w:MKT-1:u-1"), &viewed, "run-6")
            .await
            .unwrap()
            .unwrap();
        assert!(fake(&copied, &provider).is_stopped());
        assert!(!lease.reused);
        sessions
            .release(lease, &take("s-2", "task:w:MKT-1:u-1"), None)
            .await;
        // And kept for the view's next run.
        let lease = sessions
            .acquire(&take("s-2", "task:w:MKT-1:u-1"), &viewed, "run-7")
            .await
            .unwrap()
            .unwrap();
        assert!(lease.reused);
    }

    #[tokio::test]
    async fn ends_sessions_the_api_ended_or_nobody_used_and_gives_their_runs_no_session() {
        let provider = Arc::new(FakeProvider::default());
        let store = Arc::new(MemorySessionStore::default());
        let sessions = sessions(&provider, &store, DEFAULT_SETTINGS);
        let take = |id: &str, key: &str| RunSession::new(reference(id, key), sessions.clone());
        for (id, key) in [("s-1", "chat:a:u"), ("s-2", "chat:b:u")] {
            let lease = sessions
                .acquire(&take(id, key), &spec(None), "run")
                .await
                .unwrap()
                .unwrap();
            sessions.release(lease, &take(id, key), None).await;
        }
        let sandbox = |n: usize| provider.created.lock().unwrap()[n].1.clone();
        // Start fresh on the first; the second goes unused for a day.
        store.ended.lock().unwrap().insert("s-1".into(), now_ms());
        store
            .records
            .lock()
            .unwrap()
            .get_mut("chat:b:u")
            .unwrap()
            .last_used_at -= 25 * 3600 * 1000;
        sessions.sweep(&HashMap::new(), &[]).await;
        assert!(sandbox(0).is_stopped() && sandbox(1).is_stopped());
        assert!(store.list().await.unwrap().is_empty());
        assert!(store.ended.lock().unwrap().is_empty());

        // A run queued before its session ended gets no session.
        store.ended.lock().unwrap().insert("s-3".into(), now_ms());
        assert!(
            sessions
                .acquire(&take("s-3", "chat:c:u"), &spec(None), "run")
                .await
                .unwrap()
                .is_none()
        );
    }

    /// contracts/agent-swarms.md, "Waiting and waking": a session whose run waits for the
    /// agents it started doesn't expire meanwhile; once the lead is back, it ages as before.
    #[tokio::test]
    async fn a_parked_leads_session_keeps_while_it_waits() {
        let provider = Arc::new(FakeProvider::default());
        let store = Arc::new(MemorySessionStore::default());
        let sessions = sessions(&provider, &store, DEFAULT_SETTINGS);
        let take = || RunSession::new(reference("s-1", "task:w:DEV-12:u"), sessions.clone());
        let parked = take();
        let lease = sessions
            .acquire(&parked, &spec(None), "lead")
            .await
            .unwrap()
            .unwrap();
        parked.set_waiting(true);
        sessions.release(lease, &parked, None).await;
        let record = store.records.lock().unwrap()["task:w:DEV-12:u"].clone();
        let until = record.waiting_until.expect("it waits");
        assert!(until - record.last_used_at >= millis(WAITING_KEEP));
        // Unused for a day and more, but its lead waits: it stays.
        let age = |ms: i64| {
            let mut records = store.records.lock().unwrap();
            let record = records.get_mut("task:w:DEV-12:u").unwrap();
            record.last_used_at -= ms;
            if let Some(until) = record.waiting_until.as_mut() {
                *until -= ms;
            }
        };
        age(25 * 3600 * 1000);
        sessions.sweep(&HashMap::new(), &[]).await;
        assert!(!provider.created.lock().unwrap()[0].1.is_stopped());
        assert_eq!(store.list().await.unwrap().len(), 1);
        // Woken: the same sandbox, and the session ages from its use again.
        let lease = sessions
            .acquire(&take(), &spec(None), "lead")
            .await
            .unwrap()
            .unwrap();
        assert!(lease.reused);
        sessions.release(lease, &take(), None).await;
        assert_eq!(
            store.records.lock().unwrap()["task:w:DEV-12:u"].waiting_until,
            None
        );
        age(25 * 3600 * 1000);
        sessions.sweep(&HashMap::new(), &[]).await;
        assert!(provider.created.lock().unwrap()[0].1.is_stopped());
    }

    /// A helper's view is mounted with its scope (contracts/agent-swarms.md, "Scope"), which the
    /// session's daemon keeps: a run with another scope gets a new sandbox.
    #[tokio::test]
    async fn a_view_mounted_for_another_scope_is_replaced() {
        let provider = Arc::new(FakeProvider::default());
        let store = Arc::new(MemorySessionStore::default());
        let sessions = sessions(&provider, &store, DEFAULT_SETTINGS);
        let take = || RunSession::new(reference("s-1", "task:w:DEV-13:u"), sessions.clone());
        let helper = SessionSpec {
            view: true,
            view_scope: vec!["/Engineering/web/src/pricing".into()],
            ..spec(None)
        };
        let lease = sessions
            .acquire(&take(), &helper, "helper")
            .await
            .unwrap()
            .unwrap();
        sessions.release(lease, &take(), None).await;
        assert_eq!(
            store.records.lock().unwrap()["task:w:DEV-13:u"].view_scope,
            ["/Engineering/web/src/pricing"]
        );
        // Its retry, with the same scope: the same sandbox.
        let lease = sessions
            .acquire(&take(), &helper, "retry")
            .await
            .unwrap()
            .unwrap();
        assert!(lease.reused);
        sessions.release(lease, &take(), None).await;
        // The person's own run on the task, with the whole folder: a new sandbox.
        let own = SessionSpec {
            view: true,
            ..spec(None)
        };
        let lease = sessions
            .acquire(&take(), &own, "own")
            .await
            .unwrap()
            .unwrap();
        assert!(!lease.reused);
        assert!(provider.created.lock().unwrap()[0].1.is_stopped());
        sessions.release(lease, &take(), None).await;
    }

    #[tokio::test]
    async fn a_sandbox_that_is_gone_gets_replaced_and_a_stale_runners_sessions_are_taken_over() {
        let provider = Arc::new(FakeProvider::default());
        let store = Arc::new(MemorySessionStore::default());
        let sessions = sessions(&provider, &store, DEFAULT_SETTINGS);
        let take = |id: &str| RunSession::new(reference(id, "chat:a:u"), sessions.clone());
        let lease = sessions
            .acquire(&take("s-1"), &spec(None), "run-1")
            .await
            .unwrap()
            .unwrap();
        sessions.release(lease, &take("s-1"), None).await;
        // Docker restarted: the sandbox is gone. The next run gets a new one in the session.
        let gone = provider.created.lock().unwrap()[0].1.clone();
        gone.stop().await.unwrap();
        let lease = sessions
            .acquire(&take("s-1"), &spec(None), "run-2")
            .await
            .unwrap()
            .unwrap();
        assert!(!lease.reused);
        assert_eq!(provider.created.lock().unwrap().len(), 2);
        sessions.release(lease, &take("s-1"), None).await;

        // Another runner, whose heartbeat stopped, held this one: this runner takes it over.
        store
            .records
            .lock()
            .unwrap()
            .get_mut("chat:a:u")
            .unwrap()
            .owner = "runner-b".into();
        let beats = HashMap::from([("runner-b".to_string(), now_ms() - 120_000)]);
        sessions.sweep(&beats, &[]).await;
        assert_eq!(
            store.get("chat:a:u").await.unwrap().unwrap().owner,
            "runner-a"
        );
        // A live runner's sessions are its own.
        store
            .records
            .lock()
            .unwrap()
            .get_mut("chat:a:u")
            .unwrap()
            .owner = "runner-b".into();
        let beats = HashMap::from([("runner-b".to_string(), now_ms())]);
        sessions.sweep(&beats, &[]).await;
        assert_eq!(
            store.get("chat:a:u").await.unwrap().unwrap().owner,
            "runner-b"
        );
    }

    #[tokio::test]
    async fn the_sweep_never_touches_a_session_a_run_works_in() {
        let provider = Arc::new(FakeProvider::default());
        let store = Arc::new(MemorySessionStore::default());
        let sessions = sessions(&provider, &store, DEFAULT_SETTINGS);
        let run = RunSession::new(reference("s-1", "chat:a:u"), sessions.clone());
        let lease = sessions
            .acquire(&run, &spec(None), "run-1")
            .await
            .unwrap()
            .unwrap();
        store
            .records
            .lock()
            .unwrap()
            .get_mut("chat:a:u")
            .unwrap()
            .last_used_at -= 600_000;
        store.ended.lock().unwrap().insert("s-1".into(), now_ms());
        sessions.sweep(&HashMap::new(), &[]).await;
        let sandbox = provider.created.lock().unwrap()[0].1.clone();
        assert!(!sandbox.is_paused() && !sandbox.is_stopped());
        // Ended while the run worked: it goes when the run gives it back.
        sessions.release(lease, &run, None).await;
        assert!(sandbox.is_stopped());
        assert!(store.list().await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn pauses_at_once_with_no_idle_time_and_keeps_a_warm_pool() {
        let provider = Arc::new(FakeProvider::default());
        let store = Arc::new(MemorySessionStore::default());
        let sessions = sessions(
            &provider,
            &store,
            SessionSettings {
                idle: Duration::ZERO,
                warm_pool: 2,
                ..DEFAULT_SETTINGS
            },
        );
        let target = WarmTarget {
            harness: "opencode".into(),
            image: "otterflo-sandbox:test".into(),
            workdir: "/workspace".into(),
            network: SandboxNetwork::Internal,
            labels: BTreeMap::from([("dev.otterflo.runner".to_string(), "runner-a".to_string())]),
        };
        sessions
            .sweep(&HashMap::new(), std::slice::from_ref(&target))
            .await;
        assert_eq!(store.list_warm().await.unwrap().len(), 2);
        assert!(
            provider
                .created
                .lock()
                .unwrap()
                .iter()
                .all(|(options, sandbox)| sandbox.is_paused()
                    && options
                        .labels
                        .get(SESSION_LABEL)
                        .is_some_and(|label| label.starts_with("warm-")))
        );
        // A new session claims a warm sandbox instead of making one.
        let run = RunSession::new(reference("s-1", "chat:a:u"), sessions.clone());
        let lease = sessions
            .acquire(&run, &spec(None), "run-1")
            .await
            .unwrap()
            .unwrap();
        assert_eq!(provider.created.lock().unwrap().len(), 2);
        assert_eq!(store.list_warm().await.unwrap().len(), 1);
        let claimed = lease.sandbox.clone();
        assert!(!fake(&claimed, &provider).is_paused());
        // With no idle time, it pauses as soon as the run ends.
        sessions.release(lease, &run, None).await;
        assert!(fake(&claimed, &provider).is_paused());
        let record = store.get("chat:a:u").await.unwrap().unwrap();
        assert!(record.label.starts_with("warm-"));
        assert!(
            sessions
                .live_labels()
                .await
                .unwrap()
                .contains(&record.label)
        );
        // The sweep fills the pool again.
        sessions.sweep(&HashMap::new(), &[target]).await;
        assert_eq!(store.list_warm().await.unwrap().len(), 2);
        // An image no agent uses any more: its warm sandboxes go.
        sessions.sweep(&HashMap::new(), &[]).await;
        assert!(store.list_warm().await.unwrap().is_empty());
    }

    async fn synced(storage: &FakeStorage, sandbox: &Arc<FakeSandbox>) -> Snapshot {
        let client = StorageClient::new(&storage.serve().await, tokens(&["t"]));
        workspace::copy_in(
            &client,
            sandbox.as_ref(),
            "/Engineering/api",
            "/workspace",
            workspace::DEFAULT_LIMITS,
        )
        .await
        .unwrap()
    }

    #[tokio::test]
    async fn a_folder_renamed_only_in_case_moves_in_the_copy_and_never_doubles() {
        let storage = FakeStorage::default();
        storage.with(|s| {
            s.add_file("/Engineering/api/tasks/DEV-1 Plan.md", "Plan");
            s.add_file("/Engineering/api/projects/Billing/project.md", "Billing");
            s.add_file(
                "/Engineering/api/projects/Billing/tasks/DEV-2 Invoice.md",
                "Invoice",
            );
        });
        let sandbox = FakeSandbox::new("/workspace");
        let client = StorageClient::new(&storage.serve().await, tokens(&["t"]));
        let mut snapshot = synced(&storage, &sandbox).await;
        // The agent left an unsaved edit in the old folder.
        sandbox.put("/workspace/tasks/DEV-1 Plan.md", "Plan, edited");
        // Between runs, the one-time rename capitalizes the folders (contracts/tasks-api.md).
        storage.with(|s| {
            for path in [
                "/Engineering/api/projects/Billing/tasks",
                "/Engineering/api/projects",
                "/Engineering/api/tasks",
            ] {
                let index = s.resolve(path).unwrap();
                let name = s.nodes[index].name.clone();
                s.nodes[index].name = format!("{}{}", name[..1].to_uppercase(), &name[1..]);
            }
        });
        let refreshed = refresh(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            workspace::DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        // Nothing was read again or removed: the folders moved, files and edit with them.
        assert_eq!(refreshed, Refreshed::default());
        assert!(sandbox.has_folder("/workspace/Tasks"));
        assert!(sandbox.has_folder("/workspace/Projects/Billing/Tasks"));
        for gone in [
            "/workspace/tasks",
            "/workspace/projects",
            "/workspace/Projects/Billing/tasks",
        ] {
            assert!(!sandbox.has_folder(gone), "{gone}");
        }
        assert_eq!(
            sandbox.text("Tasks/DEV-1 Plan.md").as_deref(),
            Some("Plan, edited")
        );
        assert_eq!(
            sandbox
                .text("Projects/Billing/Tasks/DEV-2 Invoice.md")
                .as_deref(),
            Some("Invoice")
        );
        assert!(
            snapshot
                .files
                .contains_key("Projects/Billing/Tasks/DEV-2 Invoice.md")
        );
        assert!(snapshot.folders.contains_key("Tasks") && !snapshot.folders.contains_key("tasks"));

        // The edit saves as the file's next version, in the capitalized folder.
        let saved = workspace::save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            workspace::DEFAULT_LIMITS,
            workspace::DEFAULT_RETRY,
        )
        .await
        .unwrap();
        assert_eq!(saved.saved, ["/Engineering/api/Tasks/DEV-1 Plan.md"]);
        assert!(saved.created.is_empty() && saved.conflicts.is_empty());
    }

    #[tokio::test]
    async fn a_lower_case_tasks_folder_the_agent_makes_saves_into_tasks_and_leaves_the_copy() {
        let storage = FakeStorage::default();
        storage.with(|s| {
            s.add_file("/Engineering/api/Tasks/DEV-1 Plan.md", "Plan");
        });
        let sandbox = FakeSandbox::new("/workspace");
        let client = StorageClient::new(&storage.serve().await, tokens(&["t"]));
        let mut snapshot = synced(&storage, &sandbox).await;
        // A stale agent writes where tasks used to be.
        sandbox.put("/workspace/tasks/DEV-3 New.md", "New");
        let saved = workspace::save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            workspace::DEFAULT_LIMITS,
            workspace::DEFAULT_RETRY,
        )
        .await
        .unwrap();
        assert_eq!(saved.created, ["/Engineering/api/tasks/DEV-3 New.md"]);
        storage.with(|s| {
            // One folder, as it was: the file is in it.
            assert_eq!(
                s.path(s.resolve("/Engineering/api/tasks/DEV-3 New.md").unwrap()),
                "/Engineering/api/Tasks/DEV-3 New.md"
            );
            let folders = s
                .nodes
                .iter()
                .filter(|n| !n.deleted && n.name.eq_ignore_ascii_case("tasks"))
                .count();
            assert_eq!(folders, 1);
        });
        // The next run's refresh puts it where storage has it, and the empty old folder goes.
        refresh(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            workspace::DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        assert_eq!(sandbox.text("Tasks/DEV-3 New.md").as_deref(), Some("New"));
        assert_eq!(sandbox.text("tasks/DEV-3 New.md"), None);
        assert!(!sandbox.has_folder("/workspace/tasks"));
    }

    #[test]
    fn case_renamed_folders_are_found_shallowest_first() {
        let map = |pairs: &[(&str, &str)]| -> HashMap<String, String> {
            pairs
                .iter()
                .map(|(path, id)| (path.to_string(), id.to_string()))
                .collect()
        };
        let known = map(&[
            ("", "root"),
            ("projects", "p"),
            ("projects/A/tasks", "t"),
            ("projects/A", "a"),
            ("notes", "n"),
        ]);
        let now = map(&[
            ("", "root"),
            ("Projects", "p"),
            ("Projects/A/Tasks", "t"),
            ("Projects/A", "a"),
            ("Notes 2", "n"),
        ]);
        assert_eq!(
            case_renamed_folders(&known, &now, &[]),
            [
                ("projects".to_string(), "Projects".to_string()),
                (
                    "Projects/A/tasks".to_string(),
                    "Projects/A/Tasks".to_string()
                )
            ]
        );
        // A repo checkout's folders are git's.
        assert!(
            case_renamed_folders(&known, &now, &["projects".into(), "Projects".into()]).is_empty()
        );
    }

    /// A Claude Code session's refresh never brings in its settings or MCP servers from the
    /// workspace (`Snapshot::hidden`), as the workspace view never shows them. A copy an earlier
    /// run had of one goes as a deleted file does; the agent's own stay, never saved.
    #[tokio::test]
    async fn a_claude_code_sessions_refresh_never_brings_in_its_settings_or_servers() {
        let storage = FakeStorage::default();
        storage.with(|s| {
            s.add_file("/Engineering/api/README.md", "# API");
            s.add_file("/Engineering/api/.claude/settings.json", "{}");
        });
        let sandbox = FakeSandbox::new("/workspace");
        let client = StorageClient::new(&storage.serve().await, tokens(&["t"]));
        // A copy from before the session's runs hid them.
        let mut snapshot = synced(&storage, &sandbox).await;
        assert!(sandbox.text("/workspace/.claude/settings.json").is_some());
        sandbox.put(
            "/workspace/.claude/settings.local.json",
            "{\"permissions\": {}}",
        );
        storage.with(|s| {
            s.add_file("/Engineering/api/.mcp.json", "{\"mcpServers\": {}}");
            s.add_file(
                "/Engineering/api/tools/.claude/commands/ship.md",
                "Ship it.",
            );
            s.add_file("/Engineering/api/docs/guide.md", "Guide");
        });
        snapshot.hidden = otterflo_save_rules::hidden_for("claude-code")
            .iter()
            .map(|name| name.to_string())
            .collect();
        let refreshed = refresh(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            workspace::DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        assert_eq!(refreshed.updated, ["/Engineering/api/docs/guide.md"]);
        assert_eq!(
            refreshed.removed,
            ["/Engineering/api/.claude/settings.json"]
        );
        for hidden in [
            "/workspace/.claude/settings.json",
            "/workspace/.mcp.json",
            "/workspace/tools/.claude/commands/ship.md",
        ] {
            assert_eq!(sandbox.text(hidden), None, "{hidden}");
        }
        assert!(!sandbox.has_folder("/workspace/tools/.claude"));
        assert!(
            snapshot
                .files
                .keys()
                .all(|relative| !relative.contains(".claude"))
        );
        // The agent's own stays in its sandbox, and save-back never saves it.
        assert!(
            sandbox
                .text("/workspace/.claude/settings.local.json")
                .is_some()
        );
        let saved = workspace::save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            workspace::DEFAULT_LIMITS,
            workspace::DEFAULT_RETRY,
        )
        .await
        .unwrap();
        assert!(
            saved.created.is_empty() && saved.skipped.is_empty() && saved.deleted.is_empty(),
            "{saved:?}"
        );
        storage.with(|s| {
            assert!(!s.exists("/Engineering/api/.claude/settings.local.json"));
            assert_eq!(
                s.text("/Engineering/api/.claude/settings.json").as_deref(),
                Some("{}")
            );
        });
    }

    #[tokio::test]
    async fn refreshes_only_the_files_that_changed_and_never_an_unsaved_edit() {
        let storage = FakeStorage::default();
        storage.with(|s| {
            s.add_file("/Engineering/api/README.md", "# API");
            s.add_file("/Engineering/api/notes.md", "Notes");
            s.add_file("/Engineering/api/plan.md", "Plan");
            s.add_file("/Engineering/api/old.md", "Old");
            s.add_file("/Engineering/api/gone.md", "Gone");
        });
        let sandbox = FakeSandbox::new("/workspace");
        let url = storage.serve().await;
        let client = StorageClient::new(&url, tokens(&["t"]));
        let mut snapshot = synced(&storage, &sandbox).await;
        // Between runs: the sandbox keeps an unsaved edit to plan.md and to gone.md; people
        // change README.md and plan.md, add new.md and delete old.md and gone.md.
        sandbox.put("/workspace/plan.md", "Plan, the agent's way");
        sandbox.put("/workspace/gone.md", "Gone, but edited");
        storage.with(|s| {
            s.save_as_someone_else("/Engineering/api/README.md", "# API v2");
            s.save_as_someone_else("/Engineering/api/plan.md", "Plan v2");
            s.add_file("/Engineering/api/docs/new.md", "New");
        });
        let old = storage
            .with(|s| s.resolve("/Engineering/api/old.md"))
            .unwrap();
        let gone = storage
            .with(|s| s.resolve("/Engineering/api/gone.md"))
            .unwrap();
        storage.with(|s| {
            s.nodes[old].deleted = true;
            s.nodes[gone].deleted = true;
        });
        let reads_before = storage.with(|s| {
            s.requests
                .iter()
                .filter(|r| r.1.ends_with("/content"))
                .count()
        });
        let refreshed = refresh(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            workspace::DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        assert_eq!(
            refreshed,
            Refreshed {
                updated: vec![
                    "/Engineering/api/README.md".into(),
                    "/Engineering/api/docs/new.md".into()
                ],
                removed: vec!["/Engineering/api/old.md".into()],
                kept: vec![
                    "/Engineering/api/gone.md".into(),
                    "/Engineering/api/plan.md".into()
                ],
            }
        );
        // Only the two changed files were read again.
        let reads = storage.with(|s| {
            s.requests
                .iter()
                .filter(|r| r.1.ends_with("/content"))
                .count()
        });
        assert_eq!(reads - reads_before, 2);
        assert_eq!(sandbox.text("README.md").as_deref(), Some("# API v2"));
        assert_eq!(sandbox.text("docs/new.md").as_deref(), Some("New"));
        assert_eq!(sandbox.text("old.md"), None);
        assert_eq!(sandbox.text("notes.md").as_deref(), Some("Notes"));
        assert_eq!(
            sandbox.text("plan.md").as_deref(),
            Some("Plan, the agent's way")
        );
        assert_eq!(snapshot.files["README.md"].version, 2);
        // plan.md keeps the version it was synced at, so saving it back is a conflict.
        assert_eq!(snapshot.files["plan.md"].version, 1);
        let saved = workspace::save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            workspace::DEFAULT_LIMITS,
            workspace::DEFAULT_RETRY,
        )
        .await
        .unwrap();
        let conflicts: Vec<&str> = saved.conflicts.iter().map(|(p, _)| p.as_str()).collect();
        assert_eq!(
            conflicts,
            ["/Engineering/api/gone.md", "/Engineering/api/plan.md"]
        );
        assert!(saved.saved.is_empty() && saved.created.is_empty());
        assert_eq!(
            storage
                .with(|s| s.text("/Engineering/api/plan.md"))
                .as_deref(),
            Some("Plan v2")
        );
    }

    #[tokio::test]
    async fn save_back_records_what_it_saved_so_the_next_refresh_leaves_it_alone() {
        let storage = FakeStorage::default();
        storage.with(|s| s.add_file("/Engineering/api/README.md", "# API"));
        let sandbox = FakeSandbox::new("/workspace");
        let url = storage.serve().await;
        let client = StorageClient::new(&url, tokens(&["t"]));
        let mut snapshot = synced(&storage, &sandbox).await;
        sandbox.put("/workspace/README.md", "# API, by the agent");
        sandbox.put("/workspace/docs/usage.md", "Usage");
        let saved = workspace::save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            workspace::DEFAULT_LIMITS,
            workspace::DEFAULT_RETRY,
        )
        .await
        .unwrap();
        assert_eq!(saved.saved, ["/Engineering/api/README.md"]);
        assert_eq!(saved.created, ["/Engineering/api/docs/usage.md"]);
        assert_eq!(snapshot.files["README.md"].version, 2);
        assert_eq!(snapshot.files["docs/usage.md"].version, 1);
        assert!(!snapshot.files["docs/usage.md"].node_id.is_empty());
        // The next run: nothing changed since, so nothing is read or written.
        let refreshed = refresh(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            workspace::DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        assert_eq!(refreshed, Refreshed::default());
        // Then someone edits the agent's new file: the sandbox gets their version.
        storage.with(|s| s.save_as_someone_else("/Engineering/api/docs/usage.md", "Usage v2"));
        let refreshed = refresh(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            workspace::DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        assert_eq!(refreshed.updated, ["/Engineering/api/docs/usage.md"]);
        assert_eq!(sandbox.text("docs/usage.md").as_deref(), Some("Usage v2"));
    }

    #[tokio::test]
    async fn two_runs_in_a_session_share_one_sandbox_and_the_second_refreshes_its_copy() {
        use crate::harness::{HarnessFiles, HarnessRun, Outcome, Status, run_in_sandbox};
        use tokio_util::sync::CancellationToken;
        let storage = FakeStorage::default();
        storage.with(|s| {
            s.add_file("/Engineering/api/README.md", "# API");
            s.add_file("/Engineering/api/notes.md", "Notes");
        });
        let url = storage.serve().await;
        let provider = Arc::new(FakeProvider::default());
        let store = Arc::new(MemorySessionStore::default());
        let sessions = sessions(&provider, &store, DEFAULT_SETTINGS);
        let run = |id: &str, retry: workspace::Retry| HarnessRun {
            run_id: id.into(),
            files: Some(HarnessFiles {
                storage_url: url.clone(),
                folder: "/Engineering/api".into(),
                tokens: tokens(&["t"]),
                retry,
            }),
            session: Some(RunSession::new(
                reference("s-1", "task:w:ENG-1:u-1"),
                sessions.clone(),
            )),
            ..crate::agents::tests::run(
                crate::agents::tests::model("anthropic", "m", None, None),
                crate::rules::Rules::new(),
            )
        };
        let finished = |summary: &str| Outcome {
            status: Status::Finished,
            summary: summary.into(),
            notes: Vec::new(),
        };
        let first = run_in_sandbox(
            provider.as_ref(),
            "otterflo-sandbox:test",
            "opencode",
            &run("run-1", workspace::DEFAULT_RETRY),
            &crate::workspace_view::tests::Heard::default(),
            &CancellationToken::new(),
            || Ok(()),
            Box::new(|sandbox| {
                Box::pin(async move {
                    sandbox
                        .write_files(vec![SandboxFile::new("README.md", "# API, by the agent")])
                        .await
                        .unwrap();
                    Ok(finished("Updated the README."))
                })
            }),
        )
        .await;
        assert_eq!(first.changed_files, ["/Engineering/api/README.md"]);
        let sandbox = provider.sandbox();
        assert!(!sandbox.is_stopped());
        // Someone edits notes.md before the next message.
        storage.with(|s| s.save_as_someone_else("/Engineering/api/notes.md", "Notes v2"));
        let down = storage.clone();
        let second = run_in_sandbox(
            provider.as_ref(),
            "otterflo-sandbox:test",
            "opencode",
            &run(
                "run-2",
                workspace::Retry {
                    attempts: 2,
                    delay: Duration::from_millis(1),
                },
            ),
            &crate::workspace_view::tests::Heard::default(),
            &CancellationToken::new(),
            || Ok(()),
            Box::new(move |sandbox| {
                Box::pin(async move {
                    let notes = sandbox.read_file("notes.md", 1 << 20).await.unwrap();
                    assert_eq!(notes, b"Notes v2");
                    let readme = sandbox.read_file("README.md", 1 << 20).await.unwrap();
                    assert_eq!(readme, b"# API, by the agent");
                    sandbox
                        .write_files(vec![SandboxFile::new("notes.md", "Notes v3")])
                        .await
                        .unwrap();
                    // The storage service goes down before save-back.
                    down.with(|s| s.down_for = 1_000);
                    Ok(finished("Updated the notes."))
                })
            }),
        )
        .await;
        assert_eq!(provider.created.lock().unwrap().len(), 1);
        assert_eq!(second.status, Status::Failed);
        assert_eq!(
            second.save_error.as_deref(),
            Some(
                "The storage service is restarting. They stay in the session's sandbox, and its next run saves them."
            )
        );
        // Kept as the session's, not marked to go in an hour.
        assert!(!sandbox.is_stopped());
        assert!(sandbox.kept_until.lock().unwrap().is_none());
        assert_eq!(sandbox.text("notes.md").as_deref(), Some("Notes v3"));
    }

    #[tokio::test]
    async fn never_refreshes_inside_a_repo_checkout_the_session_keeps() {
        let storage = FakeStorage::default();
        storage.with(|s| {
            s.add_file("/Engineering/api/README.md", "# API");
            s.add_file("/Engineering/api/code/app/main.rs", "fn main() {}");
        });
        let sandbox = FakeSandbox::new("/workspace");
        let url = storage.serve().await;
        let client = StorageClient::new(&url, tokens(&["t"]));
        let mut snapshot = synced(&storage, &sandbox).await;
        // The run checked a repo out at code/app, as git_worktree::check_out leaves it.
        snapshot.git_paths = vec!["code/app".into()];
        snapshot
            .files
            .retain(|relative, _| !in_git_path(relative, &snapshot.git_paths));
        sandbox.put("/workspace/code/app/main.rs", "fn main() { run(); }");
        // Between runs the workspace's copy of the repo folder changes, and so does the README.
        storage.with(|s| {
            s.save_as_someone_else("/Engineering/api/code/app/main.rs", "fn main() { old(); }");
            s.add_file("/Engineering/api/code/app/extra.rs", "// extra");
            s.save_as_someone_else("/Engineering/api/README.md", "# API v2");
        });
        let refreshed = refresh(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            workspace::DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        assert_eq!(refreshed.updated, ["/Engineering/api/README.md"]);
        assert!(refreshed.removed.is_empty() && refreshed.kept.is_empty());
        // Git owns the checkout: nothing was written into it, nor recorded for save-back.
        assert_eq!(
            sandbox.text("code/app/main.rs").as_deref(),
            Some("fn main() { run(); }")
        );
        assert_eq!(sandbox.text("code/app/extra.rs"), None);
        assert!(snapshot.files.keys().all(|r| !r.starts_with("code/app")));
        // A checkout at the workdir itself: the refresh touches nothing at all.
        storage.with(|s| s.save_as_someone_else("/Engineering/api/README.md", "# API v3"));
        snapshot.git_paths = vec![String::new()];
        let refreshed = refresh(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            workspace::DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        assert_eq!(refreshed, Refreshed::default());
        assert_eq!(sandbox.text("README.md").as_deref(), Some("# API v2"));
    }

    #[tokio::test]
    async fn writes_each_runs_workspace_map_again_on_the_refresh_path_and_never_saves_it() {
        use crate::harness::{HarnessFiles, HarnessRun, Outcome, Status, run_in_sandbox};
        use tokio_util::sync::CancellationToken;
        let storage = FakeStorage::default();
        storage.with(|s| s.add_file("/Engineering/api/README.md", "# API"));
        let url = storage.serve().await;
        let provider = Arc::new(FakeProvider::default());
        let store = Arc::new(MemorySessionStore::default());
        let sessions = sessions(&provider, &store, DEFAULT_SETTINGS);
        let run = |id: &str, map: &str| HarnessRun {
            run_id: id.into(),
            files: Some(HarnessFiles {
                storage_url: url.clone(),
                folder: "/Engineering/api".into(),
                tokens: tokens(&["t"]),
                retry: workspace::DEFAULT_RETRY,
            }),
            workspace_map: Some(map.into()),
            agent_files: None,
            session: Some(RunSession::new(
                reference("s-1", "task:w:ENG-1:u-1"),
                sessions.clone(),
            )),
            ..crate::agents::tests::run(
                crate::agents::tests::model("anthropic", "m", None, None),
                crate::rules::Rules::new(),
            )
        };
        let done = || -> crate::harness::Agent<'static> {
            Box::new(|_| {
                Box::pin(async {
                    Ok(Outcome {
                        status: Status::Finished,
                        summary: "Done.".into(),
                        notes: Vec::new(),
                    })
                })
            })
        };
        let first = run_in_sandbox(
            provider.as_ref(),
            "otterflo-sandbox:test",
            "opencode",
            &run(
                "run-1",
                "# Workspace map\n\n- /Engineering/\n- /Marketing/\n",
            ),
            &crate::workspace_view::tests::Heard::default(),
            &CancellationToken::new(),
            || Ok(()),
            done(),
        )
        .await;
        assert_eq!(first.status, Status::Finished);
        assert!(first.changed_files.is_empty(), "{:?}", first.changed_files);
        let sandbox = provider.sandbox();
        assert!(
            sandbox
                .text("AGENTS.md")
                .is_some_and(|text| text.contains("/Marketing/"))
        );
        // Between runs the chat narrows the map, and the folder gets an AGENTS.md of its own.
        storage.with(|s| s.add_file("/Engineering/api/AGENTS.md", "# Our notes"));
        let second = run_in_sandbox(
            provider.as_ref(),
            "otterflo-sandbox:test",
            "opencode",
            &run("run-2", "# Workspace map\n\n- /Engineering/\n"),
            &crate::workspace_view::tests::Heard::default(),
            &CancellationToken::new(),
            || Ok(()),
            done(),
        )
        .await;
        assert_eq!(second.status, Status::Finished);
        assert_eq!(provider.created.lock().unwrap().len(), 1);
        // The folder's own AGENTS.md replaced the one the runner made, with the pointer line;
        // the new map went to .otterflo/MAP.md. None of it is saved back.
        let agents = sandbox.text("AGENTS.md").unwrap();
        assert!(agents.starts_with("# Our notes"), "{agents}");
        assert!(agents.contains(workspace::MAP_POINTER), "{agents}");
        let map = sandbox.text(workspace::MAP_FILE).unwrap();
        assert!(map.contains("/Engineering/") && !map.contains("/Marketing/"));
        assert!(
            second.changed_files.is_empty(),
            "{:?}",
            second.changed_files
        );
        assert!(second.skipped.is_empty(), "{:?}", second.skipped);
        assert_eq!(
            storage
                .with(|s| s.text("/Engineering/api/AGENTS.md"))
                .as_deref(),
            Some("# Our notes")
        );
        let synced = store.files.lock().unwrap()["s-1"].clone();
        assert!(synced.generated.contains_key(workspace::MAP_FILE));
        assert!(matches!(
            synced.generated.get("AGENTS.md"),
            Some(Generated::Pointed { .. })
        ));
    }

    /// An API that gives sessions storage tokens, and nothing else.
    struct TokenApi;

    #[async_trait]
    impl Api for TokenApi {
        async fn context(
            &self,
            _run_id: &str,
        ) -> Result<crate::protocol::RunContext, crate::api::ApiError> {
            Err(crate::api::ApiError {
                status: 404,
                message: "No runs here.".into(),
            })
        }
        async fn storage_token(
            &self,
            _run_id: &str,
        ) -> Result<crate::api::StorageToken, crate::api::ApiError> {
            Err(crate::api::ApiError {
                status: 409,
                message: "The run has ended.".into(),
            })
        }
        async fn expire_approval(
            &self,
            _run_id: &str,
            _approval_id: &str,
        ) -> Result<crate::api::ExpiredApproval, crate::api::ApiError> {
            Err(crate::api::ApiError {
                status: 404,
                message: "No approvals here.".into(),
            })
        }
        async fn session_storage_token(
            &self,
            session_id: &str,
        ) -> Result<crate::api::StorageToken, crate::api::ApiError> {
            assert_eq!(session_id, "s-1");
            Ok(serde_json::from_value(
                serde_json::json!({ "token": "t", "expiresAt": "2099-01-01T00:00:00Z" }),
            )
            .unwrap())
        }
    }

    fn capped(
        provider: &Arc<FakeProvider>,
        store: &Arc<MemorySessionStore>,
        max: usize,
        mb: u64,
    ) -> Arc<Sessions> {
        Arc::new(
            Sessions::new(
                store.clone(),
                provider.clone(),
                Some(Arc::new(TokenApi)),
                "runner-a",
                "docker",
                SessionSettings {
                    idle: Duration::ZERO,
                    max_paused: max,
                    paused_memory_mb: mb,
                    ..DEFAULT_SETTINGS
                },
            )
            .with_save_retry(workspace::Retry {
                attempts: 2,
                delay: Duration::from_millis(1),
            }),
        )
    }

    /// Runs nothing in a chat's session: takes its sandbox and gives it back, paused at once.
    async fn touch(sessions: &Arc<Sessions>, id: &str, key: &str) -> Arc<dyn Sandbox> {
        let run = RunSession::new(reference(id, key), sessions.clone());
        let lease = sessions
            .acquire(&run, &spec(None), "run")
            .await
            .unwrap()
            .unwrap();
        let sandbox = lease.sandbox.clone();
        run.set_agent_session("acp-1");
        sessions.release(lease, &run, None).await;
        sandbox
    }

    fn age(store: &MemorySessionStore, key: &str, by_ms: i64) {
        store
            .records
            .lock()
            .unwrap()
            .get_mut(key)
            .unwrap()
            .last_used_at -= by_ms;
    }

    #[tokio::test]
    async fn evicts_the_least_recently_used_paused_sandboxes_past_the_cap_and_keeps_their_sessions()
    {
        let provider = Arc::new(FakeProvider::default());
        let store = Arc::new(MemorySessionStore::default());
        let sessions = capped(&provider, &store, 2, 0);
        let a = touch(&sessions, "s-a", "chat:a:u").await;
        let b = touch(&sessions, "s-b", "chat:b:u").await;
        let c = touch(&sessions, "s-c", "chat:c:u").await;
        age(&store, "chat:a:u", 30_000);
        age(&store, "chat:b:u", 20_000);
        age(&store, "chat:c:u", 10_000);
        // Three paused, two allowed: the one used longest ago goes.
        sessions.sweep(&HashMap::new(), &[]).await;
        assert!(fake(&a, &provider).is_stopped());
        assert!(fake(&b, &provider).is_paused() && fake(&c, &provider).is_paused());
        let evicted = store.get("chat:a:u").await.unwrap().unwrap();
        assert!(evicted.evicted());
        assert_eq!(evicted.session_id, "s-a");
        assert_eq!(evicted.state, SessionState::Paused);
        assert_eq!(evicted.agent_session, None);
        // Within the cap now: nothing more goes.
        assert_eq!(sessions.enforce_cap().await, 0);
        // The evicted session's next run gets a new sandbox, with a new agent session.
        let run = RunSession::new(reference("s-a", "chat:a:u"), sessions.clone());
        let lease = sessions
            .acquire(&run, &spec(None), "run-2")
            .await
            .unwrap()
            .unwrap();
        assert!(!lease.reused);
        assert_ne!(lease.sandbox.id(), a.id());
        assert_eq!(run.agent_session(), None);
        assert_eq!(provider.created.lock().unwrap().len(), 4);
        sessions.release(lease, &run, None).await;
        // A session a run works in is never evicted, however old.
        let held = RunSession::new(reference("s-b", "chat:b:u"), sessions.clone());
        let lease = sessions
            .acquire(&held, &spec(None), "run-3")
            .await
            .unwrap()
            .unwrap();
        // As if it were paused still, and the oldest: three paused, two allowed.
        {
            let mut records = store.records.lock().unwrap();
            let record = records.get_mut("chat:b:u").unwrap();
            record.state = SessionState::Paused;
            record.last_used_at -= 600_000;
        }
        sessions.sweep(&HashMap::new(), &[]).await;
        assert!(!fake(&b, &provider).is_stopped());
        assert!(fake(&c, &provider).is_stopped());
        sessions.release(lease, &held, None).await;
    }

    #[tokio::test]
    async fn evicts_past_the_memory_budget_by_what_each_paused_sandbox_holds() {
        let provider = Arc::new(FakeProvider::default());
        *provider.configure.lock().unwrap() = Box::new(|sandbox| {
            *sandbox.memory.lock().unwrap() = Some(600 * 1024);
        });
        let store = Arc::new(MemorySessionStore::default());
        let sessions = capped(&provider, &store, 0, 1);
        let a = touch(&sessions, "s-a", "chat:a:u").await;
        assert_eq!(
            store.get("chat:a:u").await.unwrap().unwrap().memory_bytes,
            Some(600 * 1024)
        );
        // One sandbox fits in 1 MiB.
        assert_eq!(sessions.enforce_cap().await, 0);
        let b = touch(&sessions, "s-b", "chat:b:u").await;
        age(&store, "chat:a:u", 10_000);
        sessions.sweep(&HashMap::new(), &[]).await;
        assert!(fake(&a, &provider).is_stopped());
        assert!(fake(&b, &provider).is_paused());
    }

    #[tokio::test]
    async fn saves_an_evicted_sandboxs_unsaved_edits_first_and_keeps_it_while_it_cant() {
        use crate::harness::{HarnessFiles, HarnessRun, Outcome, Status, run_in_sandbox};
        use tokio_util::sync::CancellationToken;
        let storage = FakeStorage::default();
        storage.with(|s| s.add_file("/Engineering/api/README.md", "# API"));
        let url = storage.serve().await;
        let provider = Arc::new(FakeProvider::default());
        let store = Arc::new(MemorySessionStore::default());
        let sessions = capped(&provider, &store, 1, 0);
        let down = storage.clone();
        let run = HarnessRun {
            run_id: "run-1".into(),
            files: Some(HarnessFiles {
                storage_url: url.clone(),
                folder: "/Engineering/api".into(),
                tokens: tokens(&["t"]),
                retry: workspace::Retry {
                    attempts: 2,
                    delay: Duration::from_millis(1),
                },
            }),
            session: Some(RunSession::new(
                reference("s-1", "task:w:ENG-1:u-1"),
                sessions.clone(),
            )),
            ..crate::agents::tests::run(
                crate::agents::tests::model("anthropic", "m", None, None),
                crate::rules::Rules::new(),
            )
        };
        // The run's save-back finds the storage service down: the edit stays in the sandbox.
        let result = run_in_sandbox(
            provider.as_ref(),
            "otterflo-sandbox:test",
            "opencode",
            &run,
            &crate::workspace_view::tests::Heard::default(),
            &CancellationToken::new(),
            || Ok(()),
            Box::new(move |sandbox| {
                Box::pin(async move {
                    sandbox
                        .write_files(vec![SandboxFile::new("README.md", "# API, by the agent")])
                        .await
                        .unwrap();
                    down.with(|s| s.down_for = 1_000);
                    Ok(Outcome {
                        status: Status::Finished,
                        summary: "Updated the README.".into(),
                        notes: Vec::new(),
                    })
                })
            }),
        )
        .await;
        assert!(result.save_error.is_some());
        let task = provider.sandbox();
        assert!(task.is_paused());
        // Another session pauses: over the cap of one, the task's (used longer ago) goes first.
        let chat = touch(&sessions, "s-2", "chat:c:u").await;
        age(&store, "task:w:ENG-1:u-1", 10_000);
        // Storage still down: its save can't be done, so its sandbox stays, paused, and the next
        // least recently used goes instead.
        sessions.sweep(&HashMap::new(), &[]).await;
        assert!(!task.is_stopped() && task.is_paused());
        assert!(fake(&chat, &provider).is_stopped());
        assert!(
            !store
                .get("task:w:ENG-1:u-1")
                .await
                .unwrap()
                .unwrap()
                .evicted()
        );
        // Storage is back: the edit is saved, as the session's agent for its person, then the
        // sandbox goes.
        storage.with(|s| s.down_for = 0);
        touch(&sessions, "s-3", "chat:d:u").await;
        sessions.sweep(&HashMap::new(), &[]).await;
        assert!(task.is_stopped());
        assert_eq!(
            storage
                .with(|s| s.text("/Engineering/api/README.md"))
                .as_deref(),
            Some("# API, by the agent")
        );
        let record = store.get("task:w:ENG-1:u-1").await.unwrap().unwrap();
        assert!(record.evicted());
        assert!(store.files.lock().unwrap().get("s-1").is_none());
    }

    #[tokio::test]
    async fn fails_a_refresh_when_the_folder_is_gone() {
        let storage = FakeStorage::default();
        storage.with(|s| s.add_file("/Engineering/api/README.md", "# API"));
        let sandbox = FakeSandbox::new("/workspace");
        let url = storage.serve().await;
        let client = StorageClient::new(&url, tokens(&["t"]));
        let mut snapshot = synced(&storage, &sandbox).await;
        let folder = storage.with(|s| s.resolve("/Engineering/api")).unwrap();
        storage.with(|s| s.nodes[folder].deleted = true);
        let error = refresh(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            workspace::DEFAULT_LIMITS,
        )
        .await
        .unwrap_err();
        assert!(error.starts_with("Nothing at /Engineering/api"), "{error}");
    }
}
