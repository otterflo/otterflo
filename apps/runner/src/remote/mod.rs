//! The runner in remote mode (`otterflo-runner remote`, contracts/remote-runners.md): on a
//! customer's own server or Mac, it dials out to the API over HTTPS with a runner token for one
//! workspace, and never accepts a connection. It is not trusted: it sees only the runs sent to
//! it, and each run's calls carry that run's lease alone.
//!
//! A run goes the same way as on a server runner (`Coding::run`: the sandbox, the model proxy,
//! approvals, budgets, stops and save-back); only where its work comes from and where its events
//! and calls go differ:
//!
//! | | Server runner | Remote runner |
//! |---|---|---|
//! | Work | `otterflo:runs` in Redis | the work poll ([`client::Channel::work`]) |
//! | Claims | a key in Redis, then the context | `POST …/claim`, which mints the run's lease |
//! | Context, storage tokens, approvals, slices | `/internal/runs`, service token | `/v1/runner/runs`, the run's lease |
//! | Events | `otterflo:run-events` | `POST …/events`, the run's lease |
//! | Stops, answers, holds, a plan's rules | `otterflo:run-control` | control items in the work poll |
//! | MCP | the sandbox gateway | this runner's proxy, relaying `/mcp` with the lease |
//! | Model keys | the workspace's (from the context) | its own ([`crate::coding::LocalKeys`]) |
//! | Data sources | requests from Redis, with their connection | requests from the poll, connections from its own file |
//! | Its record | Redis | `runs.json` in its data folder ([`store::FileStore`]) |

pub mod client;
pub mod relay;
pub mod sessions;
pub mod sources;
pub mod store;

use self::client::{Channel, Heartbeat, Hello, RemoteEvents, RemoteRuns, RunnerInfo, WorkItem};
use self::relay::LeaseRelay;
use self::store::FileStore;
use crate::api::{Api, ApiError};
use crate::coding::{Coding, DevKeys, Networks, parse_images, redeliver};
use crate::config::{Config, RemoteSettings};
use crate::docker::DockerProvider;
use crate::events::{EventSink, EventWriter};
use crate::protocol::Control;
use crate::proxy::{ModelProxy, ProxyOptions};
use crate::records::{RUNNER_LABEL, RunRecord, RunStore};
use crate::runner::{
    RunnerApprovals, apply_control, default_images, docker_provider, refresh_harnesses,
};
use crate::segment::{Segment, StopReason};
use crate::sources::postgres::Postgres;
use crate::sources::protocol::reply_json;
use crate::sources::{CONCURRENCY as SOURCE_CONCURRENCY, serve_request};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;
use tokio_util::task::TaskTracker;

const HEARTBEAT: Duration = Duration::from_secs(15);
const SWEEP: Duration = Duration::from_secs(30);
const IMAGES: Duration = Duration::from_secs(60);
const SHUTDOWN_WAIT: Duration = Duration::from_secs(15);
/// The longest wait between tries while the API is out of reach.
const MAX_BACKOFF: Duration = Duration::from_secs(30);

/// What a run says when its remote runner restarted while it was working on it.
pub fn restarted_message(agent: &str) -> String {
    format!("The runner restarted while {agent} was working on this run. Start the run again.")
}

/// What the runner says when the API refuses its token.
pub fn revoked_message(api: &str) -> String {
    format!(
        "The API at {api} refused this runner's token: it was revoked, or it is not valid. Create a new runner token and start the runner with it."
    )
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// The runs of this process: at work, and claimed but not yet started.
#[derive(Default)]
struct Local {
    active: HashMap<String, Arc<Segment>>,
    starting: HashSet<String>,
    /// Stops that came for runs still starting: they stop as soon as they start.
    stops: HashSet<String>,
}

pub struct RemoteRunner {
    config: Config,
    settings: RemoteSettings,
    me: RunnerInfo,
    channel: Channel,
    runs: Arc<RemoteRuns>,
    store: Arc<FileStore>,
    /// Its sessions' records (`sessions.json`), with Docker.
    session_store: Option<Arc<sessions::FileSessionStore>>,
    coding: Arc<Coding>,
    provider: Option<Arc<DockerProvider>>,
    images: HashMap<String, String>,
    docker_up: AtomicBool,
    local: Mutex<Local>,
    approvals: Arc<RunnerApprovals>,
    postgres: Postgres,
    permits: Arc<Semaphore>,
    heartbeat_every: Duration,
    shutdown: CancellationToken,
    revoked: CancellationToken,
    revoked_reason: Mutex<Option<String>>,
    tasks: TaskTracker,
    loops: TaskTracker,
}

/// Says hello until the API answers: it may be down while this machine starts. A refused token
/// ends it.
async fn hello(channel: &Channel, heartbeat: &Heartbeat, api: &str) -> anyhow::Result<Hello> {
    let mut backoff = Duration::from_secs(2);
    loop {
        match channel.heartbeat(heartbeat).await {
            Ok(hello) => return Ok(hello),
            Err(error) if error.status == 401 || error.status == 403 => {
                anyhow::bail!("{}", revoked_message(api))
            }
            Err(error) => {
                tracing::warn!(
                    "Remote runner: the API isn't answering yet ({}); trying again in {} s",
                    error.message,
                    backoff.as_secs()
                );
                tokio::time::sleep(backoff).await;
                backoff = (backoff * 2).min(MAX_BACKOFF);
            }
        }
    }
}

impl RemoteRunner {
    /// Reads its record, says hello to the API (which tells it who it is), and starts its model
    /// proxy with the MCP relay.
    pub async fn connect(config: Config) -> anyhow::Result<Arc<RemoteRunner>> {
        let provider = docker_provider(&config);
        RemoteRunner::connect_with(config, provider).await
    }

    /// As `connect`, with the sandbox provider given (tests run without Docker).
    pub async fn connect_with(
        config: Config,
        provider: Option<Arc<DockerProvider>>,
    ) -> anyhow::Result<Arc<RemoteRunner>> {
        let settings = config
            .remote
            .clone()
            .ok_or_else(|| anyhow::anyhow!("The runner is not configured for remote mode."))?;
        crate::remote::store::data_dir(&settings.data_dir)?;
        let store = Arc::new(FileStore::open(&settings.data_dir.join("runs.json"))?);
        let channel = Channel::new(&settings.api_url, &settings.token)?;
        let runs = RemoteRuns::new(&settings.api_url)?;
        let first = Heartbeat {
            version: env!("CARGO_PKG_VERSION").into(),
            models: settings.keys.providers(),
            sources: sources::source_ids(&settings.sources_file),
            runs: store
                .list()
                .await?
                .into_iter()
                .map(|record| record.run_id)
                .collect(),
            ..Heartbeat::default()
        };
        let hello = hello(&channel, &first, &settings.api_url).await?;
        let consumer = format!("remote-{}", hello.runner.id);
        let proxy = Arc::new(
            ModelProxy::start(ProxyOptions {
                host: config.proxy_host.clone(),
                port: config.proxy_port,
                public_url: Some(config.proxy_url.clone()),
                allow_private: config.allow_private,
                relay: Some(Arc::new(LeaseRelay::new(runs.clone())?)),
            })
            .await?,
        );
        let writer: Arc<dyn EventWriter> = Arc::new(RemoteEvents::new(runs.clone()));
        let api: Arc<dyn Api> = runs.clone();
        // Sessions, with Docker's pause (contracts/run-locations.md, "Sessions on a server").
        let session_store = match &provider {
            Some(_) => Some(Arc::new(sessions::FileSessionStore::open(
                &settings.data_dir,
            )?)),
            None => None,
        };
        let session_api: Arc<dyn Api> = Arc::new(sessions::RunnerSessionsApi {
            channel: Arc::new(Channel::new(&settings.api_url, &settings.token)?),
        });
        // The workspace view on this server's host, through its view helper (host_view.rs).
        let host_views = match (&provider, config.workspace_view) {
            (Some(_), crate::workspace_view::Mode::Fuse) => {
                let helper = std::env::var("VIEW_HELPER_SOCKET")
                    .unwrap_or_else(|_| crate::view_helper::SOCKET.to_string());
                crate::host_view::HostViews::start(
                    &settings.data_dir,
                    std::path::Path::new(&helper),
                    &|name| std::env::var(name).ok(),
                )
                .await
            }
            _ => None,
        };
        // The registry proxy, for sandboxes on an internal network of their own: the package
        // registries, and a task's repos on the deployment's git proxy (contracts/run-locations.md,
        // "Repos on a server").
        let registry = match (&provider, config.per_run) {
            (Some(_), true) => {
                crate::registry_proxy::start_from_config(&config, &|name| std::env::var(name).ok())
                    .await?
            }
            _ => None,
        };
        let runner_sessions = match (&provider, &session_store) {
            (Some(provider), Some(store)) => Some(Arc::new(crate::sessions::Sessions::new(
                store.clone(),
                provider.clone(),
                Some(session_api),
                &consumer,
                "docker",
                config.sessions,
            ))),
            _ => None,
        };
        let coding = Arc::new(Coding {
            api: api.clone(),
            writer,
            proxy,
            harnesses: Mutex::new(HashMap::new()),
            // Never the development keys: a remote runner calls models with its own.
            keys: DevKeys::default(),
            local_keys: Some(settings.keys.clone()),
            anthropic_url: config.anthropic_url.clone(),
            // `<MODEL_PROXY_URL>/mcp`: the relay.
            mcp_url: config.mcp_url.clone(),
            // The context's: the storage service's public address.
            storage_url: None,
            networks: if config.per_run {
                Networks::PerRun {
                    egress: config.egress,
                }
            } else {
                Networks::EgressOnly
            },
            allow_private: config.allow_private,
            consumer,
            undelivered: Mutex::default(),
            // A run gets its session's sandbox when its context names one.
            sessions: runner_sessions,
            // No git proxy of its own: a task's repos come through the deployment's
            // (contracts/run-locations.md, "Repos on a server").
            git: None,
            server_repos: true,
            view: host_views.as_ref().map(|views| views.proxy.clone()),
            host_view: host_views,
            registry,
            helpers_yield: config.helpers_yield,
            // A parked lead's carry-over, in its record file: its wake comes back to this runner.
            parked: Some(store.clone()),
        });
        let images = parse_images(config.images.as_deref(), &default_images());
        tracing::info!(
            "Remote runner {} ({}) for workspace {}, as {}",
            hello.runner.name,
            hello.runner.id,
            hello.runner.workspace_id,
            coding.consumer
        );
        Ok(Arc::new(RemoteRunner {
            heartbeat_every: hello
                .heartbeat_seconds
                .filter(|s| (5..=60).contains(s))
                .map(Duration::from_secs)
                .unwrap_or(HEARTBEAT),
            me: hello.runner,
            channel,
            approvals: Arc::new(RunnerApprovals::new(api)),
            postgres: Postgres::new(config.allow_private_sources),
            permits: Arc::new(Semaphore::new(SOURCE_CONCURRENCY)),
            settings,
            runs,
            store,
            session_store,
            coding,
            provider,
            images,
            docker_up: AtomicBool::new(false),
            local: Mutex::default(),
            shutdown: CancellationToken::new(),
            revoked: CancellationToken::new(),
            revoked_reason: Mutex::new(None),
            tasks: TaskTracker::new(),
            loops: TaskTracker::new(),
            config,
        }))
    }

    pub fn me(&self) -> &RunnerInfo {
        &self.me
    }

    pub fn coding(&self) -> &Arc<Coding> {
        &self.coding
    }

    /// Ends the runs it had on record, removes the sandboxes it left behind, and starts working.
    pub async fn start(self: &Arc<Self>) -> anyhow::Result<()> {
        self.refresh().await;
        self.beat().await;
        let ended = self.end_orphans().await;
        for run in &ended {
            tracing::warn!(
                "Run {run}: ended, because this runner restarted while it was working on it"
            );
        }
        if let Some(provider) = &self.provider {
            let labels = BTreeMap::from([(RUNNER_LABEL.to_string(), self.coding.consumer.clone())]);
            // Its sessions' sandboxes stay, paused, for their next runs.
            let live = match &self.coding.sessions {
                Some(sessions) => sessions.live_labels().await.unwrap_or_default(),
                None => Default::default(),
            };
            match provider.remove_left_behind(&labels, &live).await {
                Ok(0) => {}
                Ok(removed) => {
                    tracing::info!("Removed {removed} sandbox(es) this runner left behind")
                }
                Err(error) => tracing::warn!(
                    "Could not remove the sandboxes this runner left behind: {}",
                    error.message
                ),
            }
        }
        let me = self.clone();
        self.loops.spawn(async move { me.work_loop().await });
        let me = self.clone();
        self.loops.spawn(async move {
            me.clone()
                .every(me.heartbeat_every, |me| async move { me.beat().await })
                .await
        });
        let me = self.clone();
        self.loops.spawn(async move {
            me.every(IMAGES, |me| async move { me.refresh().await })
                .await
        });
        let me = self.clone();
        self.loops
            .spawn(async move { me.every(SWEEP, |me| async move { me.sweep().await }).await });
        if self.coding.sessions.is_some() {
            let me = self.clone();
            self.loops.spawn(async move {
                me.every(crate::sessions::SWEEP_EVERY, |me| async move {
                    me.sweep_sessions().await
                })
                .await
            });
        }
        tracing::info!(
            "Remote runner {} is running ({} runs at once)",
            self.me.name,
            self.config.concurrency
        );
        Ok(())
    }

    async fn every<F, Fut>(self: Arc<Self>, period: Duration, work: F)
    where
        F: Fn(Arc<Self>) -> Fut,
        Fut: std::future::Future<Output = ()>,
    {
        let mut ticks = tokio::time::interval(period);
        ticks.tick().await;
        loop {
            tokio::select! {
                _ = ticks.tick() => work(self.clone()).await,
                _ = self.shutdown.cancelled() => return,
            }
        }
    }

    /// Waits until the API refuses this runner's token; why.
    pub async fn revoked(&self) -> String {
        self.revoked.cancelled().await;
        self.revoked_reason
            .lock()
            .unwrap()
            .clone()
            .unwrap_or_else(|| revoked_message(&self.settings.api_url))
    }

    /// The API refused the token: its runs were ended there. Stop them here and stop working.
    fn revoke(&self) {
        if self.revoked.is_cancelled() {
            return;
        }
        let reason = revoked_message(&self.settings.api_url);
        tracing::error!("{reason}");
        *self.revoked_reason.lock().unwrap() = Some(reason);
        let active: Vec<Arc<Segment>> = self
            .local
            .lock()
            .unwrap()
            .active
            .values()
            .cloned()
            .collect();
        for segment in active {
            segment.abort(StopReason::Stop);
        }
        self.revoked.cancel();
        self.shutdown.cancel();
    }

    /// Stops working, ends the runs in progress as interrupted, and waits a little for them.
    pub async fn stop(&self) {
        self.shutdown.cancel();
        let active: Vec<Arc<Segment>> = self
            .local
            .lock()
            .unwrap()
            .active
            .values()
            .cloned()
            .collect();
        if !self.revoked.is_cancelled() {
            for segment in active {
                segment.abort(StopReason::Shutdown);
            }
        }
        self.tasks.close();
        if tokio::time::timeout(SHUTDOWN_WAIT, self.tasks.wait())
            .await
            .is_err()
        {
            tracing::warn!(
                "Some runs did not end within {} seconds",
                SHUTDOWN_WAIT.as_secs()
            );
        }
        self.loops.close();
        let _ = tokio::time::timeout(Duration::from_secs(5), self.loops.wait()).await;
        self.coding.proxy.stop();
    }

    // --- what it reports -----------------------------------------------------------------------

    async fn refresh(&self) {
        if let Some(provider) = &self.provider {
            let provider: Arc<dyn crate::backend::Backend> = provider.clone();
            refresh_harnesses(&provider, &self.images, &self.coding, &self.docker_up).await;
        }
    }

    /// The runs this process holds: at work, starting, and on record.
    async fn held(&self) -> Vec<String> {
        let mut held: BTreeSet<String> = {
            let local = self.local.lock().unwrap();
            local
                .active
                .keys()
                .chain(local.starting.iter())
                .cloned()
                .collect()
        };
        if let Ok(records) = self.store.list().await {
            held.extend(records.into_iter().map(|record| record.run_id));
        }
        held.into_iter().collect()
    }

    pub async fn heartbeat_body(&self) -> Heartbeat {
        let mut agents: Vec<String> = self
            .coding
            .harnesses
            .lock()
            .unwrap()
            .keys()
            .cloned()
            .collect();
        agents.sort();
        Heartbeat {
            version: env!("CARGO_PKG_VERSION").into(),
            agents,
            models: self.settings.keys.providers(),
            sandbox: self.provider.is_some() && self.docker_up.load(Ordering::SeqCst),
            sources: sources::source_ids(&self.settings.sources_file),
            runs: self.held().await,
            sessions: self.coding.sessions.is_some(),
            view: self.coding.view.is_some(),
        }
    }

    /// Pauses idle sessions, ends old ones and those the API ended, as server runners do. This
    /// runner is the only one holding them.
    async fn sweep_sessions(&self) {
        let Some(sessions) = &self.coding.sessions else {
            return;
        };
        let heartbeats = HashMap::from([(
            self.coding.consumer.clone(),
            chrono::Utc::now().timestamp_millis(),
        )]);
        let network = match self.coding.networks {
            Networks::PerRun { .. } => crate::sandbox::SandboxNetwork::Internal,
            Networks::EgressOnly => crate::sandbox::SandboxNetwork::Egress,
        };
        let targets: Vec<crate::sessions::WarmTarget> = self
            .coding
            .harnesses
            .lock()
            .unwrap()
            .iter()
            .map(|(id, harness)| crate::sessions::WarmTarget {
                harness: id.clone(),
                image: harness.image().to_string(),
                workdir: crate::coding::SANDBOX_WORKDIR.into(),
                network,
                labels: BTreeMap::from([
                    (RUNNER_LABEL.to_string(), self.coding.consumer.clone()),
                    ("dev.otterflo.harness".to_string(), id.clone()),
                ]),
            })
            .collect();
        sessions.sweep(&heartbeats, &targets).await;
        // Views on this host that no session holds and no run uses any more go.
        if let Some(host) = &self.coding.host_view {
            let live = sessions.live_labels().await.unwrap_or_default();
            let busy: HashSet<String> = {
                let local = self.local.lock().unwrap();
                local
                    .active
                    .keys()
                    .chain(local.starting.iter())
                    .cloned()
                    .collect()
            };
            for key in host.keys() {
                if !live.contains(&key) && !busy.contains(&key) {
                    tracing::info!("The workspace view {key} is no one's any more; it goes");
                    host.remove(&key).await;
                }
            }
        }
    }

    async fn beat(&self) {
        let body = self.heartbeat_body().await;
        match self.channel.heartbeat(&body).await {
            Ok(_) => {}
            Err(error) if error.status == 401 => self.revoke(),
            Err(error) => tracing::warn!("Remote runner: heartbeat: {}", error.message),
        }
    }

    // --- work ----------------------------------------------------------------------------------

    /// Runs at work, and runs claimed but not started: a run waiting for a person keeps its
    /// sandbox but takes no place.
    fn busy(&self) -> usize {
        let local = self.local.lock().unwrap();
        local
            .active
            .values()
            .filter(|segment| !segment.waiting())
            .count()
            + local.starting.len()
    }

    async fn work_loop(self: Arc<Self>) {
        let mut cursor: Option<String> = None;
        let mut backoff = Duration::from_secs(1);
        while !self.shutdown.is_cancelled() {
            let room = self.busy() < self.config.concurrency;
            let polled = tokio::select! {
                polled = self.channel.work(client::WORK_WAIT_SECONDS, cursor.as_deref(), room) => polled,
                _ = self.shutdown.cancelled() => break,
            };
            match polled {
                Ok(work) => {
                    backoff = Duration::from_secs(1);
                    cursor = Some(work.cursor);
                    for item in &work.items {
                        self.handle(WorkItem::parse(item));
                    }
                }
                Err(error) if error.status == 401 => {
                    self.revoke();
                    break;
                }
                Err(error) => {
                    tracing::warn!(
                        "Remote runner: the work poll failed ({}); trying again in {} s",
                        error.message,
                        backoff.as_secs()
                    );
                    tokio::select! {
                        _ = tokio::time::sleep(backoff) => {}
                        _ = self.shutdown.cancelled() => break,
                    }
                    backoff = (backoff * 2).min(MAX_BACKOFF);
                }
            }
        }
    }

    fn handle(self: &Arc<Self>, item: WorkItem) {
        match item {
            WorkItem::Run(run_id) => {
                {
                    let mut local = self.local.lock().unwrap();
                    let busy = local.active.values().filter(|s| !s.waiting()).count()
                        + local.starting.len();
                    if local.active.contains_key(&run_id)
                        || local.starting.contains(&run_id)
                        || busy >= self.config.concurrency
                    {
                        return;
                    }
                    local.starting.insert(run_id.clone());
                }
                let me = self.clone();
                self.tasks.spawn(async move { me.take_run(run_id).await });
            }
            WorkItem::Control(control) => self.control(control),
            WorkItem::EndSession { id, reason } => {
                tracing::info!(
                    "Session {id}: the API ended it ({}); its sandbox goes",
                    reason.as_deref().unwrap_or("no reason given")
                );
                if let Some(store) = &self.session_store
                    && let Err(error) = store.end(&id)
                {
                    tracing::warn!("Session {id}: could not record its end: {error}");
                }
            }
            WorkItem::Source(request) => {
                let me = self.clone();
                self.tasks.spawn(async move {
                    let Ok(permit) = me.permits.clone().acquire_owned().await else {
                        return;
                    };
                    me.serve_source(request).await;
                    drop(permit);
                });
            }
            WorkItem::Unknown => {}
        }
    }

    fn control(&self, control: Control) {
        let run_id = control.run_id().to_string();
        let local = {
            let mut local = self.local.lock().unwrap();
            let segment = local.active.get(&run_id).cloned();
            if segment.is_none()
                && matches!(control, Control::Stop { .. })
                && local.starting.contains(&run_id)
            {
                if let Some(from) = control.moved_from() {
                    crate::git_worktree::mark_moved(&run_id, &from);
                }
                local.stops.insert(run_id);
                return;
            }
            segment
        };
        apply_control(&control, local, &self.approvals);
    }

    /// Lets a run go: its record, its lease, and its place.
    async fn forget(&self, run_id: &str) {
        if let Err(error) = self.store.close(run_id).await {
            tracing::warn!("Run {run_id}: could not forget it: {error}");
        }
        self.runs.close(run_id);
        crate::git_worktree::forget_moved(run_id);
        let mut local = self.local.lock().unwrap();
        local.starting.remove(run_id);
        local.stops.remove(run_id);
    }

    /// Claims a run sent to it, reads its context with the run's lease, and runs it.
    async fn take_run(self: Arc<Self>, run_id: String) {
        let lease = match self.channel.claim(&run_id).await {
            Ok(lease) => lease,
            Err(error) => {
                if error.status == 401 {
                    self.revoke();
                }
                tracing::debug!("Run {run_id}: not claimed ({})", error.message);
                self.local.lock().unwrap().starting.remove(&run_id);
                return;
            }
        };
        if let Err(error) = self.runs.open(&run_id, &lease) {
            tracing::warn!("Run {run_id}: {error}");
        }
        let mut record = RunRecord {
            run_id: run_id.clone(),
            owner: self.coding.consumer.clone(),
            agent: "the agent".into(),
            harness: String::new(),
            started_at: now_ms(),
            lease: Some(lease),
        };
        // On record before anything else, so a restart from here on ends the run.
        if let Err(error) = self.store.open(&record).await {
            tracing::warn!("Run {run_id}: could not record it: {error}");
        }
        let ctx = match self.runs.context(&run_id).await {
            Ok(ctx) => ctx,
            Err(error) if error.status == 404 => return self.forget(&run_id).await,
            Err(error) => {
                tracing::warn!(
                    "Run {run_id}: could not read its context: {}",
                    error.message
                );
                self.coding.fail_unstartable(&run_id, &error.message).await;
                if !self
                    .coding
                    .undelivered
                    .lock()
                    .unwrap()
                    .contains_key(&run_id)
                {
                    self.forget(&run_id).await;
                } else {
                    self.local.lock().unwrap().starting.remove(&run_id);
                }
                return;
            }
        };
        record.agent = ctx.run.agent.name.clone();
        record.harness = ctx.run.agent.harness.clone();
        if let Err(error) = self.store.open(&record).await {
            tracing::warn!("Run {run_id}: could not record it: {error}");
        }
        if ctx.run.status != "queued" {
            // Stopped between the claim and the context: the stop goes to this runner, so it
            // ends the run.
            if ctx.run.status == "stopped" && ctx.run.finished_at.is_none() {
                let events = EventSink::new(self.coding.writer.clone(), &run_id);
                let _ = events
                    .send_final(
                        "run.finished",
                        json!({ "status": "stopped", "summary": "Stopped before it started.", "changedFiles": [], "conflicts": [] }),
                    )
                    .await;
            }
            return self.forget(&run_id).await;
        }
        let me = self.clone();
        let id = run_id.clone();
        let track = move |segment: Arc<Segment>| {
            let mut local = me.local.lock().unwrap();
            local.starting.remove(&id);
            if local.stops.remove(&id) {
                segment.abort(StopReason::Stop);
            }
            local.active.insert(id, segment);
        };
        self.coding
            .run(Arc::new(ctx), self.approvals.clone(), track)
            .await;
        // A run whose last event is not out yet stays on record, with its lease: the sweep
        // sends it again, and a restart ends the run if it never went out.
        let undelivered = self
            .coding
            .undelivered
            .lock()
            .unwrap()
            .contains_key(&run_id);
        if !undelivered {
            self.forget(&run_id).await;
        }
        self.local.lock().unwrap().active.remove(&run_id);
    }

    /// Ends the runs on record that this process isn't working on: left by an earlier process,
    /// or ones whose ending couldn't go out before. Returns those it ended.
    ///
    /// Picking a run back up in its sandbox isn't possible: an ACP agent's connection is the
    /// stdio of a process in its sandbox (`docker exec`), which ends with the runner process
    /// that held it, and no agent can be asked to carry on where it was over a new one. So every
    /// such run ends, clearly, and its sandbox is removed.
    pub async fn end_orphans(&self) -> Vec<String> {
        let busy: HashSet<String> = {
            let local = self.local.lock().unwrap();
            local
                .active
                .keys()
                .chain(local.starting.iter())
                .cloned()
                .chain(self.coding.undelivered.lock().unwrap().keys().cloned())
                .collect()
        };
        let records = match self.store.list().await {
            Ok(records) => records,
            Err(error) => {
                tracing::warn!("Could not read this runner's record: {error}");
                return Vec::new();
            }
        };
        let mut ended = Vec::new();
        for record in records {
            if busy.contains(&record.run_id) {
                continue;
            }
            let Some(lease) = record.lease.clone() else {
                let _ = self.store.close(&record.run_id).await;
                continue;
            };
            if self.runs.lease(&record.run_id).is_none()
                && let Err(error) = self.runs.open(&record.run_id, &lease)
            {
                tracing::warn!("Run {}: {error}", record.run_id);
                continue;
            }
            let mut data = json!({ "error": restarted_message(&record.agent) });
            crate::events::prepare("run.failed", &mut data);
            match self
                .runs
                .post_events(&record.run_id, &[("run.failed", &data)])
                .await
            {
                Ok(()) => ended.push(record.run_id.clone()),
                // Refused for good: the run ended already, or its runner was revoked.
                Err(ApiError { status, .. }) if (400..500).contains(&status) => {}
                Err(error) => {
                    tracing::warn!(
                        "Run {}: could not end it yet ({}); trying again later",
                        record.run_id,
                        error.message
                    );
                    continue;
                }
            }
            let _ = self.store.close(&record.run_id).await;
            self.runs.close(&record.run_id);
        }
        ended
    }

    async fn sweep(&self) {
        for run in redeliver(
            &self.coding.undelivered,
            self.coding.writer.as_ref(),
            self.store.as_ref(),
        )
        .await
        {
            self.runs.close(&run);
            tracing::info!("Run {run}: its last event went out");
        }
        self.end_orphans().await;
        if let Some(provider) = &self.provider
            && let Err(error) = provider.remove_expired_kept(&BTreeMap::new()).await
        {
            tracing::warn!(
                "Removing kept sandboxes whose time is up: {}",
                error.message
            );
        }
    }

    // --- data sources --------------------------------------------------------------------------

    /// Runs a source request with the connection from this runner's file, and replies. Never
    /// logs its connection, SQL or rows.
    async fn serve_source(&self, request: Value) {
        let Some(id) = request
            .get("id")
            .and_then(Value::as_str)
            .map(str::to_string)
        else {
            return;
        };
        let expires = request
            .get("expiresAt")
            .and_then(Value::as_str)
            .and_then(|at| chrono::DateTime::parse_from_rfc3339(at).ok())
            .map(|at| at.with_timezone(&chrono::Utc));
        let left = expires
            .and_then(|at| (at - chrono::Utc::now()).to_std().ok())
            .unwrap_or_default();
        if left.is_zero() {
            tracing::info!("Source request {id}: it expired before it could run");
            return;
        }
        let started = std::time::Instant::now();
        let outcome = match sources::fill(request, &self.settings.sources_file) {
            Ok(filled) => serve_request(&self.postgres, &filled, left).await,
            Err(error) => Err(error),
        };
        let status = match &outcome {
            Ok(_) => "ok".to_string(),
            Err(error) => format!("{:?}", error.code).to_lowercase(),
        };
        tracing::info!(
            "Source request {id}: answered in {} ms ({status})",
            started.elapsed().as_millis()
        );
        match self.channel.reply(&id, &reply_json(&outcome)).await {
            Ok(()) => {}
            Err(error) if error.status == 401 => self.revoke(),
            Err(error) => tracing::warn!("Source request {id}: could not reply: {}", error.message),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::harness::{Callbacks, Harness, HarnessResult, HarnessRun, Status};
    use async_trait::async_trait;
    use axum::http::{HeaderMap, Method, StatusCode, Uri};
    use std::collections::VecDeque;
    use std::path::PathBuf;

    const RUN: &str = "3f8e1c2a-0000-4000-8000-0000000000aa";
    const OLD_RUN: &str = "3f8e1c2a-0000-4000-8000-0000000000bb";
    const ENDED_RUN: &str = "3f8e1c2a-0000-4000-8000-0000000000cc";
    const DOWN_RUN: &str = "3f8e1c2a-0000-4000-8000-0000000000dd";
    const TOKEN: &str = "ofrn_runnertokenfortests000000000000000000000";

    fn lease_for(run: &str) -> String {
        format!("ofrl_lease{}", run.replace('-', ""))
    }

    /// One request the fake API got: method, path, authorization, headers and body.
    #[derive(Clone, Debug)]
    struct Seen {
        method: String,
        path: String,
        auth: String,
        headers: HeaderMap,
        body: Value,
    }

    /// The API, as a remote runner sees it.
    #[derive(Default)]
    struct FakeApi {
        seen: Mutex<Vec<Seen>>,
        work: Mutex<VecDeque<Value>>,
        revoked: AtomicBool,
        polls: Mutex<Vec<String>>,
    }

    impl FakeApi {
        fn seen(&self, path: &str) -> Vec<Seen> {
            self.seen
                .lock()
                .unwrap()
                .iter()
                .filter(|seen| seen.path == path)
                .cloned()
                .collect()
        }

        fn events(&self, run: &str) -> Vec<(String, Value)> {
            self.seen(&format!("/v1/runner/runs/{run}/events"))
                .into_iter()
                .flat_map(|seen| {
                    seen.body["events"]
                        .as_array()
                        .cloned()
                        .unwrap_or_default()
                        .into_iter()
                        .map(|event| {
                            (
                                event["type"].as_str().unwrap().to_string(),
                                event["data"].clone(),
                            )
                        })
                        .collect::<Vec<_>>()
                })
                .collect()
        }
    }

    fn context(run: &str) -> Value {
        json!({
            "run": { "id": run, "workspaceId": "w", "kind": "chat", "agent": { "id": "opencode", "name": "OpenCode", "harness": "opencode" }, "status": "queued" },
            "instruction": "Summarize the accounts",
            // A remote runner's context carries no key, address or provider.
            "model": { "provider": "openai-compatible", "id": "local-model", "apiKey": null, "baseUrl": null, "providerId": null },
            "mcp": { "url": "https://api.otterflo.example/v1/runner/mcp", "token": format!("ofr_mcp_token_for_{run}") },
            "rules": {}, "budget": { "maxCostCents": 500, "maxMinutes": 30 }, "spend": null,
            "person": { "userId": "u1", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
            "folder": null, "storageUrl": "https://storage.otterflo.example",
        })
    }

    async fn fake_api() -> (String, Arc<FakeApi>) {
        let api = Arc::new(FakeApi::default());
        let state = api.clone();
        let app = axum::Router::new().fallback(
            move |method: Method, uri: Uri, headers: HeaderMap, body: axum::body::Bytes| {
                let api = state.clone();
                async move {
                    let auth = headers
                        .get("authorization")
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or_default()
                        .to_string();
                    let path = uri.path().to_string();
                    api.seen.lock().unwrap().push(Seen {
                        method: method.to_string(),
                        path: path.clone(),
                        auth: auth.clone(),
                        headers: headers.clone(),
                        body: serde_json::from_slice(&body).unwrap_or(Value::Null),
                    });
                    let ok = |body: Value| (StatusCode::OK, body.to_string());
                    let refused = |status: StatusCode| {
                        (status, json!({ "error": { "code": "x", "message": "Refused." } }).to_string())
                    };
                    let channel = path == "/v1/runner/heartbeat"
                        || path == "/v1/runner/work"
                        || path.ends_with("/claim")
                        || path.starts_with("/v1/runner/source-requests/");
                    if channel {
                        if api.revoked.load(Ordering::SeqCst) || auth != format!("Bearer {TOKEN}") {
                            return refused(StatusCode::UNAUTHORIZED);
                        }
                        if path == "/v1/runner/heartbeat" {
                            return ok(json!({ "runner": { "id": "r1", "name": "Build box", "workspaceId": "w" }, "heartbeatSeconds": 15 }));
                        }
                        if path == "/v1/runner/work" {
                            api.polls.lock().unwrap().push(uri.query().unwrap_or_default().to_string());
                            let next = api.work.lock().unwrap().pop_front();
                            if next.is_none() {
                                tokio::time::sleep(Duration::from_millis(50)).await;
                            }
                            return ok(json!({ "cursor": "c", "items": next.unwrap_or(json!([])) }));
                        }
                        if let Some(run) = path.strip_prefix("/v1/runner/runs/").and_then(|p| p.strip_suffix("/claim")) {
                            return ok(json!({ "runId": run, "lease": lease_for(run) }));
                        }
                        return (StatusCode::NO_CONTENT, String::new());
                    }
                    if path == "/v1/runner/mcp" {
                        let lease = headers.get(relay::LEASE_HEADER).and_then(|v| v.to_str().ok()).unwrap_or_default();
                        if lease != lease_for(RUN) {
                            return refused(StatusCode::FORBIDDEN);
                        }
                        return ok(json!({ "jsonrpc": "2.0", "id": 1, "result": {} }));
                    }
                    // A run's own calls: its lease, and nothing else.
                    let Some(rest) = path.strip_prefix("/v1/runner/runs/") else {
                        return refused(StatusCode::NOT_FOUND);
                    };
                    let run = rest.split('/').next().unwrap_or_default().to_string();
                    if auth != format!("Bearer {}", lease_for(&run)) {
                        return refused(StatusCode::UNAUTHORIZED);
                    }
                    if run == ENDED_RUN {
                        return refused(StatusCode::CONFLICT);
                    }
                    if run == DOWN_RUN {
                        return refused(StatusCode::SERVICE_UNAVAILABLE);
                    }
                    if rest.ends_with("/context") {
                        return ok(context(&run));
                    }
                    (StatusCode::ACCEPTED, "{}".to_string())
                }
            },
        )
        // As the API's MCP endpoints take 40 MB bodies: what refuses a call is the relay's own limit.
        .layer(axum::extract::DefaultBodyLimit::disable());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (url, api)
    }

    fn config(api: &str, data_dir: &std::path::Path, concurrency: &str) -> Config {
        let vars: HashMap<String, String> = [
            ("OTTERFLO_API_URL", api),
            ("OTTERFLO_RUNNER_TOKEN", TOKEN),
            ("RUNNER_DATA_DIR", data_dir.to_str().unwrap()),
            ("MODEL_PROXY_URL", "http://models.otterflo.internal:4310"),
            ("MODEL_PROXY_PORT", "0"),
            ("OPENAI_COMPATIBLE_URL", "http://127.0.0.1:9/v1"),
            ("RUNNER_CONCURRENCY", concurrency),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
        Config::remote_from_vars(&vars).unwrap()
    }

    /// An agent that works until it is stopped, and remembers how it was started.
    #[derive(Default)]
    struct Waiting {
        seen: Mutex<Option<HarnessRun>>,
    }

    #[async_trait]
    impl Harness for Waiting {
        fn id(&self) -> &str {
            "opencode"
        }
        fn image(&self) -> &str {
            "otterflo-sandbox:test"
        }
        async fn run(
            &self,
            run: HarnessRun,
            _callbacks: Arc<dyn Callbacks>,
            stop: CancellationToken,
        ) -> HarnessResult {
            *self.seen.lock().unwrap() = Some(run);
            stop.cancelled().await;
            HarnessResult::new(Status::Stopped, "")
        }
    }

    /// Polls `check` until it finds something, for up to 15 seconds.
    async fn eventually<T>(mut check: impl FnMut() -> Option<T>) -> T {
        for _ in 0..600 {
            if let Some(found) = check() {
                return found;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        panic!("timed out");
    }

    fn data_dir(name: &str) -> PathBuf {
        store::tests::temp_dir(name)
    }

    #[tokio::test]
    async fn takes_a_run_over_its_channel_and_calls_for_it_with_its_lease_only() {
        let (url, api) = fake_api().await;
        let dir = data_dir("intake");
        let runner = RemoteRunner::connect_with(config(&url, &dir, "1"), None)
            .await
            .unwrap();
        assert_eq!(runner.me().name, "Build box");
        assert_eq!(runner.coding().consumer, "remote-r1");
        let harness = Arc::new(Waiting::default());
        runner
            .coding()
            .harnesses
            .lock()
            .unwrap()
            .insert("opencode".into(), harness.clone());
        api.work
            .lock()
            .unwrap()
            .push_back(json!([{ "type": "run", "runId": RUN }, { "type": "something-newer" }]));
        runner.start().await.unwrap();

        // It starts: claimed with the runner token, read and reported with the run's lease.
        eventually(|| {
            api.events(RUN)
                .iter()
                .any(|(kind, _)| kind == "run.started")
                .then_some(())
        })
        .await;
        let claims = api.seen(&format!("/v1/runner/runs/{RUN}/claim"));
        assert_eq!(claims.len(), 1);
        assert_eq!(claims[0].auth, format!("Bearer {TOKEN}"));
        let lease = format!("Bearer {}", lease_for(RUN));
        for seen in api.seen.lock().unwrap().iter() {
            if seen.path.starts_with(&format!("/v1/runner/runs/{RUN}/"))
                && !seen.path.ends_with("/claim")
            {
                assert_eq!(seen.auth, lease, "{} goes with the run's lease", seen.path);
            } else {
                assert_ne!(seen.auth, lease, "{} never carries a lease", seen.path);
            }
        }
        assert_eq!(
            api.seen(&format!("/v1/runner/runs/{RUN}/context"))[0].method,
            "GET"
        );
        // While it works, the runner has no room: it asks for no more runs.
        eventually(|| {
            api.polls
                .lock()
                .unwrap()
                .iter()
                .any(|q| q.contains("runs=0"))
                .then_some(())
        })
        .await;
        // Its record holds the run with its lease.
        let recorded = std::fs::read_to_string(dir.join("runs.json")).unwrap();
        assert!(recorded.contains(RUN) && recorded.contains(&lease_for(RUN)));
        // The agent calls the model through this runner's proxy with a proxy token, and the MCP
        // server through the relay.
        let started = eventually(|| harness.seen.lock().unwrap().clone()).await;
        assert_eq!(
            started.mcp_servers[0].url,
            "http://models.otterflo.internal:4310/mcp"
        );
        assert_eq!(
            started.mcp_servers[0].headers,
            vec![(
                "Authorization".to_string(),
                format!("Bearer ofr_mcp_token_for_{RUN}")
            )]
        );
        assert!(
            started
                .model
                .api_key
                .as_deref()
                .unwrap()
                .starts_with("ofp_")
        );
        assert_eq!(
            started.model.base_url.as_deref(),
            Some("http://models.otterflo.internal:4310/v1")
        );
        let beat = runner.heartbeat_body().await;
        assert_eq!(beat.runs, vec![RUN.to_string()]);
        assert_eq!(beat.models, vec!["openai-compatible".to_string()]);
        assert_eq!(beat.agents, vec!["opencode".to_string()]);

        // A stop from the work poll ends it.
        api.work.lock().unwrap().push_back(
            json!([{ "type": "control", "control": { "runId": RUN, "type": "stop", "message": null, "by": null } }]),
        );
        let finished = eventually(|| {
            api.events(RUN)
                .into_iter()
                .find(|(kind, _)| kind == "run.finished")
        })
        .await;
        assert_eq!(finished.1["status"], "stopped");
        eventually(|| (runner.heartbeat_body().now_or_never()?.runs.is_empty()).then_some(()))
            .await;
        assert!(
            !std::fs::read_to_string(dir.join("runs.json"))
                .unwrap()
                .contains(RUN)
        );
        runner.stop().await;
        std::fs::remove_dir_all(dir).unwrap();
    }

    trait NowOrNever: std::future::Future + Sized {
        fn now_or_never(self) -> Option<Self::Output> {
            futures::FutureExt::now_or_never(Box::pin(self))
        }
    }
    impl<F: std::future::Future> NowOrNever for F {}

    #[tokio::test]
    async fn ends_the_runs_it_had_on_record_after_a_restart_with_their_leases() {
        let (url, api) = fake_api().await;
        let dir = data_dir("restart");
        let store = FileStore::open(&dir.join("runs.json")).unwrap();
        for run in [OLD_RUN, ENDED_RUN, DOWN_RUN] {
            store
                .open(&RunRecord {
                    run_id: run.into(),
                    owner: "remote-r1".into(),
                    agent: "Claude Code".into(),
                    harness: "claude-code".into(),
                    started_at: 1,
                    lease: Some(lease_for(run)),
                })
                .await
                .unwrap();
        }
        drop(store);
        let runner = RemoteRunner::connect_with(config(&url, &dir, "4"), None)
            .await
            .unwrap();
        // Its hello says which runs it still holds, so the API doesn't end them as lost first.
        let hello = &api.seen("/v1/runner/heartbeat")[0];
        assert_eq!(hello.body["runs"].as_array().unwrap().len(), 3);
        assert_eq!(hello.body["version"], env!("CARGO_PKG_VERSION"));
        let ended = runner.end_orphans().await;
        assert_eq!(ended, vec![OLD_RUN.to_string()]);
        let failed = &api.seen(&format!("/v1/runner/runs/{OLD_RUN}/events"))[0];
        assert_eq!(failed.auth, format!("Bearer {}", lease_for(OLD_RUN)));
        assert_eq!(
            failed.body,
            json!({ "events": [{ "seq": 1, "type": "run.failed", "data": { "error": "The runner restarted while Claude Code was working on this run. Start the run again." } }] })
        );
        // A run that ended already is forgotten; one the API couldn't take yet stays for the
        // sweep to end, so nothing is left hanging.
        let left: Vec<String> = FileStore::open(&dir.join("runs.json"))
            .unwrap()
            .list()
            .await
            .unwrap()
            .into_iter()
            .map(|record| record.run_id)
            .collect();
        assert_eq!(left, vec![DOWN_RUN.to_string()]);
        runner.stop().await;
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn keeps_sessions_with_docker_says_so_and_ends_the_ones_the_api_ends() {
        let (url, api) = fake_api().await;
        let dir = data_dir("sessions");
        let engine = crate::docker::testing::FakeEngine::new();
        let provider = Arc::new(crate::docker::DockerProvider::new(
            engine,
            crate::docker::ProviderOptions::default(),
        ));
        let runner = RemoteRunner::connect_with(config(&url, &dir, "1"), Some(provider))
            .await
            .unwrap();
        assert!(
            runner.coding().sessions.is_some(),
            "Docker's pause keeps sessions"
        );
        let body = runner.heartbeat_body().await;
        assert!(
            body.sessions && !body.view,
            "no view without WORKSPACE_VIEW=fuse"
        );
        api.work.lock().unwrap().push_back(json!([
            { "type": "session", "session": { "id": "5f0c3a1e-0000-4000-8000-000000000009", "action": "end", "reason": "expired" } }
        ]));
        runner.start().await.unwrap();
        let ended = eventually(|| {
            let file = std::fs::read_to_string(dir.join("sessions.json")).ok()?;
            file.contains("5f0c3a1e-0000-4000-8000-000000000009")
                .then_some(file)
        })
        .await;
        assert!(ended.contains("\"ended\""), "{ended}");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(dir.join("sessions.json"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600);
        }
        runner.stop().await;
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn stops_when_the_api_refuses_its_token() {
        let (url, api) = fake_api().await;
        let dir = data_dir("revoked");
        let runner = RemoteRunner::connect_with(config(&url, &dir, "2"), None)
            .await
            .unwrap();
        runner.start().await.unwrap();
        api.revoked.store(true, Ordering::SeqCst);
        let reason = tokio::time::timeout(Duration::from_secs(10), runner.revoked())
            .await
            .unwrap();
        assert!(reason.contains("refused this runner's token"), "{reason}");
        runner.stop().await;
        // A token refused from the start: it says so and doesn't start.
        let refused = RemoteRunner::connect_with(config(&url, &dir, "2"), None).await;
        assert!(refused.err().unwrap().to_string().contains("revoked"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn answers_source_requests_with_its_own_settings_only() {
        let (url, api) = fake_api().await;
        let dir = data_dir("sources");
        std::fs::write(
            dir.join("sources.json"),
            json!({ "sources": { "s-local": { "host": "127.0.0.1", "port": 9, "database": "app", "user": "otterflo_reader", "password": "local-only", "sslMode": "disable" } } }).to_string(),
        )
        .unwrap();
        let runner = RemoteRunner::connect_with(config(&url, &dir, "2"), None)
            .await
            .unwrap();
        assert_eq!(
            api.seen("/v1/runner/heartbeat")[0].body["sources"],
            json!(["s-local"])
        );
        let soon = (chrono::Utc::now() + chrono::Duration::seconds(20)).to_rfc3339();
        let past = (chrono::Utc::now() - chrono::Duration::seconds(1)).to_rfc3339();
        let request = |id: &str, source: &str, expires: &str| {
            json!({ "type": "source", "request": { "id": id, "op": "test", "expiresAt": expires,
                "source": { "id": source, "workspaceId": "w", "kind": "postgres", "schemas": ["public"], "enforcement": "checker" } } })
        };
        api.work.lock().unwrap().push_back(json!([
            request("q-missing", "s-missing", &soon),
            request("q-local", "s-local", &soon),
            request("q-expired", "s-local", &past),
        ]));
        runner.start().await.unwrap();
        let missing =
            eventually(|| api.seen("/v1/runner/source-requests/q-missing/reply").pop()).await;
        assert_eq!(missing.auth, format!("Bearer {TOKEN}"));
        assert_eq!(
            missing.body,
            json!({ "ok": false, "error": { "code": "unreachable", "message": "This runner has no settings for the source s-missing. Add it to its sources file." } })
        );
        // Its own settings are used: nothing listens there, so the database is unreachable (the
        // pool tries for 8 seconds).
        let local = eventually(|| api.seen("/v1/runner/source-requests/q-local/reply").pop()).await;
        assert_eq!(local.body["ok"], false);
        assert_eq!(local.body["error"]["code"], "unreachable");
        assert!(!local.body.to_string().contains("local-only"));
        // An expired request gets no answer.
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(
            api.seen("/v1/runner/source-requests/q-expired/reply")
                .is_empty()
        );
        runner.stop().await;
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn relays_a_whole_file_sent_as_base64_and_refuses_a_call_over_the_limit() {
        // write_file with a 25 MB file as base64 (contracts/agent-runs.md, "Files as base64"):
        // about 34 MB of JSON, which a remote runner relays as a server's does.
        let (url, api) = fake_api().await;
        let runs = RemoteRuns::new(&url).unwrap();
        let proxy = ModelProxy::start(ProxyOptions {
            host: "127.0.0.1".into(),
            port: 0,
            public_url: None,
            allow_private: true,
            relay: Some(Arc::new(LeaseRelay::new(runs.clone()).unwrap())),
        })
        .await
        .unwrap();
        runs.open(RUN, &lease_for(RUN)).unwrap();
        runs.context(RUN).await.unwrap();
        let mcp = format!("{}/mcp", proxy.local_url());
        let token = format!("ofr_mcp_token_for_{RUN}");
        let http = reqwest::Client::new();
        let call = |body: String| {
            http.post(&mcp)
                .bearer_auth(&token)
                .header("content-type", "application/json")
                .body(body)
                .send()
        };
        let file = "A".repeat(25 * 1024 * 1024 / 3 * 4);
        let write = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": { "name": "write_file", "arguments": { "path": "/General/reports/big.bin", "contentBase64": file } } })
        .to_string();
        assert!(write.len() > 33 * 1024 * 1024);
        assert_eq!(call(write).await.unwrap().status(), 200);
        let seen = api.seen("/v1/runner/mcp").pop().unwrap();
        assert_eq!(
            seen.body["params"]["arguments"]["contentBase64"]
                .as_str()
                .map(str::len),
            Some(file.len())
        );
        // Past the limit, the runner answers 413 itself, and the API never hears of it.
        let over = call("x".repeat(crate::proxy::MAX_MCP_CALL_BYTES + 1))
            .await
            .unwrap();
        assert_eq!(over.status(), 413);
        let answer: Value = over.json().await.unwrap();
        assert_eq!(
            answer["error"]["message"],
            "This MCP call is larger than 40 MiB."
        );
        assert_eq!(api.seen("/v1/runner/mcp").len(), 1);
        proxy.stop();
    }

    #[tokio::test]
    async fn relays_mcp_with_the_runs_lease_and_refuses_other_tokens() {
        let (url, api) = fake_api().await;
        let runs = RemoteRuns::new(&url).unwrap();
        let proxy = ModelProxy::start(ProxyOptions {
            host: "127.0.0.1".into(),
            port: 0,
            public_url: None,
            allow_private: true,
            relay: Some(Arc::new(LeaseRelay::new(runs.clone()).unwrap())),
        })
        .await
        .unwrap();
        let mcp = format!("{}/mcp", proxy.local_url());
        let http = reqwest::Client::new();
        let call = |token: &str| {
            http.post(&mcp)
                .bearer_auth(token)
                .header("mcp-session-id", "session-1")
                .header("content-type", "application/json")
                .header("cookie", "a=b")
                .body(r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#)
                .send()
        };
        let token = format!("ofr_mcp_token_for_{RUN}");
        // Before the run's context arrived, its token is unknown here.
        runs.open(RUN, &lease_for(RUN)).unwrap();
        assert_eq!(call(&token).await.unwrap().status(), 401);
        runs.context(RUN).await.unwrap();
        let relayed = call(&token).await.unwrap();
        assert_eq!(relayed.status(), 200);
        let seen = api.seen("/v1/runner/mcp").pop().unwrap();
        assert_eq!(seen.auth, format!("Bearer {token}"));
        assert_eq!(seen.headers[relay::LEASE_HEADER], lease_for(RUN).as_str());
        assert_eq!(seen.headers["mcp-session-id"], "session-1");
        assert!(seen.headers.get("cookie").is_none());
        // Another token, a workspace key, or a run whose lease went: refused here.
        for other in ["ofr_someone_else", "ofk_workspace_key", ""] {
            assert_eq!(call(other).await.unwrap().status(), 401, "{other}");
        }
        runs.close(RUN);
        assert_eq!(call(&token).await.unwrap().status(), 401);
        // Model calls still need a proxy token, as before.
        let model = http
            .post(format!("{}/v1/chat/completions", proxy.local_url()))
            .bearer_auth(&token)
            .send()
            .await
            .unwrap();
        assert_eq!(model.status(), 401);
        assert_eq!(api.seen("/v1/runner/mcp").len(), 1);
        proxy.stop();
    }
}
