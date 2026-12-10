//! The runner in server mode: it takes every agent run from `otterflo:runs` with the runners'
//! consumer group, follows `otterflo:run-control` (stops, approval answers, the MCP server's
//! holds, a plan's approved rules), writes events to `otterflo:run-events`, and tells the API
//! which agents it can run.
//! The built-in agent runs as its own sandbox image, like any coding agent.
//!
//! **Draining** (contracts/agent-runs.md, "Draining a runner"): on SIGTERM, or while
//! `otterflo-runner drain` asks it to, the runner claims no new run, lets the runs at work finish
//! (up to `RUNNER_DRAIN_SECONDS` for a SIGTERM), pauses its sessions' sandboxes once none is in
//! use, and says so in `otterflo:runner:draining`. Runs queued meanwhile wait in the stream for
//! the next process with its name.

use crate::acp::AcpHarness;
use crate::agents;
use crate::api::{Api, ApiClient, ApiError, ExpiredApproval};
use crate::backend::Backend;
use crate::coding::{
    Coding, Networks, OFFERED, SANDBOX_WORKDIR, SANDBOXED, parse_images, redeliver, report_changes,
};
use crate::config::Config;
use crate::docker::{BollardEngine, DockerProvider, ProviderOptions, RunNetworks, docker_address};
use crate::events::{EventWriter, RedisEventWriter};
use crate::harness::Harness;
use crate::protocol::{
    AGENTS_AVAILABLE_KEY, BUILT_IN_HARNESS, Control, RUN_CONTROL_STREAM, RUNNER_CONTROL_CHANNEL,
    RUNNER_GROUP, RUNS_STREAM, SANDBOX_REPORT, parse_control_entry, parse_run_entry,
};
use crate::proxy::{ModelProxy, ProxyOptions};
use crate::records::{
    RUNNER_LABEL, RedisStore, RunRecord, RunStore, Sandboxes, end_own_runs, end_stale_runs,
    wait_while_stopping,
};
use crate::sandbox::SandboxNetwork;
use crate::segment::{Answer, Approvals, Segment, StopReason};
use crate::sessions::{RedisSessionStore, Sessions, WarmTarget};
use async_trait::async_trait;
use futures::StreamExt;
use redis::aio::{ConnectionManager, MultiplexedConnection};
use redis::streams::{StreamAutoClaimReply, StreamId, StreamReadReply};
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;
use tokio_util::task::TaskTracker;

const BLOCK_MS: usize = 2_000;
const HEARTBEAT: Duration = Duration::from_secs(15);
const SWEEP: Duration = Duration::from_secs(30);
const SESSION_SWEEP: Duration = crate::sessions::SWEEP_EVERY;
const REPORT: Duration = Duration::from_secs(30);
const IMAGES: Duration = Duration::from_secs(60);
/// A report lasts this long; the runner renews it twice as often.
const AVAILABILITY_TTL_MS: i64 = 90_000;
/// Entries a dead consumer read but never acknowledged are taken over after this long.
const CLAIM_IDLE_MS: usize = 60_000;
const SHUTDOWN_WAIT: Duration = Duration::from_secs(15);
/// How long a SIGTERM's drain waits for the runs at work, when `RUNNER_DRAIN_SECONDS` doesn't say.
pub const DRAIN_WAIT: Duration = Duration::from_secs(30 * 60);
/// Runners draining: runner → `{ since, runs, waiting, drained }` (`DrainState`), for the deploy
/// and `otterflo-runner drain --wait`.
pub const DRAINING_KEY: &str = "otterflo:runner:draining";
/// Set by `otterflo-runner drain` for a runner by name: it drains while the key lasts, and claims
/// runs again once it is gone (`--cancel`, or its time ran out).
pub const DRAIN_REQUEST_PREFIX: &str = "otterflo:runner:drain:";
/// How often a runner looks for a drain request, and says how its drain goes.
const DRAIN_CHECK: Duration = Duration::from_secs(2);
/// How long a new process waits for the last one with its name to finish stopping.
const STOPPING_WAIT: Duration = Duration::from_secs(30);

/// Approvals a run waits for in this process, answered by `resume` messages.
pub struct RunnerApprovals {
    waiters: Mutex<HashMap<String, oneshot::Sender<Answer>>>,
    api: Arc<dyn Api>,
}

impl RunnerApprovals {
    pub fn new(api: Arc<dyn Api>) -> RunnerApprovals {
        RunnerApprovals {
            waiters: Mutex::new(HashMap::new()),
            api,
        }
    }

    /// Passes an answer to the run waiting for it here. False: no run here waits for it.
    pub fn answer(&self, approval_id: &str, answer: Answer) -> bool {
        match self.waiters.lock().unwrap().remove(approval_id) {
            Some(waiter) => waiter.send(answer).is_ok(),
            None => false,
        }
    }
}

#[async_trait]
impl Approvals for RunnerApprovals {
    async fn wait(&self, approval_id: &str, cancel: CancellationToken) -> Option<Answer> {
        let (waiter, answered) = oneshot::channel();
        self.waiters
            .lock()
            .unwrap()
            .insert(approval_id.to_string(), waiter);
        let answer = tokio::select! {
            answer = answered => answer.ok(),
            _ = cancel.cancelled() => None,
        };
        self.waiters.lock().unwrap().remove(approval_id);
        answer
    }

    async fn expire(&self, run_id: &str, approval_id: &str) -> Result<ExpiredApproval, ApiError> {
        self.api.expire_approval(run_id, approval_id).await
    }
}

pub struct Runner {
    config: Config,
    coding: Arc<Coding>,
    api: Arc<dyn Api>,
    store: Arc<dyn RunStore>,
    writer: Arc<dyn EventWriter>,
    redis: ConnectionManager,
    client: redis::Client,
    provider: Option<Arc<dyn Backend>>,
    images: HashMap<String, String>,
    docker_up: AtomicBool,
    active: Mutex<HashMap<String, Arc<Segment>>>,
    approvals: Arc<RunnerApprovals>,
    shutdown: CancellationToken,
    tasks: TaskTracker,
    loops: TaskTracker,
    drain: DrainFlags,
    /// Runs claimed whose work hasn't started yet: a drain waits for them too.
    starting: std::sync::atomic::AtomicUsize,
}

/// Why and since when the runner drains.
#[derive(Default)]
struct DrainFlags {
    /// It claims no new run.
    on: AtomicBool,
    /// A SIGTERM's drain: no request's end takes it back.
    for_stop: AtomicBool,
    /// When it started draining, in ms.
    since: std::sync::atomic::AtomicI64,
    /// Its sessions were paused in this drain.
    paused: AtomicBool,
    /// A drain was taken back: the runs stream's reader first reads again what it left
    /// unacknowledged while draining.
    reread: AtomicBool,
}

/// What a draining runner says of itself in `otterflo:runner:draining`.
#[derive(Clone, Debug, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DrainState {
    /// Since when, in ms.
    pub since: i64,
    /// Runs at work here, those waiting for a person included.
    pub runs: usize,
    /// Of them, those waiting for a person.
    pub waiting: usize,
    /// No run at work, and its sessions' sandboxes paused: it can stop without ending anything.
    pub drained: bool,
    /// SIGTERM: it stops once drained (or its time is up). Otherwise `otterflo-runner drain`
    /// asked, and it stays until it is stopped or the request ends.
    pub stopping: bool,
}

/// A run between the stream and its segment: counted by `at_work` while it lives.
struct Starting(Arc<Runner>);

impl Starting {
    fn new(runner: Arc<Runner>) -> Starting {
        runner.starting.fetch_add(1, Ordering::SeqCst);
        Starting(runner)
    }
}

impl Drop for Starting {
    fn drop(&mut self) {
        self.0.starting.fetch_sub(1, Ordering::SeqCst);
    }
}

/// How a drain ended.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Drained {
    /// No run at work: nothing ends with the process.
    Idle,
    /// Its time was up with this many runs at work: stopping ends them.
    TimedOut(usize),
}

/// `RUNNER_DRAIN_SECONDS` (0 to 86400), or `DRAIN_WAIT`.
pub fn drain_wait_from(value: Option<&str>) -> Result<Duration, String> {
    match value.map(str::trim).filter(|v| !v.is_empty()) {
        None => Ok(DRAIN_WAIT),
        Some(value) => value
            .parse::<u64>()
            .ok()
            .filter(|seconds| *seconds <= 86_400)
            .map(Duration::from_secs)
            .ok_or_else(|| {
                "RUNNER_DRAIN_SECONDS: must be a whole number of seconds from 0 to 86400".into()
            }),
    }
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn fields(entry: &StreamId) -> Vec<(String, String)> {
    entry
        .map
        .iter()
        .filter_map(|(key, value)| {
            redis::from_redis_value_ref::<String>(value)
                .ok()
                .map(|value| (key.clone(), value))
        })
        .collect()
}

/// Applies a stop, a hold, an answer, a yield, a steer, a person's message (or its removal) or new
/// rules to a run of this process: `local` is the run's segment when it works here. False: nothing
/// here took it. Server and remote runners share it.
pub fn apply_control(
    control: &Control,
    local: Option<Arc<Segment>>,
    approvals: &RunnerApprovals,
) -> bool {
    match (control, local) {
        (Control::Stop { .. }, Some(segment)) => {
            // A move's stop saves the run's code first (contracts/github.md, "Moving keeps the code").
            if let Some(from) = control.moved_from() {
                crate::git_worktree::mark_moved(control.run_id(), &from);
            }
            segment.abort(StopReason::Stop);
            true
        }
        (Control::Hold { approval_id, .. }, Some(segment)) => {
            segment.held(approval_id, true);
            true
        }
        (Control::Release { approval_id, .. }, Some(segment)) => {
            segment.held(approval_id, false);
            true
        }
        // A lead's or a helper's turn (contracts/agent-swarms.md, "Runner protocol").
        (Control::Yield { .. }, Some(segment)) => {
            segment.yield_turn();
            true
        }
        (Control::Steer { .. }, Some(segment)) => {
            segment.steer();
            true
        }
        // A person's message while the run works, and its removal (contracts/agent-runs.md,
        // "Messages while a run works"): the run's harness takes it from the inbox. One that came
        // already (from the context) is still taken here, so no other runner looks for the run.
        (Control::Message { message, .. }, Some(segment)) => {
            segment.inbox().put(message.clone());
            true
        }
        (Control::DropMessage { message_id, .. }, Some(segment)) => {
            segment.inbox().remove(message_id);
            true
        }
        // Its plan was approved: its sandbox tools and pushes follow these rules from now on, as
        // the agent works (contracts/agent-runs.md, "Plan first").
        (Control::Rules { rules, .. }, Some(segment)) => {
            tracing::info!(
                "Run {}: its plan was approved; its rules change",
                control.run_id()
            );
            segment.live_rules().set(rules.clone());
            true
        }
        (
            Control::Resume {
                approval_id,
                decision,
                message,
                ..
            },
            _,
        ) => approvals.answer(
            approval_id,
            Answer {
                decision: *decision,
                message: message.clone(),
            },
        ),
        _ => false,
    }
}

/// How a runner on the host is reached from each sandbox network: the model proxy's name (which
/// also serves the MCP relay) on the network's gateway, relayed to the proxy on the host's
/// loopback (`host_reach.rs`).
fn host_reach(config: &Config) -> crate::docker::HostReach {
    let to = match config.proxy_host.parse::<std::net::IpAddr>() {
        Ok(ip) if !ip.is_unspecified() => ip,
        _ => std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST),
    };
    // The model proxy (with the MCP relay), and the registry proxy beside it.
    let mut ports = vec![config.proxy_port];
    ports.extend(crate::registry_proxy::port_from(&|name| {
        std::env::var(name).ok()
    }));
    crate::docker::HostReach {
        names: Config::host_of(&config.proxy_url).into_iter().collect(),
        relays: Arc::new(crate::host_reach::Relays::new(ports, to)),
    }
}

/// The Docker provider for this runner's sandboxes, or None when Docker can't be used. With a
/// network per sandbox, a server runner attaches the MCP gateway and itself to each network; a
/// remote runner attaches only itself, since its model proxy also relays MCP.
pub fn docker_provider(config: &Config) -> Option<Arc<DockerProvider>> {
    let address = docker_address(config.docker_host.as_deref());
    match BollardEngine::connect(&address) {
        Ok(engine) => {
            let proxy = (
                config.runner_container.clone(),
                Config::host_of(&config.proxy_url).unwrap_or_default(),
            );
            let attach = if config.remote.is_some() {
                vec![proxy]
            } else {
                vec![
                    (
                        config.mcp_gateway.clone().unwrap_or_default(),
                        config
                            .mcp_url
                            .as_deref()
                            .and_then(Config::host_of)
                            .unwrap_or_default(),
                    ),
                    proxy,
                ]
            };
            let run_networks = config.per_run.then(|| RunNetworks {
                attach: if config.on_host { Vec::new() } else { attach },
                subnets: config.subnets.clone(),
                host: config.on_host.then(|| host_reach(config)),
            });
            let options = ProviderOptions {
                egress_network: config.egress_network.clone(),
                run_networks,
                extra_hosts: config.extra_hosts.clone(),
                runtime: Some(config.runtime.clone()),
                ..Default::default()
            };
            Some(Arc::new(DockerProvider::new(Arc::new(engine), options)))
        }
        Err(error) => {
            tracing::warn!(
                "Coding agents: can't use Docker at {address} ({error}). They stay off."
            );
            None
        }
    }
}

/// Said once: an agent installed at sandbox start stays off without the registry proxy.
static NO_REGISTRY_WARNED: AtomicBool = AtomicBool::new(false);

/// Checks the sandbox images (or E2B templates) and turns agents on or off in `coding`.
/// `docker_up` keeps whether the provider answered last time, so a change is logged once.
pub async fn refresh_harnesses(
    provider: &Arc<dyn Backend>,
    images: &HashMap<String, String>,
    coding: &Coding,
    docker_up: &AtomicBool,
) {
    let up = provider.ping().await;
    if up != docker_up.swap(up, Ordering::SeqCst) && !up {
        tracing::warn!(
            "Coding agents: {} is not reachable at {}. They stay off until it is.",
            provider.name(),
            provider.address()
        );
    }
    for id in SANDBOXED {
        let image = images.get(id).cloned().unwrap_or_default();
        let present = up && provider.has_image(&image).await.unwrap_or(false);
        // On E2B, Claude Code is installed from npm as each sandbox starts (agent_install.rs), so
        // a runner whose internal sandboxes reach no package registry doesn't offer it.
        let install = crate::agent_install::at_start(id, provider.installs_agents_at_start());
        let unreachable = install.is_some() && coding.registry.is_none();
        if present && unreachable && !NO_REGISTRY_WARNED.swap(true, Ordering::SeqCst) {
            tracing::warn!(
                "Coding agents: {id} stays off: on {} it is installed from npm as each sandbox starts, and this runner's internal sandboxes reach no package registry (set REGISTRY_PROXY_PUBLIC_URL).",
                provider.name()
            );
        }
        let present = present && !unreachable;
        let has = coding.harnesses.lock().unwrap().contains_key(id);
        if present && !has {
            let agent = match id {
                "opencode" => agents::opencode(),
                BUILT_IN_HARNESS => agents::otterflo_agent(),
                _ => agents::claude_code(),
            };
            let harness: Arc<dyn Harness> = Arc::new(AcpHarness {
                agent: agents::AcpAgent {
                    image: image.clone(),
                    install,
                    ..agent
                },
                provider: provider.clone(),
                stop_timeout: Duration::from_secs(15),
                steer_wait: crate::acp::STEER_WAIT,
            });
            coding
                .harnesses
                .lock()
                .unwrap()
                .insert(id.to_string(), harness);
            tracing::info!("Coding agents: {id} is available ({image})");
        } else if !present && has {
            coding.harnesses.lock().unwrap().remove(id);
            tracing::info!("Coding agents: {id} is off: its image {image} is not on this machine");
        }
    }
}

/// Run host names' settings: on only with `RUN_HOST_NAMES=on` and E2B sandboxes, labeling the
/// public names of the model, git and storage proxies. Without them, a live run token planted in
/// another sandbox works there too: said once at start.
pub fn run_host_settings(
    config: &Config,
    var: &dyn Fn(&str) -> Option<String>,
) -> anyhow::Result<crate::run_hosts::Settings> {
    let Some(e2b) = config.e2b.as_ref() else {
        if crate::run_hosts::from_vars(var, Vec::new()).is_ok_and(|s| s.on) {
            tracing::warn!(
                "RUN_HOST_NAMES=on is for E2B sandboxes: Docker sandboxes keep the shared names"
            );
        }
        return Ok(crate::run_hosts::Settings::default());
    };
    let hosts = e2b
        .public
        .as_ref()
        .map(|public| public.run_token_hosts())
        .unwrap_or_default();
    let settings = crate::run_hosts::from_vars(var, hosts).map_err(anyhow::Error::msg)?;
    if !settings.on {
        tracing::warn!(
            "RUN_HOST_NAMES is off: a live run token planted in another E2B sandbox works there too (contracts/agent-runs.md, \"Run host names\")"
        );
    }
    Ok(settings)
}

pub fn default_images() -> HashMap<String, String> {
    HashMap::from([
        ("opencode".to_string(), agents::opencode().image),
        ("claude-code".to_string(), agents::claude_code().image),
        (BUILT_IN_HARNESS.to_string(), agents::otterflo_agent().image),
    ])
}

impl Runner {
    /// Connects to Redis, the API and Docker, and starts the model proxy.
    pub async fn connect(config: Config) -> anyhow::Result<Arc<Runner>> {
        let client = redis::Client::open(config.redis_url.as_str())?;
        let manager = redis::aio::ConnectionManagerConfig::new()
            .set_response_timeout(Some(Duration::from_secs(10)));
        let redis = client.get_connection_manager_with_config(manager).await?;
        let api: Arc<dyn Api> = Arc::new(ApiClient::new(&config.api_url, &config.service_token)?);
        let writer: Arc<dyn EventWriter> = Arc::new(RedisEventWriter::new(redis.clone()));
        let store: Arc<dyn RunStore> = Arc::new(RedisStore::new(redis.clone()));

        let provider = crate::backend::sandbox_backend(&config);

        // Run host names (`run_hosts.rs`; contracts/agent-runs.md, "Run host names"): E2B only.
        let hosts = run_host_settings(&config, &|name| std::env::var(name).ok())?;
        crate::run_hosts::configure(&hosts);
        let host_check = hosts.check();
        // With them on, the MCP server is reached through the model proxy's /mcp, on the
        // sandbox's own name, and relayed to the API's internal path.
        let relay: Option<Arc<dyn crate::proxy::McpRelay>> = match &host_check {
            Some(check) => Some(Arc::new(crate::run_hosts::McpRelay::new(
                &config.api_url,
                check.clone(),
            )?)),
            None => None,
        };
        let mcp_url = match &host_check {
            Some(_) => Some(format!(
                "{}{}",
                config.proxy_url.trim_end_matches('/'),
                crate::proxy::MCP_RELAY_PATH
            )),
            None => config.mcp_url.clone(),
        };
        let proxy = Arc::new(
            ModelProxy::start(ProxyOptions {
                host: config.proxy_host.clone(),
                port: config.proxy_port,
                public_url: Some(config.proxy_url.clone()),
                allow_private: config.allow_private,
                relay,
            })
            .await?,
        );
        if let Some(check) = &host_check {
            proxy.check_hosts(check.clone());
        }
        // E2B sandboxes reach the git proxy at its public address only (contracts/agent-runs.md,
        // "E2B sandboxes").
        let reach = match config.e2b.as_ref() {
            Some(e2b) => crate::git_proxy::Reach::E2b {
                public_url: e2b
                    .public
                    .as_ref()
                    .and_then(|urls| urls.git_proxy.as_deref()),
            },
            None => crate::git_proxy::Reach::Docker {
                model_proxy_url: &config.proxy_url,
            },
        };
        let git = crate::git_proxy::GitProxy::from_env(&config.proxy_host, reach).await?;
        // It also takes servers' runs' tokens, asking the API about each run
        // (contracts/run-locations.md, "Repos on a server").
        if let Some(git) = &git {
            git.take_servers_runs(api.clone());
            if let Some(check) = &host_check {
                git.check_hosts(check.clone());
            }
        }
        // The workspace view's storage proxy: E2B only, behind WORKSPACE_VIEW=fuse
        // (contracts/workspace-view.md, "Runs").
        let view =
            crate::workspace_view::storage_proxy(&config, &|name| std::env::var(name).ok()).await?;
        if let (Some(view), Some(check)) = (&view, &host_check) {
            view.check_hosts(check.clone());
        }
        // The registry proxy: sandboxes without the internet install packages through it
        // (contracts/agent-runs.md, "Registry proxy").
        let registry =
            crate::registry_proxy::start_from_config(&config, &|name| std::env::var(name).ok())
                .await?;
        // Dependency caches for task runs' repos (contracts/agent-runs.md, "Dependency caches").
        crate::dep_cache::install_from_config(&config, redis.clone(), registry.clone());
        // People's cloud machines, on E2B only (contracts/agent-runs.md, "A person's cloud machine").
        match (&config.machines, &config.e2b) {
            (Some(settings), Some(e2b)) => {
                crate::machines::install(Arc::new(crate::machines::Machines::new(
                    Arc::new(crate::machines::RedisMachineStore::new(redis.clone())),
                    Arc::new(crate::e2b::E2bProvider::new(e2b.clone())?),
                    api.clone(),
                    registry.clone(),
                    &config.consumer,
                    &config.service_token,
                    *settings,
                )));
            }
            (Some(_), None) => tracing::warn!(
                "MACHINES=on needs SANDBOX_PROVIDER=e2b: this runner runs no cloud machines"
            ),
            _ => {}
        }
        let coding = Arc::new(Coding {
            api: api.clone(),
            writer: writer.clone(),
            proxy,
            harnesses: Mutex::new(HashMap::new()),
            keys: config.keys.clone(),
            local_keys: None,
            anthropic_url: config.anthropic_url.clone(),
            mcp_url,
            storage_url: None,
            networks: if config.per_run || config.e2b.is_some() {
                Networks::PerRun {
                    egress: config.egress,
                }
            } else {
                Networks::EgressOnly
            },
            allow_private: config.allow_private,
            consumer: config.consumer.clone(),
            undelivered: Mutex::default(),
            // Runs share their session's sandbox (contracts/agent-runs.md, "Sessions").
            sessions: provider.as_ref().map(|backend| {
                Arc::new(Sessions::new(
                    Arc::new(RedisSessionStore::new(redis.clone())),
                    backend.clone(),
                    Some(api.clone()),
                    &config.consumer,
                    &backend.name().to_lowercase(),
                    // E2B keeps paused sandboxes on its own machines: the cap is Docker's only.
                    match backend.name() {
                        "Docker" => config.sessions,
                        _ => crate::sessions::SessionSettings {
                            max_paused: 0,
                            paused_memory_mb: 0,
                            ..config.sessions
                        },
                    },
                ))
            }),
            // The git proxy for task runs' repos (contracts/agent-runs.md, "Git proxy").
            git,
            server_repos: false,
            view,
            host_view: None,
            registry,
            helpers_yield: config.helpers_yield,
            // A parked lead's carry-over, in Redis: whichever runner takes its wake reads it.
            parked: Some(store.clone()),
        });
        let images = parse_images(
            config.images.as_deref(),
            &crate::backend::agent_images(&config),
        );
        let approvals = Arc::new(RunnerApprovals::new(api.clone()));
        Ok(Arc::new(Runner {
            config,
            coding,
            api,
            store,
            writer,
            redis,
            client,
            provider,
            images,
            docker_up: AtomicBool::new(false),
            active: Mutex::new(HashMap::new()),
            approvals,
            shutdown: CancellationToken::new(),
            tasks: TaskTracker::new(),
            loops: TaskTracker::new(),
            drain: DrainFlags::default(),
            starting: std::sync::atomic::AtomicUsize::new(0),
        }))
    }

    /// Its runs' work: agents, sandboxes and proxies (tests give it scripted agents).
    pub fn coding(&self) -> &Arc<Coding> {
        &self.coding
    }

    /// This runner's name in the consumer group (`RUNNER_CONSUMER`).
    pub fn consumer(&self) -> &str {
        &self.config.consumer
    }

    /// Whether it drains now: it claims no new run.
    pub fn is_draining(&self) -> bool {
        self.drain.on.load(Ordering::SeqCst)
    }

    /// Drains before it stops (SIGTERM): claims no new run, waits up to `limit` for the runs at
    /// work, and pauses its sessions' sandboxes once none is in use. Nothing takes it back. Call
    /// `stop` after it: it ends what is still at work.
    pub async fn drain(self: &Arc<Self>, limit: Duration) -> Drained {
        self.drain.for_stop.store(true, Ordering::SeqCst);
        self.begin_drain("it is stopping");
        let started = tokio::time::Instant::now();
        let mut told = tokio::time::Instant::now();
        loop {
            let (runs, waiting) = self.at_work();
            if runs == 0 {
                self.settle_drain().await;
                tracing::info!(
                    "Runner {} is drained: no run at work; it stops",
                    self.config.consumer
                );
                return Drained::Idle;
            }
            if started.elapsed() >= limit {
                tracing::warn!(
                    "Runner {}: {runs} run(s) still at work after {} s of draining; stopping ends them",
                    self.config.consumer,
                    limit.as_secs()
                );
                return Drained::TimedOut(runs);
            }
            if told.elapsed() >= Duration::from_secs(30) {
                told = tokio::time::Instant::now();
                tracing::info!(
                    "Runner {} drains: {runs} run(s) at work ({waiting} waiting for a person)",
                    self.config.consumer
                );
            }
            self.mark_drain(runs, waiting).await;
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
    }

    /// Runs here now, and of them those waiting for a person.
    fn at_work(&self) -> (usize, usize) {
        let active = self.active.lock().unwrap();
        let waiting = active.values().filter(|segment| segment.waiting()).count();
        (active.len() + self.starting.load(Ordering::SeqCst), waiting)
    }

    fn begin_drain(&self, why: &str) {
        if self.drain.on.swap(true, Ordering::SeqCst) {
            return;
        }
        self.drain.since.store(now_ms(), Ordering::SeqCst);
        self.drain.paused.store(false, Ordering::SeqCst);
        let (runs, waiting) = self.at_work();
        tracing::info!(
            "Runner {} drains ({why}): it claims no new run; {runs} run(s) at work ({waiting} waiting for a person)",
            self.config.consumer
        );
    }

    /// A drain `otterflo-runner drain` asked for ended: it claims runs again.
    async fn end_drain(&self) {
        if self.drain.for_stop.load(Ordering::SeqCst)
            || !self.drain.on.swap(false, Ordering::SeqCst)
        {
            return;
        }
        self.drain.reread.store(true, Ordering::SeqCst);
        let mut redis = self.redis.clone();
        let _: redis::RedisResult<i64> = redis::cmd("HDEL")
            .arg(DRAINING_KEY)
            .arg(&self.config.consumer)
            .query_async(&mut redis)
            .await;
        tracing::info!(
            "Runner {}: the drain was taken back; it claims runs again",
            self.config.consumer
        );
    }

    /// No run at work: pauses its sessions' sandboxes (once a drain), and says it is drained.
    async fn settle_drain(&self) {
        if !self.drain.paused.swap(true, Ordering::SeqCst)
            && let Some(sessions) = &self.coding.sessions
        {
            let paused = sessions.pause_all().await;
            if paused > 0 {
                tracing::info!(
                    "Runner {}: paused {paused} session sandbox(es) for its next process",
                    self.config.consumer
                );
            }
        }
        self.mark_drain(0, 0).await;
    }

    /// Writes how its drain goes to `otterflo:runner:draining`.
    async fn mark_drain(&self, runs: usize, waiting: usize) {
        let state = DrainState {
            since: self.drain.since.load(Ordering::SeqCst),
            runs,
            waiting,
            drained: runs == 0 && self.drain.paused.load(Ordering::SeqCst),
            stopping: self.drain.for_stop.load(Ordering::SeqCst),
        };
        let mut redis = self.redis.clone();
        let written: redis::RedisResult<i64> = redis::cmd("HSET")
            .arg(DRAINING_KEY)
            .arg(&self.config.consumer)
            .arg(serde_json::to_string(&state).unwrap_or_default())
            .query_async(&mut redis)
            .await;
        if let Err(error) = written {
            tracing::warn!("Could not say how the drain goes: {error}");
        }
    }

    /// Follows `otterflo-runner drain`'s request for this runner: drains while it lasts, and
    /// says how the drain goes.
    async fn drain_requests(&self) {
        let key = format!("{DRAIN_REQUEST_PREFIX}{}", self.config.consumer);
        let mut redis = self.redis.clone();
        let asked: redis::RedisResult<i64> =
            redis::cmd("EXISTS").arg(&key).query_async(&mut redis).await;
        let asked = match asked {
            Ok(found) => found == 1,
            // Redis is out of reach: nothing changes until it answers.
            Err(_) => return,
        };
        if asked {
            self.begin_drain("otterflo-runner drain asked");
        } else if self.is_draining() {
            self.end_drain().await;
        }
        if self.is_draining() && !self.drain.for_stop.load(Ordering::SeqCst) {
            let (runs, waiting) = self.at_work();
            if runs == 0 {
                self.settle_drain().await;
            } else {
                self.mark_drain(runs, waiting).await;
            }
        }
    }

    /// The git proxy's mirrors, which also serve the API's mirror reads (`git_reads.rs`).
    pub fn git_mirrors(&self) -> Option<Arc<crate::git_mirror::Mirrors>> {
        self.coding.git.as_ref().map(|git| git.mirrors())
    }

    fn sandboxes(&self) -> Option<&dyn Sandboxes> {
        self.provider.as_deref().map(|p| p as &dyn Sandboxes)
    }

    /// Ends the runs it had when it last stopped, then reads the streams.
    pub async fn start(self: &Arc<Self>) -> anyhow::Result<()> {
        self.ensure_group(RUNS_STREAM, "0").await?;
        // Control messages matter only for runs a runner has seen, so a new group starts at the end.
        self.ensure_group(RUN_CONTROL_STREAM, "$").await?;
        self.store
            .heartbeat(&self.config.consumer, now_ms())
            .await?;
        self.refresh().await;
        self.report().await;
        // After a quick restart the last process may still be ending its runs: let it finish.
        if wait_while_stopping(self.store.as_ref(), &self.config.consumer, STOPPING_WAIT).await {
            tracing::warn!(
                "The last runner named {} did not finish stopping",
                self.config.consumer
            );
        }
        // A coding agent can't pick up where it left off yet: end what this runner had, clearly.
        // Its sessions' sandboxes stay, for their next runs; only what no record holds goes.
        let live = match &self.coding.sessions {
            Some(sessions) => sessions.live_labels().await?,
            None => Default::default(),
        };
        let ended = end_own_runs(
            self.store.as_ref(),
            self.writer.as_ref(),
            self.sandboxes(),
            &self.config.consumer,
            &live,
        )
        .await?;
        for run in &ended {
            tracing::warn!(
                "Run {run}: ended, because this runner stopped while it was working on it"
            );
        }

        let me = self.clone();
        self.loops.spawn(async move {
            // A draining runner makes no warm sandbox; its drain pauses the sessions it has.
            me.every(SESSION_SWEEP, |me| async move {
                if !me.is_draining() {
                    me.sweep_sessions().await
                }
            })
            .await
        });
        let me = self.clone();
        self.loops.spawn(async move {
            me.every(DRAIN_CHECK, |me| async move { me.drain_requests().await })
                .await
        });
        // Cloud machines: their sweep, and the API's control stream for them.
        if let Some(machines) = crate::machines::service() {
            let me = self.clone();
            self.loops.spawn(async move {
                me.every(SESSION_SWEEP, |me| async move {
                    let heartbeats = me.store.heartbeats().await.unwrap_or_default();
                    if let Some(machines) = crate::machines::service() {
                        machines.sweep(&heartbeats).await;
                    }
                })
                .await
            });
            self.loops.spawn(machines.control_loop(
                self.redis.clone(),
                self.config.consumer.clone(),
                self.shutdown.clone(),
            ));
        }
        let me = self.clone();
        self.loops.spawn(async move { me.runs_loop().await });
        let me = self.clone();
        self.loops.spawn(async move { me.control_loop().await });
        let me = self.clone();
        self.loops.spawn(async move { me.broadcast_loop().await });
        let me = self.clone();
        self.loops.spawn(async move {
            me.every(HEARTBEAT, |me| async move {
                let _ = me.store.heartbeat(&me.config.consumer, now_ms()).await;
            })
            .await
        });
        let me = self.clone();
        self.loops.spawn(async move {
            me.every(SWEEP, |me| async move {
                for run in redeliver(
                    &me.coding.undelivered,
                    me.writer.as_ref(),
                    me.store.as_ref(),
                )
                .await
                {
                    tracing::info!("Run {run}: its last event went out");
                }
                // Sandboxes kept after a failed save-back, whose hour is up: their runner may
                // have restarted and lost the timer that would have removed them.
                if let Some(provider) = &me.provider
                    && let Err(error) = provider.remove_expired_kept(&BTreeMap::new()).await
                {
                    tracing::warn!(
                        "Removing kept sandboxes whose time is up: {}",
                        error.message
                    );
                }
                if let Err(error) = end_stale_runs(
                    me.store.as_ref(),
                    me.writer.as_ref(),
                    me.sandboxes(),
                    &me.config.consumer,
                    now_ms(),
                )
                .await
                {
                    tracing::warn!("Looking for runs whose runner stopped: {error}");
                }
            })
            .await
        });
        let me = self.clone();
        self.loops.spawn(async move {
            me.every(REPORT, |me| async move { me.report().await })
                .await
        });
        let me = self.clone();
        self.loops.spawn(async move {
            me.every(IMAGES, |me| async move {
                me.refresh().await;
                me.report().await;
            })
            .await
        });
        let offered: Vec<String> = self
            .coding
            .harnesses
            .lock()
            .unwrap()
            .keys()
            .cloned()
            .collect();
        tracing::info!(
            "Runner {} is running ({} runs at once; coding agents: {})",
            self.config.consumer,
            self.config.concurrency,
            if offered.is_empty() {
                "none yet".into()
            } else {
                offered.join(", ")
            }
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

    /// Stops reading, ends the runs in progress as interrupted, and takes its reports back.
    pub async fn stop(&self) {
        // A new process with this name waits for this one before it ends the runs on record.
        // The mark is renewed while this one works, so it lapses soon if this one is killed.
        let marking = {
            let (store, me) = (self.store.clone(), self.config.consumer.clone());
            tokio::spawn(async move {
                loop {
                    let _ = store.set_stopping(&me, true).await;
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
            })
        };
        self.shutdown.cancel();
        let active: Vec<Arc<Segment>> = self.active.lock().unwrap().values().cloned().collect();
        for segment in active {
            segment.abort(StopReason::Shutdown);
        }
        self.withdraw().await;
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
        let _ = self.store.withdraw(&self.config.consumer).await;
        let mut redis = self.redis.clone();
        let _: redis::RedisResult<i64> = redis::cmd("HDEL")
            .arg(DRAINING_KEY)
            .arg(&self.config.consumer)
            .query_async(&mut redis)
            .await;
        marking.abort();
        let _ = self.store.set_stopping(&self.config.consumer, false).await;
        self.coding.proxy.stop();
    }

    // --- streams -------------------------------------------------------------------------------

    async fn ensure_group(&self, stream: &str, from: &str) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        let created: redis::RedisResult<String> = redis::cmd("XGROUP")
            .arg("CREATE")
            .arg(stream)
            .arg(RUNNER_GROUP)
            .arg(from)
            .arg("MKSTREAM")
            .query_async(&mut redis)
            .await;
        match created {
            Ok(_) => Ok(()),
            Err(error) if error.to_string().contains("BUSYGROUP") => Ok(()),
            Err(error) => Err(error.into()),
        }
    }

    /// A connection of its own for blocking reads, which hold it.
    async fn reader(&self) -> redis::RedisResult<MultiplexedConnection> {
        let config = redis::AsyncConnectionConfig::new()
            .set_response_timeout(Some(Duration::from_millis(BLOCK_MS as u64 + 10_000)));
        self.client
            .get_multiplexed_async_connection_with_config(&config)
            .await
    }

    async fn ack(&self, stream: &str, id: &str) {
        let mut redis = self.redis.clone();
        let acked: redis::RedisResult<i64> = redis::cmd("XACK")
            .arg(stream)
            .arg(RUNNER_GROUP)
            .arg(id)
            .query_async(&mut redis)
            .await;
        if let Err(error) = acked {
            tracing::warn!("Could not acknowledge {stream} {id}: {error}");
        }
    }

    /// Runs at work: a run waiting for a person keeps its sandbox but takes no place.
    fn busy(&self) -> usize {
        self.active
            .lock()
            .unwrap()
            .values()
            .filter(|segment| !segment.waiting())
            .count()
    }

    /// Reads a stream with the runner group: first this runner's own unacknowledged entries
    /// (after a restart), then new ones, and now and then those a dead consumer left behind.
    async fn read_loop(self: &Arc<Self>, stream: &'static str) {
        let mut from = "0";
        let mut last_claim = tokio::time::Instant::now();
        let mut connection: Option<MultiplexedConnection> = None;
        while !self.shutdown.is_cancelled() {
            let runs = stream == RUNS_STREAM;
            // Draining: runs queued now wait in the stream for the next process (or another runner).
            if runs && self.is_draining() {
                tokio::time::sleep(Duration::from_millis(250)).await;
                continue;
            }
            // A drain taken back: the runs it read and left unacknowledged come first.
            if runs && self.drain.reread.swap(false, Ordering::SeqCst) {
                from = "0";
            }
            if runs && self.busy() >= self.config.concurrency {
                tokio::time::sleep(Duration::from_millis(250)).await;
                continue;
            }
            if connection.is_none() {
                match self.reader().await {
                    Ok(reader) => connection = Some(reader),
                    Err(error) => {
                        tracing::warn!("Reading {stream}: {error}; retrying");
                        tokio::time::sleep(Duration::from_secs(2)).await;
                        continue;
                    }
                }
            }
            let reader = connection.as_mut().expect("a connection");
            if last_claim.elapsed() > Duration::from_millis(CLAIM_IDLE_MS as u64) {
                last_claim = tokio::time::Instant::now();
                let claimed: redis::RedisResult<StreamAutoClaimReply> = redis::cmd("XAUTOCLAIM")
                    .arg(stream)
                    .arg(RUNNER_GROUP)
                    .arg(&self.config.consumer)
                    .arg(CLAIM_IDLE_MS)
                    .arg("0-0")
                    .arg("COUNT")
                    .arg(20)
                    .query_async(reader)
                    .await;
                if let Ok(claimed) = claimed {
                    for entry in claimed.claimed {
                        self.handle(stream, &entry).await;
                    }
                }
            }
            let count = if runs {
                self.config.concurrency.saturating_sub(self.busy()).max(1)
            } else {
                20
            };
            let mut command = redis::cmd("XREADGROUP");
            command
                .arg("GROUP")
                .arg(RUNNER_GROUP)
                .arg(&self.config.consumer)
                .arg("COUNT")
                .arg(count);
            if from == ">" {
                command.arg("BLOCK").arg(BLOCK_MS);
            }
            command.arg("STREAMS").arg(stream).arg(from);
            let reply: redis::RedisResult<Option<StreamReadReply>> =
                command.query_async(reader).await;
            let entries = match reply {
                Ok(reply) => reply
                    .map(|r| {
                        r.keys
                            .into_iter()
                            .flat_map(|key| key.ids)
                            .collect::<Vec<_>>()
                    })
                    .unwrap_or_default(),
                Err(error) => {
                    if self.shutdown.is_cancelled() {
                        break;
                    }
                    tracing::warn!("Reading {stream}: {error}; retrying");
                    connection = None;
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    continue;
                }
            };
            if from == "0" && entries.is_empty() {
                from = ">";
                continue;
            }
            for entry in entries {
                self.handle(stream, &entry).await;
            }
        }
    }

    async fn handle(self: &Arc<Self>, stream: &str, entry: &StreamId) {
        if stream == RUNS_STREAM {
            self.take_run(entry).await;
        } else {
            if let Some(control) = parse_control_entry(&fields(entry)) {
                self.apply(control, true).await;
            }
            self.ack(stream, &entry.id).await;
        }
    }

    async fn runs_loop(self: Arc<Self>) {
        self.read_loop(RUNS_STREAM).await;
    }

    async fn control_loop(self: Arc<Self>) {
        self.read_loop(RUN_CONTROL_STREAM).await;
    }

    // --- runs ----------------------------------------------------------------------------------

    async fn take_run(self: &Arc<Self>, entry: &StreamId) {
        let Some(run_id) = parse_run_entry(&fields(entry)) else {
            return self.ack(RUNS_STREAM, &entry.id).await;
        };
        // Counted as at work from here until its segment is tracked, so a drain waits for it.
        let starting = Starting::new(self.clone());
        let ctx = match self.api.context(&run_id).await {
            Ok(ctx) => ctx,
            // The run is gone.
            Err(error) if error.status == 404 => return self.ack(RUNS_STREAM, &entry.id).await,
            // Its person left the workspace, or the API stayed out of reach (the client tries
            // again for about a minute): the run can't start, so it ends, once.
            Err(error) => {
                tracing::warn!(
                    "Run {run_id}: could not read its context: {}",
                    error.message
                );
                match self.store.claim(&run_id, &self.config.consumer).await {
                    Ok(true) => {}
                    Ok(false) => return self.ack(RUNS_STREAM, &entry.id).await,
                    Err(error) => {
                        tracing::warn!("Run {run_id}: could not claim it: {error}");
                        return;
                    }
                }
                self.ack(RUNS_STREAM, &entry.id).await;
                self.coding.fail_unstartable(&run_id, &error.message).await;
                return;
            }
        };
        // Ended or stopped runs need nothing.
        if ctx.run.status != "queued" {
            return self.ack(RUNS_STREAM, &entry.id).await;
        }
        // A drain began while its context was read: unacknowledged, the entry is this runner's
        // next process's first read.
        if self.is_draining() {
            return;
        }
        // A woken lead's turn is a claim of its own (contracts/agent-swarms.md, "Waiting and
        // waking"): the run was claimed at its start already.
        let wake = ctx
            .swarm
            .as_ref()
            .and_then(|swarm| swarm.wake.as_ref())
            .map(|wake| wake.turn);
        match self
            .store
            .claim(
                &crate::records::claim_key(&run_id, wake),
                &self.config.consumer,
            )
            .await
        {
            Ok(true) => {}
            Ok(false) => return self.ack(RUNS_STREAM, &entry.id).await,
            Err(error) => {
                // Not acknowledged: the entry comes back.
                tracing::warn!("Run {run_id}: could not claim it: {error}");
                return;
            }
        }
        let record = RunRecord {
            run_id: run_id.clone(),
            owner: self.config.consumer.clone(),
            agent: ctx.run.agent.name.clone(),
            harness: ctx.run.agent.harness.clone(),
            started_at: now_ms(),
            lease: None,
        };
        if let Err(error) = self.store.open(&record).await {
            tracing::warn!("Run {run_id}: could not record it: {error}");
        }
        self.ack(RUNS_STREAM, &entry.id).await;
        let me = self.clone();
        self.tasks.spawn(async move {
            let ctx = Arc::new(ctx);
            let id = run_id.clone();
            let track = {
                let me = me.clone();
                move |segment: Arc<Segment>| {
                    me.active.lock().unwrap().insert(id, segment);
                    drop(starting);
                }
            };
            me.coding.run(ctx, me.approvals.clone(), track).await;
            me.active.lock().unwrap().remove(&run_id);
            // A run whose last event is not stored yet stays on record: the sweep sends it
            // again, and a restart ends the run if it never went out.
            let undelivered = me.coding.undelivered.lock().unwrap().contains_key(&run_id);
            if !undelivered && let Err(error) = me.store.close(&run_id).await {
                tracing::warn!("Run {run_id}: could not forget it: {error}");
            }
        });
    }

    // --- control -------------------------------------------------------------------------------

    /// Applies a control message (`apply_control`). `from_stream`: this runner read it from the
    /// stream, so when the run isn't here it tells the other runners.
    async fn apply(&self, control: Control, from_stream: bool) {
        let local = self.active.lock().unwrap().get(control.run_id()).cloned();
        let handled = apply_control(&control, local, &self.approvals);
        if !handled && from_stream {
            let mut redis = self.redis.clone();
            let message = serde_json::to_string(&control).unwrap_or_default();
            let published: redis::RedisResult<i64> = redis::cmd("PUBLISH")
                .arg(RUNNER_CONTROL_CHANNEL)
                .arg(message)
                .query_async(&mut redis)
                .await;
            if let Err(error) = published {
                tracing::warn!("Could not pass a control message on: {error}");
            }
        }
    }

    /// Control messages other runners read for runs that are here.
    async fn broadcast_loop(self: Arc<Self>) {
        while !self.shutdown.is_cancelled() {
            let subscribed = async {
                let mut pubsub = self.client.get_async_pubsub().await?;
                pubsub.subscribe(RUNNER_CONTROL_CHANNEL).await?;
                Ok::<_, redis::RedisError>(pubsub)
            }
            .await;
            let mut messages = match subscribed {
                Ok(pubsub) => pubsub.into_on_message(),
                Err(error) => {
                    tracing::warn!("Subscribing to {RUNNER_CONTROL_CHANNEL}: {error}; retrying");
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    continue;
                }
            };
            loop {
                let message = tokio::select! {
                    message = messages.next() => message,
                    _ = self.shutdown.cancelled() => return,
                };
                let Some(message) = message else { break };
                let Ok(payload) = message.get_payload::<String>() else {
                    continue;
                };
                if let Ok(control) = serde_json::from_str::<Control>(&payload) {
                    self.apply(control, false).await;
                }
            }
        }
    }

    // --- sessions --------------------------------------------------------------------------------

    /// Pauses idle sessions, ends old ones and those the API ended, and keeps the warm pool.
    async fn sweep_sessions(&self) {
        let Some(sessions) = &self.coding.sessions else {
            return;
        };
        let heartbeats = self.store.heartbeats().await.unwrap_or_default();
        let network = match self.coding.networks {
            Networks::PerRun { .. } => SandboxNetwork::Internal,
            Networks::EgressOnly => SandboxNetwork::Egress,
        };
        let targets: Vec<WarmTarget> = self
            .coding
            .harnesses
            .lock()
            .unwrap()
            .iter()
            .map(|(id, harness)| WarmTarget {
                harness: id.clone(),
                image: harness.image().to_string(),
                workdir: if id == BUILT_IN_HARNESS {
                    agents::BUILT_IN_HOME.into()
                } else {
                    SANDBOX_WORKDIR.into()
                },
                network,
                labels: BTreeMap::from([
                    (RUNNER_LABEL.to_string(), self.config.consumer.clone()),
                    ("dev.otterflo.harness".to_string(), id.clone()),
                ]),
            })
            .collect();
        sessions.sweep(&heartbeats, &targets).await;
    }

    // --- what this runner can run --------------------------------------------------------------

    /// Checks the images and turns agents on or off.
    async fn refresh(&self) {
        let Some(provider) = &self.provider else {
            return;
        };
        refresh_harnesses(provider, &self.images, &self.coding, &self.docker_up).await;
    }

    /// Tells the API what this runner can run, for the next 90 seconds, and drops lapsed reports.
    async fn report(&self) {
        // The API counts the built-in agent as always there; only coding agents are reported.
        let mut mine: Vec<String> = self
            .coding
            .harnesses
            .lock()
            .unwrap()
            .keys()
            .filter(|id| OFFERED.contains(&id.as_str()))
            .cloned()
            .collect();
        if self.provider.is_some() && self.docker_up.load(Ordering::SeqCst) {
            mine.push(SANDBOX_REPORT.into());
            if crate::machines::service().is_some() && mine.iter().any(|id| id == "claude-code") {
                mine.push(crate::protocol::MACHINES_REPORT.into());
            }
        }
        let mut redis = self.redis.clone();
        let reported: HashMap<String, String> = match redis::cmd("HGETALL")
            .arg(AGENTS_AVAILABLE_KEY)
            .query_async(&mut redis)
            .await
        {
            Ok(reported) => reported,
            Err(error) => {
                tracing::warn!("Could not tell the API which coding agents can run: {error}");
                return;
            }
        };
        let now = now_ms();
        let (stale, set) = report_changes(&reported, &mine, &self.config.consumer, now);
        let mut pipe = redis::pipe();
        if !stale.is_empty() {
            pipe.cmd("HDEL")
                .arg(AGENTS_AVAILABLE_KEY)
                .arg(&stale)
                .ignore();
        }
        for field in set {
            pipe.cmd("HSET")
                .arg(AGENTS_AVAILABLE_KEY)
                .arg(field)
                .arg(now + AVAILABILITY_TTL_MS)
                .ignore();
        }
        let written: redis::RedisResult<()> = pipe.query_async(&mut redis).await;
        if let Err(error) = written {
            tracing::warn!("Could not tell the API which coding agents can run: {error}");
        }
    }

    /// Takes this runner's reports back, when it stops.
    async fn withdraw(&self) {
        let fields: Vec<String> = OFFERED
            .iter()
            .copied()
            .chain([SANDBOX_REPORT, crate::protocol::MACHINES_REPORT])
            .map(|id| format!("{id}|{}", self.config.consumer))
            .collect();
        let mut redis = self.redis.clone();
        let _: redis::RedisResult<i64> = redis::cmd("HDEL")
            .arg(AGENTS_AVAILABLE_KEY)
            .arg(fields)
            .query_async(&mut redis)
            .await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::{EventSink, MemoryEvents};

    /// contracts/agent-swarms.md, "Runner protocol": `yield` and `steer` reach the turns of a run
    /// working here, and nothing else takes them.
    #[tokio::test(start_paused = true)]
    async fn takes_a_yield_and_a_steer_for_a_run_working_here() {
        let ctx = crate::segment::tests::context((500.0, 30.0), ("anthropic", "m"), None);
        let events = EventSink::new(Arc::new(MemoryEvents::default()), &ctx.run.id);
        struct Never;
        #[async_trait]
        impl Approvals for Never {
            async fn wait(&self, _: &str, cancel: CancellationToken) -> Option<Answer> {
                cancel.cancelled().await;
                None
            }
            async fn expire(&self, _: &str, _: &str) -> Result<ExpiredApproval, ApiError> {
                unreachable!()
            }
        }
        let segment = Segment::new(ctx.clone(), events, Arc::new(Never));
        let approvals = RunnerApprovals::new(crate::workspace_view::tests::TokenApi::new());
        let run = ctx.run.id.clone();
        let turns = crate::turns::RunTurns {
            api: crate::workspace_view::tests::TokenApi::new(),
            segment: segment.clone(),
            first: 1,
            carried: crate::turns::Carried::default(),
            yield_after: Duration::from_secs(60),
        };
        use crate::turns::Turns;
        turns.begin(false);
        assert!(apply_control(
            &Control::Steer {
                run_id: run.clone()
            },
            Some(segment.clone()),
            &approvals
        ));
        assert_eq!(turns.cut().await, crate::turns::Cut::Steer);
        // A yield ends the turn once it has had a minute of working time since.
        let started = tokio::time::Instant::now();
        assert!(apply_control(
            &Control::Yield {
                run_id: run.clone()
            },
            Some(segment.clone()),
            &approvals
        ));
        assert_eq!(turns.cut().await, crate::turns::Cut::Yield);
        assert!(started.elapsed() >= Duration::from_secs(60));
        // Not working here: nothing takes them.
        assert!(!apply_control(
            &Control::Yield {
                run_id: run.clone()
            },
            None,
            &approvals
        ));
        // A person's message goes to the run's inbox, and never ends its turn as a steer does.
        let message = crate::inbox::RunMessage {
            message_id: "3f8e1c2a-0000-4000-8000-0000000000aa".into(),
            text: "Use the blue logo.".into(),
            name: "Alex Morgan".into(),
            delivery: crate::inbox::Delivery::Steer,
        };
        turns.begin(false);
        assert!(apply_control(
            &Control::Message {
                run_id: run.clone(),
                message: message.clone()
            },
            Some(segment.clone()),
            &approvals
        ));
        assert!(
            tokio::time::timeout(Duration::from_millis(50), turns.cut())
                .await
                .is_err()
        );
        assert!(apply_control(
            &Control::DropMessage {
                run_id: run.clone(),
                message_id: message.message_id.clone()
            },
            Some(segment.clone()),
            &approvals
        ));
        assert!(segment.inbox().is_empty());
        assert!(!apply_control(
            &Control::Message {
                run_id: run,
                message
            },
            None,
            &approvals
        ));
        segment.dispose();
    }

    /// contracts/agent-runs.md, "Plan first": the `rules` control replaces the live rules of a
    /// run working here, which no longer plans; elsewhere nothing takes it.
    #[tokio::test]
    async fn takes_a_plans_approved_rules_for_a_run_working_here() {
        use crate::rules::Rule::{Allowed, Ask, Off};
        use crate::rules::rules;
        let mut ctx =
            (*crate::segment::tests::context((500.0, 30.0), ("anthropic", "m"), None)).clone();
        ctx.rules = rules(&[("*", Ask), ("shell", Off)]);
        ctx.plan = Some(crate::protocol::PlanContext {
            status: "planning".into(),
            rules: rules(&[("*", Ask), ("shell", Allowed)]),
        });
        let ctx = Arc::new(ctx);
        let events = EventSink::new(Arc::new(MemoryEvents::default()), &ctx.run.id);
        let segment = Segment::new(
            ctx.clone(),
            events,
            crate::segment::tests::TestApprovals::never(0),
        );
        let live = segment.live_rules().clone();
        let planning = crate::rules::planning_now(&ctx.rules);
        assert_eq!(live.rules(), planning);
        assert_eq!(
            live.after_plan(),
            Some(rules(&[("*", Ask), ("shell", Allowed)]))
        );
        let approvals = RunnerApprovals::new(crate::workspace_view::tests::TokenApi::new());
        let approved = rules(&[("*", Ask), ("shell", Allowed), ("edit", Ask)]);
        let control = Control::Rules {
            run_id: ctx.run.id.clone(),
            rules: approved.clone(),
        };
        // Not working here: nothing takes it, so a server runner passes it on to the others.
        assert!(!apply_control(&control, None, &approvals));
        assert_eq!(live.rules(), planning);
        assert!(apply_control(&control, Some(segment.clone()), &approvals));
        assert_eq!(live.rules(), approved);
        assert_eq!(live.after_plan(), None);
        segment.dispose();
    }
}
