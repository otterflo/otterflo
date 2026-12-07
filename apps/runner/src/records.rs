//! The runner's record of the runs it works on, in Redis, so it can account for them after a
//! restart. A run is claimed once, recorded while it goes, and forgotten when its last event is
//! out. Each runner sends a heartbeat; another runner ends the runs of one that went quiet.
//!
//! A lead that parks while the agents it started work is forgotten too: no runner holds it
//! (contracts/agent-swarms.md, "Waiting and waking"). What its next claim carries on from is kept
//! apart ([`ParkedRun`]), and each wake is a claim of its own ([`claim_key`]).
//!
//! On startup a runner ends the runs it still has on record with a clear `run.failed` and
//! removes their sandboxes: picking a run back up (reattaching to its sandbox) isn't possible
//! yet, because an ACP agent's stdio ends with the runner that held it. Sessions' sandboxes
//! stay (`sessions.rs`): the next run in each session reconnects to them.

use crate::events::EventWriter;
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{BTreeMap, HashMap};
use std::sync::Mutex;

/// A claim makes a run's start happen once, whatever reads the stream again.
pub const CLAIM_PREFIX: &str = "otterflo:runner:claims:";
const CLAIM_SECONDS: u64 = 7 * 24 * 3600;
/// Runs runners work on now: run id → record.
pub const RUNS_KEY: &str = "otterflo:runner:runs";
/// Runners' heartbeats: runner → ms since the epoch.
pub const ALIVE_KEY: &str = "otterflo:runner:alive";
/// A runner whose heartbeat is older than this is taken as gone.
pub const STALE_MS: i64 = 90_000;
/// Label on every sandbox a runner starts, to clean up after it.
pub const RUNNER_LABEL: &str = "dev.otterflo.runner";
/// Set while a runner stops on purpose and renewed every second, so it lapses soon after a
/// stop that is cut short (a kill).
pub const STOPPING_PREFIX: &str = "otterflo:runner:stopping:";
pub const STOPPING_SECONDS: u64 = 3;
/// What a parked lead carries into its next claim, by run (`ParkedRun`).
pub const PARKED_PREFIX: &str = "otterflo:runner:parked:";
/// A parked lead's record keeps this long: the API wakes a lead within a day
/// (`HELPERS_WAIT_HOURS`), and a woken run that no runner takes fails within minutes.
const PARKED_SECONDS: u64 = 7 * 24 * 3600;

/// What a claim of a run is called: the run itself for its start, and a woken lead's turn for
/// each wake (contracts/agent-swarms.md, "Waiting and waking"), so each starts once.
pub fn claim_key(run_id: &str, wake_turn: Option<u64>) -> String {
    match wake_turn {
        Some(turn) => format!("{run_id}:turn:{turn}"),
        None => run_id.to_string(),
    }
}

/// A lead parked while the agents it started work: no runner holds it, so what its next claim
/// carries on from is kept here, by run. Its next claim counts from zero, and reports the run's
/// totals with these.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParkedRun {
    /// The turn it parked after.
    pub turn: u64,
    pub carried: crate::turns::Carried,
    /// What it saved so far, all its claims together: its last event lists them.
    #[serde(default)]
    pub changed_files: Vec<String>,
    #[serde(default)]
    pub conflicts: Vec<String>,
    /// Files its save-backs didn't save, and why.
    #[serde(default)]
    pub skipped: Vec<(String, String)>,
    #[serde(default)]
    pub deleted: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRecord {
    pub run_id: String,
    pub owner: String,
    /// The agent's name, for messages.
    pub agent: String,
    pub harness: String,
    pub started_at: i64,
    /// A remote runner's lease for the run (contracts/remote-runners.md), kept in its own
    /// record file so it can end the run after a restart. Server runners never set it, so it
    /// never reaches Redis.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lease: Option<String>,
}

#[async_trait]
pub trait RunStore: Send + Sync {
    /// Claims a run's start. False when it was claimed before.
    async fn claim(&self, run_id: &str, owner: &str) -> anyhow::Result<bool>;
    async fn open(&self, record: &RunRecord) -> anyhow::Result<()>;
    /// Forgets a run. True for the one call that removed it.
    async fn close(&self, run_id: &str) -> anyhow::Result<bool>;
    async fn list(&self) -> anyhow::Result<Vec<RunRecord>>;
    async fn heartbeat(&self, owner: &str, now_ms: i64) -> anyhow::Result<()>;
    async fn heartbeats(&self) -> anyhow::Result<HashMap<String, i64>>;
    /// Takes a stopped runner's heartbeat back.
    async fn withdraw(&self, owner: &str) -> anyhow::Result<()>;
    /// Marks a runner as stopping on purpose (ending its runs), or as done with that.
    async fn set_stopping(&self, owner: &str, stopping: bool) -> anyhow::Result<()>;
    async fn is_stopping(&self, owner: &str) -> anyhow::Result<bool>;
    /// Keeps what a parked lead carries into its next claim.
    async fn park(&self, run_id: &str, parked: &ParkedRun) -> anyhow::Result<()> {
        let _ = (run_id, parked);
        Ok(())
    }
    /// What a parked lead carries, for its next claim; None when nothing was kept.
    async fn parked(&self, run_id: &str) -> anyhow::Result<Option<ParkedRun>> {
        let _ = run_id;
        Ok(None)
    }
    /// Forgets it: the run ended.
    async fn unpark(&self, run_id: &str) -> anyhow::Result<()> {
        let _ = run_id;
        Ok(())
    }
}

/// Removes sandboxes by label, for the sweep. The Docker provider does it.
#[async_trait]
pub trait Sandboxes: Send + Sync {
    async fn remove_where(&self, labels: &BTreeMap<String, String>) -> anyhow::Result<usize>;
    /// Removes the sandboxes with all of `labels` except sessions' (contracts/agent-runs.md,
    /// "Sessions"): those whose `dev.otterflo.session` label is in `live`. A provider that can't
    /// tell them apart removes them all, so their sessions start over with new sandboxes.
    async fn remove_left_behind(
        &self,
        labels: &BTreeMap<String, String>,
        live: &std::collections::HashSet<String>,
    ) -> anyhow::Result<usize> {
        let _ = live;
        self.remove_where(labels).await
    }
}

#[async_trait]
impl Sandboxes for crate::docker::DockerProvider {
    async fn remove_where(&self, labels: &BTreeMap<String, String>) -> anyhow::Result<usize> {
        Ok(crate::docker::DockerProvider::remove_where(self, labels).await?)
    }

    async fn remove_left_behind(
        &self,
        labels: &BTreeMap<String, String>,
        live: &std::collections::HashSet<String>,
    ) -> anyhow::Result<usize> {
        Ok(crate::docker::DockerProvider::remove_left_behind(self, labels, live).await?)
    }
}

pub struct RedisStore {
    redis: redis::aio::ConnectionManager,
}

impl RedisStore {
    pub fn new(redis: redis::aio::ConnectionManager) -> Self {
        Self { redis }
    }
}

#[async_trait]
impl RunStore for RedisStore {
    async fn claim(&self, run_id: &str, owner: &str) -> anyhow::Result<bool> {
        let mut redis = self.redis.clone();
        let set: Option<String> = redis::cmd("SET")
            .arg(format!("{CLAIM_PREFIX}{run_id}"))
            .arg(owner)
            .arg("NX")
            .arg("EX")
            .arg(CLAIM_SECONDS)
            .query_async(&mut redis)
            .await?;
        Ok(set.is_some())
    }

    async fn open(&self, record: &RunRecord) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        let _: i64 = redis::cmd("HSET")
            .arg(RUNS_KEY)
            .arg(&record.run_id)
            .arg(serde_json::to_string(record)?)
            .query_async(&mut redis)
            .await?;
        Ok(())
    }

    async fn close(&self, run_id: &str) -> anyhow::Result<bool> {
        let mut redis = self.redis.clone();
        let removed: i64 = redis::cmd("HDEL")
            .arg(RUNS_KEY)
            .arg(run_id)
            .query_async(&mut redis)
            .await?;
        Ok(removed == 1)
    }

    async fn list(&self) -> anyhow::Result<Vec<RunRecord>> {
        let mut redis = self.redis.clone();
        let all: HashMap<String, String> = redis::cmd("HGETALL")
            .arg(RUNS_KEY)
            .query_async(&mut redis)
            .await?;
        Ok(all
            .values()
            .filter_map(|value| serde_json::from_str(value).ok())
            .collect())
    }

    async fn heartbeat(&self, owner: &str, now_ms: i64) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        let _: i64 = redis::cmd("HSET")
            .arg(ALIVE_KEY)
            .arg(owner)
            .arg(now_ms)
            .query_async(&mut redis)
            .await?;
        Ok(())
    }

    async fn heartbeats(&self) -> anyhow::Result<HashMap<String, i64>> {
        let mut redis = self.redis.clone();
        let all: HashMap<String, String> = redis::cmd("HGETALL")
            .arg(ALIVE_KEY)
            .query_async(&mut redis)
            .await?;
        Ok(all
            .into_iter()
            .filter_map(|(owner, at)| at.parse().ok().map(|at| (owner, at)))
            .collect())
    }

    async fn withdraw(&self, owner: &str) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        let _: i64 = redis::cmd("HDEL")
            .arg(ALIVE_KEY)
            .arg(owner)
            .query_async(&mut redis)
            .await?;
        Ok(())
    }

    async fn set_stopping(&self, owner: &str, stopping: bool) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        let key = format!("{STOPPING_PREFIX}{owner}");
        if stopping {
            let _: String = redis::cmd("SET")
                .arg(key)
                .arg(1)
                .arg("EX")
                .arg(STOPPING_SECONDS)
                .query_async(&mut redis)
                .await?;
        } else {
            let _: i64 = redis::cmd("DEL").arg(key).query_async(&mut redis).await?;
        }
        Ok(())
    }

    async fn is_stopping(&self, owner: &str) -> anyhow::Result<bool> {
        let mut redis = self.redis.clone();
        let found: i64 = redis::cmd("EXISTS")
            .arg(format!("{STOPPING_PREFIX}{owner}"))
            .query_async(&mut redis)
            .await?;
        Ok(found == 1)
    }

    async fn park(&self, run_id: &str, parked: &ParkedRun) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        let _: String = redis::cmd("SET")
            .arg(format!("{PARKED_PREFIX}{run_id}"))
            .arg(serde_json::to_string(parked)?)
            .arg("EX")
            .arg(PARKED_SECONDS)
            .query_async(&mut redis)
            .await?;
        Ok(())
    }

    async fn parked(&self, run_id: &str) -> anyhow::Result<Option<ParkedRun>> {
        let mut redis = self.redis.clone();
        let found: Option<String> = redis::cmd("GET")
            .arg(format!("{PARKED_PREFIX}{run_id}"))
            .query_async(&mut redis)
            .await?;
        Ok(found.and_then(|text| serde_json::from_str(&text).ok()))
    }

    async fn unpark(&self, run_id: &str) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        let _: i64 = redis::cmd("DEL")
            .arg(format!("{PARKED_PREFIX}{run_id}"))
            .query_async(&mut redis)
            .await?;
        Ok(())
    }
}

/// Records kept in memory, for tests.
#[derive(Default)]
pub struct MemoryStore {
    pub claims: Mutex<Vec<String>>,
    pub runs: Mutex<HashMap<String, RunRecord>>,
    pub alive: Mutex<HashMap<String, i64>>,
    pub stopping: Mutex<Vec<String>>,
    pub parked: Mutex<HashMap<String, ParkedRun>>,
}

#[async_trait]
impl RunStore for MemoryStore {
    async fn claim(&self, run_id: &str, _owner: &str) -> anyhow::Result<bool> {
        let mut claims = self.claims.lock().unwrap();
        if claims.iter().any(|c| c == run_id) {
            return Ok(false);
        }
        claims.push(run_id.into());
        Ok(true)
    }
    async fn open(&self, record: &RunRecord) -> anyhow::Result<()> {
        self.runs
            .lock()
            .unwrap()
            .insert(record.run_id.clone(), record.clone());
        Ok(())
    }
    async fn close(&self, run_id: &str) -> anyhow::Result<bool> {
        Ok(self.runs.lock().unwrap().remove(run_id).is_some())
    }
    async fn list(&self) -> anyhow::Result<Vec<RunRecord>> {
        Ok(self.runs.lock().unwrap().values().cloned().collect())
    }
    async fn heartbeat(&self, owner: &str, now_ms: i64) -> anyhow::Result<()> {
        self.alive.lock().unwrap().insert(owner.into(), now_ms);
        Ok(())
    }
    async fn heartbeats(&self) -> anyhow::Result<HashMap<String, i64>> {
        Ok(self.alive.lock().unwrap().clone())
    }
    async fn withdraw(&self, owner: &str) -> anyhow::Result<()> {
        self.alive.lock().unwrap().remove(owner);
        Ok(())
    }
    async fn set_stopping(&self, owner: &str, stopping: bool) -> anyhow::Result<()> {
        let mut all = self.stopping.lock().unwrap();
        all.retain(|o| o != owner);
        if stopping {
            all.push(owner.into());
        }
        Ok(())
    }
    async fn is_stopping(&self, owner: &str) -> anyhow::Result<bool> {
        Ok(self.stopping.lock().unwrap().iter().any(|o| o == owner))
    }
    async fn park(&self, run_id: &str, parked: &ParkedRun) -> anyhow::Result<()> {
        self.parked
            .lock()
            .unwrap()
            .insert(run_id.into(), parked.clone());
        Ok(())
    }
    async fn parked(&self, run_id: &str) -> anyhow::Result<Option<ParkedRun>> {
        Ok(self.parked.lock().unwrap().get(run_id).cloned())
    }
    async fn unpark(&self, run_id: &str) -> anyhow::Result<()> {
        self.parked.lock().unwrap().remove(run_id);
        Ok(())
    }
}

/// Waits, at most `limit`, while an earlier process with this runner's name is still stopping
/// (a quick restart), so the runs it is ending aren't ended twice. True if it had to give up.
pub async fn wait_while_stopping(
    store: &dyn RunStore,
    me: &str,
    limit: std::time::Duration,
) -> bool {
    let deadline = tokio::time::Instant::now() + limit;
    while store.is_stopping(me).await.unwrap_or(false) {
        if tokio::time::Instant::now() >= deadline {
            return true;
        }
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }
    false
}

/// What a run says when its runner stopped without ending it (it crashed or was killed).
pub fn lost_message(agent: &str) -> String {
    format!(
        "The runner stopped while {agent} was working on this run. It can't pick up where it left off yet, so start the run again."
    )
}

/// What a run says when its runner stops on purpose (a deploy, a restart).
pub fn interrupted_message(agent: &str, saved_files: usize) -> String {
    let saved = match saved_files {
        0 => String::new(),
        1 => " The file it changed was saved.".into(),
        n => format!(" The {n} files it changed were saved."),
    };
    format!(
        "The runner stopped while {agent} was working on this run. It can't pick up where it left off yet, so start the run again.{saved}"
    )
}

async fn end(writer: &dyn EventWriter, record: &RunRecord) {
    let data = json!({ "error": lost_message(&record.agent) });
    if let Err(error) = writer.write(&record.run_id, "run.failed", &data).await {
        tracing::warn!("Run {}: could not end it: {error}", record.run_id);
    }
}

/// On startup: ends the runs this runner still has on record, and removes every sandbox it
/// started except its sessions' (`live`: their `dev.otterflo.session` labels). Returns the runs
/// it ended.
pub async fn end_own_runs(
    store: &dyn RunStore,
    writer: &dyn EventWriter,
    sandboxes: Option<&dyn Sandboxes>,
    me: &str,
    live: &std::collections::HashSet<String>,
) -> anyhow::Result<Vec<String>> {
    let mut ended = Vec::new();
    for record in store.list().await? {
        if record.owner == me && store.close(&record.run_id).await? {
            end(writer, &record).await;
            ended.push(record.run_id);
        }
    }
    if let Some(sandboxes) = sandboxes {
        let labels = BTreeMap::from([(RUNNER_LABEL.to_string(), me.to_string())]);
        match sandboxes.remove_left_behind(&labels, live).await {
            Ok(0) => {}
            Ok(removed) => tracing::info!("Removed {removed} sandbox(es) this runner left behind"),
            Err(error) => {
                tracing::warn!("Could not remove the sandboxes this runner left behind: {error}")
            }
        }
    }
    Ok(ended)
}

/// Ends the runs of runners whose heartbeat stopped, and removes their sandboxes. Whichever
/// runner forgets a run first ends it, so it ends once.
pub async fn end_stale_runs(
    store: &dyn RunStore,
    writer: &dyn EventWriter,
    sandboxes: Option<&dyn Sandboxes>,
    me: &str,
    now_ms: i64,
) -> anyhow::Result<Vec<String>> {
    let beats = store.heartbeats().await?;
    let mut ended = Vec::new();
    for record in store.list().await? {
        if record.owner == me {
            continue;
        }
        let last = beats
            .get(&record.owner)
            .copied()
            .unwrap_or(record.started_at);
        if now_ms - last <= STALE_MS || !store.close(&record.run_id).await? {
            continue;
        }
        end(writer, &record).await;
        if let Some(sandboxes) = sandboxes {
            let labels = BTreeMap::from([("dev.otterflo.run".to_string(), record.run_id.clone())]);
            let _ = sandboxes.remove_where(&labels).await;
        }
        ended.push(record.run_id);
    }
    Ok(ended)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::MemoryEvents;
    use std::sync::Arc;
    use std::time::Duration;

    #[derive(Default)]
    struct FakeSandboxes {
        removed: Mutex<Vec<BTreeMap<String, String>>>,
    }

    #[async_trait]
    impl Sandboxes for FakeSandboxes {
        async fn remove_where(&self, labels: &BTreeMap<String, String>) -> anyhow::Result<usize> {
            self.removed.lock().unwrap().push(labels.clone());
            Ok(1)
        }
    }

    fn record(run: &str, owner: &str, started_at: i64) -> RunRecord {
        RunRecord {
            run_id: run.into(),
            owner: owner.into(),
            agent: "OpenCode".into(),
            harness: "opencode".into(),
            started_at,
            lease: None,
        }
    }

    #[tokio::test]
    async fn claims_a_run_once() {
        let store = MemoryStore::default();
        assert!(store.claim("run-1", "runner-a").await.unwrap());
        assert!(!store.claim("run-1", "runner-b").await.unwrap());
        store.open(&record("run-1", "runner-a", 0)).await.unwrap();
        // Forgetting a finished run doesn't free its claim: a redelivered entry can't start it again.
        assert!(store.close("run-1").await.unwrap());
        assert!(!store.close("run-1").await.unwrap());
        assert!(!store.claim("run-1", "runner-a").await.unwrap());
    }

    /// contracts/agent-swarms.md, "Waiting and waking": each wake of a lead is a claim of its
    /// own, and a parked lead's carry-over waits for its next claim.
    #[tokio::test]
    async fn claims_each_wake_of_a_lead_once_and_keeps_what_it_carries() {
        let store = MemoryStore::default();
        assert!(
            store
                .claim(&claim_key("run-1", None), "runner-a")
                .await
                .unwrap()
        );
        assert_eq!(claim_key("run-1", Some(2)), "run-1:turn:2");
        assert!(
            store
                .claim(&claim_key("run-1", Some(2)), "runner-b")
                .await
                .unwrap()
        );
        assert!(
            !store
                .claim(&claim_key("run-1", Some(2)), "runner-a")
                .await
                .unwrap()
        );
        assert!(
            store
                .claim(&claim_key("run-1", Some(3)), "runner-a")
                .await
                .unwrap()
        );

        assert_eq!(store.parked("run-1").await.unwrap(), None);
        let parked = ParkedRun {
            turn: 2,
            carried: crate::turns::Carried {
                input_tokens: 10,
                output_tokens: 2,
                cost_cents: Some(0.5),
                working_seconds: 30,
                spent_cents: 0.5,
            },
            changed_files: vec!["/Marketing/plan.md".into()],
            ..ParkedRun::default()
        };
        store.park("run-1", &parked).await.unwrap();
        assert_eq!(store.parked("run-1").await.unwrap(), Some(parked.clone()));
        // As Redis keeps it.
        let text = serde_json::to_string(&parked).unwrap();
        assert!(
            text.contains(r#""changedFiles":["/Marketing/plan.md"]"#),
            "{text}"
        );
        assert_eq!(serde_json::from_str::<ParkedRun>(&text).unwrap(), parked);
        store.unpark("run-1").await.unwrap();
        assert_eq!(store.parked("run-1").await.unwrap(), None);
    }

    #[tokio::test]
    async fn on_startup_ends_its_own_runs_clearly_and_removes_its_sandboxes() {
        let store = MemoryStore::default();
        store.open(&record("run-1", "runner-a", 0)).await.unwrap();
        store.open(&record("run-2", "runner-b", 0)).await.unwrap();
        let events = MemoryEvents::default();
        let sandboxes = FakeSandboxes::default();
        let ended = end_own_runs(
            &store,
            &events,
            Some(&sandboxes),
            "runner-a",
            &Default::default(),
        )
        .await
        .unwrap();
        assert_eq!(ended, ["run-1"]);
        assert_eq!(
            events.of("run-1"),
            vec![(
                "run.failed".to_string(),
                json!({ "error": "The runner stopped while OpenCode was working on this run. It can't pick up where it left off yet, so start the run again." })
            )]
        );
        // Another runner's run is left alone; this runner's sandboxes all go.
        assert!(events.of("run-2").is_empty());
        assert_eq!(
            store.list().await.unwrap(),
            vec![record("run-2", "runner-b", 0)]
        );
        assert_eq!(
            *sandboxes.removed.lock().unwrap(),
            vec![BTreeMap::from([(
                RUNNER_LABEL.to_string(),
                "runner-a".to_string()
            )])]
        );
    }

    #[tokio::test]
    async fn ends_the_runs_of_a_runner_that_went_quiet_once() {
        let store = MemoryStore::default();
        store.open(&record("quiet", "runner-b", 0)).await.unwrap();
        store.open(&record("alive", "runner-c", 0)).await.unwrap();
        store.open(&record("mine", "runner-a", 0)).await.unwrap();
        store.heartbeat("runner-a", 100_000).await.unwrap();
        store.heartbeat("runner-b", 1_000).await.unwrap();
        store.heartbeat("runner-c", 100_000).await.unwrap();
        let events = MemoryEvents::default();
        let sandboxes = FakeSandboxes::default();
        let now = 100_000;
        let ended = end_stale_runs(&store, &events, Some(&sandboxes), "runner-a", now)
            .await
            .unwrap();
        assert_eq!(ended, ["quiet"]);
        assert_eq!(events.of("quiet")[0].0, "run.failed");
        assert_eq!(
            *sandboxes.removed.lock().unwrap(),
            vec![BTreeMap::from([(
                "dev.otterflo.run".to_string(),
                "quiet".to_string()
            )])]
        );
        // A second sweep, here or in another runner, finds nothing more to end.
        assert!(
            end_stale_runs(&store, &events, Some(&sandboxes), "runner-c", now)
                .await
                .unwrap()
                .is_empty()
        );
        assert_eq!(events.of("quiet").len(), 1);
        // A runner that never sent a heartbeat goes quiet from when its run started.
        store.open(&record("silent", "runner-d", 0)).await.unwrap();
        assert_eq!(
            end_stale_runs(&store, &events, None, "runner-a", now)
                .await
                .unwrap(),
            ["silent"]
        );
    }

    #[test]
    fn says_what_happens_when_a_runner_stops() {
        assert_eq!(
            interrupted_message("OpenCode", 0),
            "The runner stopped while OpenCode was working on this run. It can't pick up where it left off yet, so start the run again."
        );
        assert!(interrupted_message("Claude Code", 1).ends_with("The file it changed was saved."));
        assert!(interrupted_message("Codex", 2).ends_with("The 2 files it changed were saved."));
    }

    #[tokio::test(start_paused = true)]
    async fn a_restart_waits_while_the_last_process_is_still_stopping() {
        let store = Arc::new(MemoryStore::default());
        assert!(!wait_while_stopping(store.as_ref(), "runner-a", Duration::from_secs(30)).await);
        // The last process ends its runs, then says it is done.
        store.set_stopping("runner-a", true).await.unwrap();
        let done = store.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(4)).await;
            done.set_stopping("runner-a", false).await.unwrap();
        });
        let started = tokio::time::Instant::now();
        assert!(!wait_while_stopping(store.as_ref(), "runner-a", Duration::from_secs(30)).await);
        assert!(started.elapsed() >= Duration::from_secs(4));
        // A stop cut short leaves the mark until it lapses: the wait gives up in time.
        store.set_stopping("runner-a", true).await.unwrap();
        assert!(wait_while_stopping(store.as_ref(), "runner-a", Duration::from_secs(30)).await);
        // Other runners' stops don't matter.
        assert!(!wait_while_stopping(store.as_ref(), "runner-b", Duration::from_secs(30)).await);
    }
}
