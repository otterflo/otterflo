//! "Run my tasks on this Mac" (contracts/desktop.md; the API side is contracts/remote-runners.md,
//! "A person's Mac"): tasks and chats a person starts themselves, and sends to this Mac, run here
//! with their own signed-in agent (Claude Code, Codex, or Antigravity for chats they type), in the
//! workspace's folder or drive.
//!
//! The rule above everything else: only runs the person starts themselves come here. The API
//! sends this Mac's token nothing else, and the app takes only what its token is sent. Otterflo
//! never touches the person's Claude or ChatGPT login: the app starts their own `claude` or
//! `codex` through its ACP adapter, and the agent calls Anthropic or OpenAI itself.
//!
//! The app makes the runner's calls itself rather than embedding `otterflo-runner remote`: a run
//! here has no sandbox, model proxy, budget, save-back or data source, which is most of what the
//! runner's remote mode is, and that mode needs Docker. What is left is a handful of HTTPS calls
//! and an ACP client.
//!
//! - [`MacRuns`]: the switch per account and workspace (D19), each Mac's channel (heartbeats and
//!   the work poll) and its runs, as many at once as are sent (no cap of Otterflo's own).
//! - [`agents`]: the agents a Mac runs, and what differs between them.
//! - [`run`]: one run, from its context to its last event.
//! - [`connectors`]: the person's own connectors: which of their tools only read, and what the app
//!   remembers of them per conversation.
//! - [`limits`]: the person's plan limits, as the agents report them.
//! - [`repos`]: the conversation's worktrees of the repos cloned here, its pushes, and their cleanup.

pub mod acp;
pub mod agents;
pub mod client;
pub mod connectors;
pub mod events;
pub mod git_push;
pub mod limits;
pub mod repos;
pub mod rules;
pub mod run;
pub mod signal;
pub mod store;

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use async_trait::async_trait;
use serde::Serialize;
use serde_json::{Value, json};

pub use self::agents::{AgentInfo, ENTRYPOINT, Harness};
/// What a parent Claude Code session exports (kept under its first name).
pub use self::agents::CLAUDE_PARENT_SESSION_VARS as PARENT_SESSION_VARS;
use self::client::{AccountReport, ClaudeCodeReport, Client, ClientError, Heartbeat};
use self::events::{LeasePoster, Outbox};
use self::limits::{PlanLimit, Seen, Usage, WindowView};
use self::run::{AgentCommand, RunHandle, RunIo, RunSpec, StopReason};
use self::signal::Signal;
use self::store::{MacRecord, Store, WhenAway};
use crate::power::{Awake, KeepAwake};
use crate::accounts::keychain::SecretStore;
use crate::claude_code::adapter_install::{self, Pinned};
use crate::state::{BridgeError, BridgeResult};

const HEARTBEAT: Duration = Duration::from_secs(15);
/// How long a work poll waits for work.
const WORK_WAIT: u64 = 25;
const MAX_BACKOFF: Duration = Duration::from_secs(30);
/// How often the app looks for the agents, their adapters and their sign-ins again (and, while a
/// Mac is on, asks Codex about its account and limits).
const AGENTS_EVERY: Duration = Duration::from_secs(5 * 60);
/// D19's card opening asks Codex again at most this often.
const CARD_PROBE_EVERY: Duration = Duration::from_secs(60);
/// How often the app checks each Mac's account and workspace are still here.
const RECONCILE_EVERY: Duration = Duration::from_secs(60);
/// How long a quitting app waits for its runs to end.
const QUIT_WAIT: Duration = Duration::from_secs(5);
/// How often the conversations' worktrees are looked at for cleanup.
const SWEEP_EVERY: Duration = Duration::from_secs(60 * 60);

/// What the app says when the API refuses a Mac's token.
pub const REFUSED_MESSAGE: &str =
    "Otterflo turned down this computer's token: it was turned off somewhere else, or you left the workspace. Turn it on again to use it.";

/// What the manager needs from the rest of the app (AppState, or a test's stand-in).
#[async_trait]
pub trait Host: Send + Sync {
    /// The signed-in account with this workspace: the one named, else the active one first.
    fn owner(&self, workspace_id: &str, user_id: Option<&str>) -> Option<String>;
    /// An account's desktop session token.
    fn session(&self, user_id: &str) -> Option<String>;
    /// The workspace on this Mac: its workspace folder, or its drive's folder.
    async fn root(&self, user_id: &str, workspace_id: &str) -> Option<PathBuf>;
    /// An agent changed a file in a run here: record it as the hook does, labeled for that agent.
    fn edited(&self, path: &Path, session: Option<&str>, agent: Harness);
    /// D19's card changed (`mac-runs`).
    fn changed(&self);
    /// The login shell's `PATH`, once for a look at every agent.
    async fn shell_path(&self) -> String;
    /// One agent, looked for again: its CLI, its adapter and its sign-in. With `probe`, Codex's
    /// account probe runs too (its plan, email and windows, in `usage`).
    async fn agent(&self, harness: Harness, path_var: &str, probe: bool) -> AgentInfo;
    /// Opens a link in the person's browser (Google's sign-in page for Antigravity).
    fn open_link(&self, url: &str);
    /// Where the workspace's repos are on this Mac: its drive's clones, or its workspace folder's.
    async fn repo_home(&self, _user_id: &str, _workspace_id: &str) -> Option<repos::RepoHome> {
        None
    }
    /// The person's own git, found on the login shell's `PATH`.
    async fn git(&self) -> Option<crate::folders::git::Git> {
        None
    }
}

// Views -------------------------------------------------------------------------------------------

/// D19's Claude Code, in the shape web builds from before 2026-11-28 read (`claudeCode`).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeView {
    pub installed: bool,
    pub version: Option<String>,
    pub adapter: bool,
    pub plan: Option<String>,
    pub email: Option<String>,
    /// The plan's windows the adapter reported in this app's runs ("Session 62% · resets
    /// 3:40 PM"), each until it resets. Empty until a run reports one.
    pub limits: Vec<WindowView>,
    /// Installing the adapter (`installClaudeAdapter`).
    pub install: InstallView,
}

/// One agent on D19's card (`agents`).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentView {
    /// The harness: `claude-code`, `codex`.
    pub id: &'static str,
    pub name: &'static str,
    /// Its CLI was found.
    pub installed: bool,
    pub version: Option<String>,
    /// Its ACP adapter was found.
    pub adapter: bool,
    /// Both: this Mac reports it, and runs it.
    pub ready: bool,
    pub plan: Option<String>,
    pub email: Option<String>,
    pub method: Option<String>,
    /// A line for the card: a CLI older than its adapter expects.
    pub note: Option<String>,
    /// Its plan's windows, each until it resets.
    pub limits: Vec<WindowView>,
    /// Installing its adapter (`installAdapter`).
    pub install: InstallView,
    /// Antigravity's own state for this account (only on its entry).
    pub antigravity: Option<AntigravityView>,
}

/// Antigravity on D19's card, for one Otterflo account.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AntigravityView {
    /// The person turned it on (after the notice) for this account on this Mac.
    pub enabled: bool,
    /// The person's own `agy`, when they named one.
    pub own: Option<String>,
    pub sign_in: SignInView,
}

/// Signing in to Antigravity: `signedOut`, `starting`, `waitingForCode`, `verifying`,
/// `signedIn` or `failed`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SignInView {
    pub state: &'static str,
    /// Google's sign-in page while waiting for the code (opened in the browser already).
    pub url: Option<String>,
    pub message: Option<String>,
    /// When it signed in (RFC 3339).
    pub at: Option<String>,
}

/// A sign-in under way, per Otterflo account.
#[derive(Debug, Clone, PartialEq, Eq)]
enum SigningIn {
    Starting,
    Waiting(String),
    Verifying,
    Failed(String),
}

/// Install on D19's card.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InstallView {
    /// `idle`, `installing` or `failed`.
    pub state: &'static str,
    /// Why, for `failed`.
    pub message: Option<String>,
    /// The adapter's version Install installs.
    pub version: String,
    /// The app's folder has an older copy, which isn't used: Install updates it.
    pub update: bool,
    /// How much of the download is done, 0 to 100, while Antigravity's `agy` downloads.
    pub progress: Option<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Installing {
    Idle,
    Now,
    Failed(String),
}

/// Puts `Now` back to `Idle` when an install's call ends without saying how it went.
struct ResetInstalling<'a>(&'a Mutex<BTreeMap<Harness, Installing>>, Harness);

impl Drop for ResetInstalling<'_> {
    fn drop(&mut self) {
        let mut installing = self.0.lock().unwrap();
        if installing.get(&self.1) == Some(&Installing::Now) {
            installing.insert(self.1, Installing::Idle);
        }
    }
}

/// D19's card (`macRuns`).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MacRunsView {
    pub on: bool,
    pub runner_id: Option<String>,
    pub name: Option<String>,
    pub when_away: WhenAway,
    /// "Keep this Mac awake for runs": `running_on_power`, `running`, `on_power` or `never`.
    pub keep_awake: KeepAwake,
    /// The app holds its power assertion now.
    pub keeping_awake: bool,
    /// `off`, `connecting`, `online`, `offline` or `error`.
    pub state: &'static str,
    pub message: Option<String>,
    /// Claude Code's entry of `agents`, in its older shape.
    pub claude_code: ClaudeView,
    /// Every agent a Mac runs, in D19's order.
    pub agents: Vec<AgentView>,
    /// Runs going on here for this workspace.
    pub runs: usize,
}

// The channel of one Mac ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Link {
    Connecting,
    Online,
    Offline,
}

struct Channel {
    key: String,
    token: String,
    stop: Signal,
    link: Mutex<Link>,
}

// The manager -------------------------------------------------------------------------------------

pub struct MacRuns {
    client: Client,
    /// The Macs' runner tokens (Keychain service `com.otterflo.desktop.runner`), by key.
    tokens: Arc<dyn SecretStore>,
    file: PathBuf,
    device: String,
    store: Mutex<Store>,
    host: OnceLock<Arc<dyn Host>>,
    channels: Mutex<HashMap<String, Arc<Channel>>>,
    runs: Mutex<HashMap<String, Arc<RunHandle>>>,
    /// Runs claimed or being claimed, not yet running, by run id with their Mac's key.
    starting: Mutex<HashMap<String, String>>,
    /// Stops that came for runs still starting, with why (a person's, or a move).
    stops: Mutex<HashMap<String, StopReason>>,
    /// What the app found of each agent a Mac runs.
    agents: Mutex<BTreeMap<Harness, AgentInfo>>,
    /// Why a Mac turned off by itself (its token refused), by key, for D19.
    messages: Mutex<HashMap<String, String>>,
    /// Each agent's plan windows, as it reported them, for D19.
    limits: Mutex<BTreeMap<Harness, Seen>>,
    /// What each conversation's runs may read from the person's own connectors, and did.
    connectors: Arc<connectors::Connectors>,
    /// The app's data folder: Install's folders and the account probe's are in it.
    data_dir: PathBuf,
    /// What Install installs, for each agent with an npm adapter.
    pins: BTreeMap<Harness, Pinned>,
    installing: Mutex<BTreeMap<Harness, Installing>>,
    /// Antigravity: the pinned `agy`, the download's progress, what the app keeps per account,
    /// and the sign-ins under way (each an `agy acp --login` waiting for the person's code).
    agy_pin: crate::antigravity::install::Pin,
    agy_progress: Mutex<Option<u8>>,
    agy: Mutex<crate::antigravity::Settings>,
    signing_in: Mutex<HashMap<String, SigningIn>>,
    logins: tokio::sync::Mutex<HashMap<String, crate::antigravity::auth::Login>>,
    /// When Codex was last asked about its account and limits, and whether it is being asked now.
    last_probe: Mutex<Option<Instant>>,
    probing: AtomicBool,
    /// Keeps this Mac awake while its runs go, as each Mac's `keepAwake` says (src/power.rs).
    power: Arc<Awake>,
    /// The conversations' worktrees (`worktrees.json`), for cleanup and the folder's page.
    worktrees: Arc<repos::WorktreeStore>,
}

impl MacRuns {
    pub fn new(api_url: url::Url, user_agent: &str, device: &str, data_dir: &Path, tokens: Arc<dyn SecretStore>) -> anyhow::Result<Arc<Self>> {
        let file = data_dir.join("mac-runs.json");
        Ok(Arc::new(Self {
            client: Client::new(api_url, user_agent)?,
            tokens,
            store: Mutex::new(Store::load(&file)),
            file,
            device: device.to_string(),
            host: OnceLock::new(),
            channels: Mutex::new(HashMap::new()),
            runs: Mutex::new(HashMap::new()),
            starting: Mutex::new(HashMap::new()),
            stops: Mutex::new(HashMap::new()),
            agents: Mutex::new(Harness::ALL.into_iter().map(|harness| (harness, AgentInfo::none(harness))).collect()),
            messages: Mutex::new(HashMap::new()),
            limits: Mutex::new(BTreeMap::new()),
            connectors: Arc::default(),
            data_dir: data_dir.to_path_buf(),
            pins: Harness::ALL.into_iter().filter_map(|harness| Pinned::of(harness).map(|pinned| (harness, pinned))).collect(),
            installing: Mutex::new(BTreeMap::new()),
            agy_pin: crate::antigravity::install::Pin::app(),
            agy_progress: Mutex::new(None),
            agy: Mutex::new(crate::antigravity::Settings::load(data_dir)),
            signing_in: Mutex::new(HashMap::new()),
            logins: tokio::sync::Mutex::new(HashMap::new()),
            last_probe: Mutex::new(None),
            probing: AtomicBool::new(false),
            power: Awake::mac(),
            worktrees: Arc::new(repos::WorktreeStore::load(&data_dir.join(repos::WORKTREES_FILE))),
        }))
    }

    fn host(&self) -> Option<&Arc<dyn Host>> {
        self.host.get()
    }

    fn changed(&self) {
        if let Some(host) = self.host() {
            host.changed();
        }
    }

    fn save(&self) {
        let store = self.store.lock().unwrap().clone();
        if let Err(error) = store.save(&self.file) {
            tracing::warn!("mac-runs.json: {error}");
        }
    }

    /// Starts each Mac that was on, and the checks that keep them right. Once.
    pub async fn start(self: &Arc<Self>, host: Arc<dyn Host>) {
        if self.host.set(host).is_err() {
            return;
        }
        let records = self.store.lock().unwrap().macs.clone();
        // No `agy` runs yet: what processes left behind goes.
        crate::antigravity::browser::sweep(&crate::antigravity::browser::base_dir());
        self.refresh_agents(!records.is_empty()).await;
        for record in records {
            match self.tokens.get(&record.key()) {
                Ok(Some(token)) => {
                    self.power.set_setting(&record.key(), record.keep_awake);
                    self.open(&record.key(), token)
                }
                // Its token is gone from the Keychain: it can't dial out any more.
                _ => {
                    self.store.lock().unwrap().remove(&record.key());
                    self.save();
                }
            }
        }
        let me = self.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(AGENTS_EVERY).await;
                // Codex is asked about its account and limits only while a Mac is on.
                let on = !me.store.lock().unwrap().macs.is_empty();
                me.refresh_agents(on).await;
            }
        });
        let me = self.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(RECONCILE_EVERY).await;
                me.reconcile().await;
            }
        });
        let me = self.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(RECONCILE_EVERY).await;
                me.sweep_worktrees().await;
                tokio::time::sleep(SWEEP_EVERY.saturating_sub(RECONCILE_EVERY)).await;
            }
        });
    }

    /// The conversations' worktrees that are done with go (`repos::WorktreeStore::sweep`).
    async fn sweep_worktrees(&self) {
        let Some(host) = self.host().cloned() else { return };
        if self.worktrees.records().is_empty() {
            return;
        }
        let Some(git) = host.git().await else { return };
        let pulls = ApiPullRequests { client: &self.client, host: &host, answers: tokio::sync::Mutex::new(HashMap::new()) };
        let sweep = self.worktrees.sweep(&git, unix_now(), &pulls).await;
        if !sweep.removed.is_empty() {
            tracing::info!("Removed {} worktrees whose work is done.", sweep.removed.len());
        }
        if !sweep.removed.is_empty() || !sweep.with_changes.is_empty() {
            host.changed();
        }
    }

    /// Every agent, looked for again; with `probe`, Codex is asked about its account and limits.
    async fn refresh_agents(&self, probe: bool) -> BTreeMap<Harness, AgentInfo> {
        let Some(host) = self.host().cloned() else { return self.agents_now() };
        let path_var = host.shell_path().await;
        let mut changed = false;
        for harness in Harness::ALL {
            let asked = probe && harness == Harness::Codex;
            let found = host.agent(harness, &path_var, asked).await;
            if asked {
                *self.last_probe.lock().unwrap() = Some(Instant::now());
            }
            changed |= self.found(found);
        }
        if changed {
            self.changed();
        }
        self.agents_now()
    }

    /// Asks Codex about its account and limits now (the card opened, or a run hit a limit), unless
    /// it is being asked already. Returns what it said.
    async fn probe_codex(&self) -> Option<Usage> {
        if self.probing.swap(true, Ordering::SeqCst) {
            return None;
        }
        let Some(host) = self.host().cloned() else {
            self.probing.store(false, Ordering::SeqCst);
            return None;
        };
        let path_var = host.shell_path().await;
        let found = host.agent(Harness::Codex, &path_var, true).await;
        *self.last_probe.lock().unwrap() = Some(Instant::now());
        let usage = found.usage.clone();
        if self.found(found) {
            self.changed();
        }
        self.probing.store(false, Ordering::SeqCst);
        usage
    }

    /// Takes what was found of an agent. A look without its probe keeps the last probe's account
    /// for the same CLI; another account forgets the windows the last one reported. True when the
    /// card changes.
    fn found(&self, mut found: AgentInfo) -> bool {
        let harness = found.harness;
        let usage = found.usage.take();
        let changed = {
            let mut agents = self.agents.lock().unwrap();
            let previous = agents.get(&harness).cloned();
            if harness == Harness::Codex
                && usage.is_none()
                && let Some(previous) = &previous
                && previous.cli == found.cli
            {
                found.plan = previous.plan.clone();
                found.email = previous.email.clone();
                found.method = previous.method.clone();
            }
            let changed = previous.as_ref() != Some(&found);
            agents.insert(harness, found.clone());
            changed
        };
        let mut limits = self.limits.lock().unwrap();
        let seen = limits.entry(harness).or_default();
        let forgot = seen.account(found.email.as_deref());
        let replaced = usage.is_some_and(|usage| seen.replace(&usage.windows));
        changed || forgot || replaced
    }

    fn agents_now(&self) -> BTreeMap<Harness, AgentInfo> {
        self.agents.lock().unwrap().clone()
    }

    fn agent_now(&self, harness: Harness) -> AgentInfo {
        self.agents.lock().unwrap().get(&harness).cloned().unwrap_or_else(|| AgentInfo::none(harness))
    }

    // The bridge ----------------------------------------------------------------------------------

    fn key_for(&self, workspace_id: &str, user_id: Option<&str>) -> BridgeResult<(String, String)> {
        let owner = self
            .host()
            .and_then(|host| host.owner(workspace_id, user_id))
            .ok_or_else(|| BridgeError::new("not_found", "No signed-in account has that workspace."))?;
        Ok((store::key(&owner, workspace_id), owner))
    }

    /// D19's card for one account's workspace. Its opening asks Codex about its account and
    /// limits again, at most once a minute.
    pub fn view(self: &Arc<Self>, workspace_id: &str, user_id: Option<&str>) -> BridgeResult<MacRunsView> {
        let (key, _) = self.key_for(workspace_id, user_id)?;
        let stale = self.last_probe.lock().unwrap().is_none_or(|at| at.elapsed() >= CARD_PROBE_EVERY);
        if stale
            && self.agent_now(Harness::Codex).cli.is_some()
            && let Ok(runtime) = tokio::runtime::Handle::try_current()
        {
            let me = self.clone();
            runtime.spawn(async move { me.probe_codex().await });
        }
        Ok(self.view_of(&key))
    }

    fn view_of(&self, key: &str) -> MacRunsView {
        let record = self.store.lock().unwrap().get(key).cloned();
        let link = self.channels.lock().unwrap().get(key).map(|channel| *channel.link.lock().unwrap());
        let message = self.messages.lock().unwrap().get(key).cloned();
        let runs = self.runs.lock().unwrap().values().filter(|run| run.key == key).count()
            + self.starting.lock().unwrap().values().filter(|starting| starting.as_str() == key).count();
        let state = match (&record, link, &message) {
            (None, _, Some(_)) => "error",
            (None, _, None) => "off",
            (Some(_), Some(Link::Online), _) => "online",
            (Some(_), Some(Link::Offline), _) => "offline",
            (Some(_), _, _) => "connecting",
        };
        let user = user_of(key);
        let agents: Vec<AgentView> = Harness::ALL.into_iter().filter(|harness| harness.on_this_os()).map(|harness| self.agent_view(harness, user)).collect();
        let claude = &agents[0];
        let claude_code = ClaudeView {
            installed: claude.installed,
            version: claude.version.clone(),
            adapter: claude.adapter,
            plan: claude.plan.clone(),
            email: claude.email.clone(),
            limits: claude.limits.clone(),
            install: claude.install.clone(),
        };
        MacRunsView {
            on: record.is_some(),
            runner_id: record.as_ref().map(|r| r.runner_id.clone()),
            name: record.as_ref().map(|r| r.name.clone()),
            when_away: record.as_ref().map(|r| r.when_away).unwrap_or_default(),
            keep_awake: record.as_ref().map(|r| r.keep_awake).unwrap_or_default(),
            keeping_awake: self.power.keeping_awake(),
            state,
            message,
            claude_code,
            agents,
            runs,
        }
    }

    fn agent_view(&self, harness: Harness, user: &str) -> AgentView {
        let agent = self.agent_now(harness);
        let limits = self.limits.lock().unwrap().get(&harness).map(|seen| seen.views(unix_now())).unwrap_or_default();
        let antigravity = (harness == Harness::Antigravity).then(|| self.antigravity_view(user));
        let signed_in = antigravity.as_ref().is_some_and(|view| view.sign_in.state == "signedIn");
        AgentView {
            id: harness.id(),
            name: harness.name(),
            installed: agent.cli.is_some(),
            version: agent.version.clone(),
            adapter: agent.adapter.is_some(),
            ready: self.ready_for(&agent, user),
            plan: agent.plan.clone(),
            email: agent.email.clone(),
            method: if harness == Harness::Antigravity { signed_in.then(|| crate::antigravity::SIGN_IN_METHOD.to_string()) } else { agent.method.clone() },
            note: agent.note.clone(),
            limits,
            install: self.install_view(harness),
            antigravity,
        }
    }

    /// Whether this Mac runs an agent for an account: its CLI and adapter are here, and for
    /// Antigravity the account turned it on and signed in.
    fn ready_for(&self, agent: &AgentInfo, user: &str) -> bool {
        agent.ready() && (agent.harness != Harness::Antigravity || self.agy.lock().unwrap().ready(user))
    }

    fn antigravity_view(&self, user: &str) -> AntigravityView {
        let settings = self.agy.lock().unwrap().clone();
        let account = settings.account(user);
        let signing = self.signing_in.lock().unwrap().get(user).cloned();
        let sign_in = match (signing, &account.signed_in_at) {
            (Some(SigningIn::Starting), _) => SignInView { state: "starting", url: None, message: None, at: None },
            (Some(SigningIn::Waiting(url)), _) => SignInView { state: "waitingForCode", url: Some(url), message: None, at: None },
            (Some(SigningIn::Verifying), _) => SignInView { state: "verifying", url: None, message: None, at: None },
            (Some(SigningIn::Failed(message)), _) => SignInView { state: "failed", url: None, message: Some(message), at: None },
            (None, Some(at)) => SignInView { state: "signedIn", url: None, message: None, at: Some(at.clone()) },
            (None, None) => SignInView { state: "signedOut", url: None, message: None, at: None },
        };
        AntigravityView { enabled: account.enabled, own: settings.own.clone(), sign_in }
    }

    fn install_view(&self, harness: Harness) -> InstallView {
        let (state, message) = match self.installing.lock().unwrap().get(&harness) {
            None | Some(Installing::Idle) => ("idle", None),
            Some(Installing::Now) => ("installing", None),
            Some(Installing::Failed(message)) => ("failed", Some(message.clone())),
        };
        if harness == Harness::Antigravity {
            let progress = if state == "installing" { *self.agy_progress.lock().unwrap() } else { None };
            let update = crate::antigravity::install::outdated(&self.data_dir, &self.agy_pin);
            return InstallView { state, message, version: self.agy_pin.version.clone(), update, progress };
        }
        let pinned = &self.pins[&harness];
        InstallView { state, message, version: pinned.version.clone(), update: adapter_install::outdated(&pinned.folder(&self.data_dir), pinned), progress: None }
    }

    /// `installClaudeAdapter(workspaceId)`: `installAdapter(workspaceId, "claude-code")`.
    pub async fn install_adapter(&self, workspace_id: &str, user_id: Option<&str>) -> BridgeResult<MacRunsView> {
        self.install_agent_adapter(workspace_id, Harness::ClaudeCode.id(), user_id).await
    }

    /// `installAdapter(workspaceId, agent)`: installs that agent's pinned adapter into the app's
    /// own folder (src/claude_code/adapter_install.rs), with the login shell's `npm`, and looks for
    /// it again. Resolves with `macRuns` once it is done; a second press while it installs changes
    /// nothing.
    pub async fn install_agent_adapter(&self, workspace_id: &str, agent: &str, user_id: Option<&str>) -> BridgeResult<MacRunsView> {
        let harness = Harness::parse(agent).ok_or_else(|| BridgeError::new("invalid", format!("There is no adapter to install for \"{agent}\".")))?;
        let (key, _) = self.key_for(workspace_id, user_id)?;
        {
            let mut installing = self.installing.lock().unwrap();
            if installing.get(&harness) == Some(&Installing::Now) {
                drop(installing);
                return Ok(self.view_of(&key));
            }
            installing.insert(harness, Installing::Now);
        }
        // A call dropped halfway leaves Install pressable again.
        let _reset = ResetInstalling(&self.installing, harness);
        self.changed();
        let path_var = match self.agent_now(harness).path_var {
            Some(path) => path,
            None => crate::claude_code::detect::shell_path_or_default().await,
        };
        let result = if harness == Harness::Antigravity {
            self.install_agy(&path_var).await
        } else {
            let pinned = &self.pins[&harness];
            adapter_install::install(&pinned.folder(&self.data_dir), pinned, &path_var, &[]).await
        };
        self.installing.lock().unwrap().insert(
            harness,
            match &result {
                Ok(_) => Installing::Idle,
                Err(error) => Installing::Failed(error.message.clone()),
            },
        );
        self.refresh_agents(false).await;
        self.changed();
        match result {
            Ok(_) => Ok(self.view_of(&key)),
            Err(error) => Err(BridgeError::new(error.code, error.message)),
        }
    }

    // Antigravity (src/antigravity) ---------------------------------------------------------------

    fn save_agy(&self) {
        let settings = self.agy.lock().unwrap().clone();
        if let Err(error) = settings.save(&self.data_dir) {
            tracing::warn!("antigravity/accounts.json: {error}");
        }
    }

    /// How the app starts `agy` for an account: its `agy`, the account's own profile, the app's
    /// temporary folder for it, and the login shell's `PATH`.
    fn agy_launch(&self, user: &str) -> BridgeResult<crate::antigravity::auth::Launch> {
        let agent = self.agent_now(Harness::Antigravity);
        let agy = agent.cli.clone().ok_or_else(|| BridgeError::new("not_installed", "Install Antigravity first."))?;
        Ok(crate::antigravity::auth::Launch {
            agy,
            profile: crate::antigravity::Profile::of(&self.data_dir, user),
            base: crate::antigravity::browser::base_dir(),
            path_var: agent.path_var.clone(),
        })
    }

    /// Install for Antigravity: Google's pinned `agy`, downloaded and checked, its progress on the card.
    async fn install_agy(&self, path_var: &str) -> Result<PathBuf, adapter_install::InstallError> {
        let pin = self.agy_pin.clone();
        let target = pin
            .target()
            .cloned()
            .ok_or_else(|| adapter_install::InstallError { code: "install_failed", message: "Google makes no agy for this Mac.".into() })?;
        *self.agy_progress.lock().unwrap() = Some(0);
        let host = self.host().cloned();
        let progress = |percent: u8| {
            *self.agy_progress.lock().unwrap() = Some(percent);
            if let Some(host) = &host {
                host.changed();
            }
        };
        let base = crate::antigravity::browser::base_dir();
        let result = crate::antigravity::install::install(&self.data_dir, &pin, &target, &base, Some(path_var), &progress).await;
        *self.agy_progress.lock().unwrap() = None;
        result.map_err(|error| adapter_install::InstallError { code: error.code, message: error.message })
    }

    /// A run's command: `agy acp … --process-per-session` in the account's profile.
    fn antigravity_command(&self, agent: &AgentInfo, profile: &crate::antigravity::Profile) -> Option<AgentCommand> {
        let agy = agent.cli.as_ref()?;
        profile.prepare().ok()?;
        let base = crate::antigravity::browser::base_dir();
        let helper = crate::antigravity::browser::helper(&base).ok()?;
        let tmp = crate::antigravity::browser::run_dir(&base).ok()?;
        let mut command = crate::antigravity::run_command(agy, profile, &helper, &tmp, agent.path_var.as_deref());
        command.temp = Some(tmp);
        Some(command)
    }

    /// A run found the account's profile signed out: the card says so, and the heartbeat stops
    /// listing Antigravity for it.
    fn antigravity_signed_out(&self, user: &str) {
        let changed = match self.agy.lock().unwrap().accounts.get_mut(user) {
            Some(account) if account.signed_in_at.is_some() => {
                account.signed_in_at = None;
                true
            }
            _ => false,
        };
        if changed {
            self.save_agy();
            self.changed();
        }
    }

    /// `setAntigravity(workspaceId, on)`: on is the person's OK to the notice, for this account.
    pub async fn set_antigravity(&self, workspace_id: &str, on: bool, user_id: Option<&str>) -> BridgeResult<MacRunsView> {
        let (key, owner) = self.key_for(workspace_id, user_id)?;
        self.agy.lock().unwrap().accounts.entry(owner).or_default().enabled = on;
        self.save_agy();
        self.changed();
        Ok(self.view_of(&key))
    }

    /// `signInAntigravity(workspaceId)`: starts `agy acp --login` in the account's profile and
    /// opens Google's sign-in page in the person's browser. Only the person's click starts it.
    pub async fn sign_in_antigravity(&self, workspace_id: &str, user_id: Option<&str>) -> BridgeResult<MacRunsView> {
        let (key, owner) = self.key_for(workspace_id, user_id)?;
        if !self.agy.lock().unwrap().account(&owner).enabled {
            return Err(BridgeError::new("invalid", "Turn on Antigravity first."));
        }
        let launch = self.agy_launch(&owner)?;
        // One sign-in at a time for an account: a new one ends the last.
        let old = self.logins.lock().await.remove(&owner);
        if let Some(old) = old {
            old.cancel().await;
        }
        self.signing_in.lock().unwrap().insert(owner.clone(), SigningIn::Starting);
        self.changed();
        match crate::antigravity::auth::start_login(&launch).await {
            Ok(login) => {
                let url = login.url.clone();
                if let Some(host) = self.host() {
                    host.open_link(&url);
                }
                self.logins.lock().await.insert(owner.clone(), login);
                self.signing_in.lock().unwrap().insert(owner, SigningIn::Waiting(url));
                self.changed();
                Ok(self.view_of(&key))
            }
            Err(error) => {
                self.signing_in.lock().unwrap().insert(owner, SigningIn::Failed(error.message.clone()));
                self.changed();
                Err(BridgeError::new("sign_in_failed", error.message))
            }
        }
    }

    /// `sendAntigravityCode(workspaceId, code)`: the code Google showed goes to `agy`, which signs
    /// in; then a fresh `agy acp` checks it.
    pub async fn send_antigravity_code(&self, workspace_id: &str, code: &str, user_id: Option<&str>) -> BridgeResult<MacRunsView> {
        let (key, owner) = self.key_for(workspace_id, user_id)?;
        let login = self.logins.lock().await.remove(&owner).ok_or_else(|| BridgeError::new("invalid", "Start signing in first."))?;
        self.signing_in.lock().unwrap().insert(owner.clone(), SigningIn::Verifying);
        self.changed();
        let result = async {
            login.finish(code).await?;
            let launch = self.agy_launch(&owner).map_err(|error| crate::antigravity::auth::AuthError { code: "sign_in_failed", message: error.message })?;
            crate::antigravity::auth::check(&launch).await
        }
        .await;
        match result {
            Ok(version) => {
                {
                    let mut settings = self.agy.lock().unwrap();
                    let account = settings.accounts.entry(owner.clone()).or_default();
                    account.signed_in_at = Some(crate::claude_code::now_rfc3339());
                    account.version = version.or(account.version.take());
                }
                self.save_agy();
                self.signing_in.lock().unwrap().remove(&owner);
                self.refresh_agents(false).await;
                self.changed();
                Ok(self.view_of(&key))
            }
            Err(error) => {
                let message = if error.code == "signed_out" { "Google didn't finish signing in to Antigravity. Start sign-in again.".to_string() } else { error.message };
                self.signing_in.lock().unwrap().insert(owner, SigningIn::Failed(message.clone()));
                self.changed();
                Err(BridgeError::new(if error.code == "invalid" { "invalid" } else { "sign_in_failed" }, message))
            }
        }
    }

    /// `cancelAntigravitySignIn(workspaceId)`.
    pub async fn cancel_antigravity_sign_in(&self, workspace_id: &str, user_id: Option<&str>) -> BridgeResult<MacRunsView> {
        let (key, owner) = self.key_for(workspace_id, user_id)?;
        let login = self.logins.lock().await.remove(&owner);
        if let Some(login) = login {
            login.cancel().await;
        }
        self.signing_in.lock().unwrap().remove(&owner);
        self.changed();
        Ok(self.view_of(&key))
    }

    /// `signOutAntigravity(workspaceId)`: ACP `logout` in the account's profile, which `agy`
    /// carries out itself.
    pub async fn sign_out_antigravity(&self, workspace_id: &str, user_id: Option<&str>) -> BridgeResult<MacRunsView> {
        let (key, owner) = self.key_for(workspace_id, user_id)?;
        let launch = self.agy_launch(&owner)?;
        crate::antigravity::auth::sign_out(&launch).await.map_err(|error| BridgeError::new("failed", error.message))?;
        self.antigravity_signed_out(&owner);
        self.changed();
        Ok(self.view_of(&key))
    }

    /// `setAntigravityPath(workspaceId, path)`: the person's own `agy` instead of the app's copy;
    /// None goes back to the app's.
    pub async fn set_antigravity_path(&self, workspace_id: &str, path: Option<&str>, user_id: Option<&str>) -> BridgeResult<MacRunsView> {
        let (key, _) = self.key_for(workspace_id, user_id)?;
        let own = match path.map(str::trim).filter(|path| !path.is_empty()) {
            Some(path) => Some(crate::antigravity::own_agy(path).map_err(|message| BridgeError::new("invalid", message))?.display().to_string()),
            None => None,
        };
        self.agy.lock().unwrap().own = own;
        self.save_agy();
        self.refresh_agents(false).await;
        self.changed();
        Ok(self.view_of(&key))
    }

    /// `setMacRuns(workspaceId, on)`.
    pub async fn set(self: &Arc<Self>, workspace_id: &str, on: bool, user_id: Option<&str>) -> BridgeResult<MacRunsView> {
        let (key, owner) = self.key_for(workspace_id, user_id)?;
        if on { self.turn_on(&key, &owner, workspace_id).await } else { self.turn_off(&key).await }
    }

    async fn turn_on(self: &Arc<Self>, key: &str, owner: &str, workspace_id: &str) -> BridgeResult<MacRunsView> {
        if self.store.lock().unwrap().get(key).is_some() {
            return Ok(self.view_of(key));
        }
        let host = self.host().cloned().ok_or_else(|| BridgeError::new("failed", "The app is still starting. Try again in a moment."))?;
        if host.root(owner, workspace_id).await.is_none() {
            return Err(BridgeError::new("not_a_drive", "Turn this workspace on as a drive or a folder on this computer first."));
        }
        // At least one agent ready: its CLI and its adapter both found (and Antigravity turned on
        // and signed in for this account).
        let agents = self.refresh_agents(true).await;
        if !agents.values().any(|agent| self.ready_for(agent, owner)) {
            let antigravity = agents.get(&Harness::Antigravity).is_some_and(|agent| agent.cli.is_some()) && self.agy.lock().unwrap().account(owner).enabled;
            if antigravity && !agents.iter().any(|(harness, agent)| *harness != Harness::Antigravity && agent.cli.is_some()) {
                return Err(BridgeError::new("adapter_not_found", "Antigravity isn't signed in yet. Sign in, then turn this on."));
            }
            return Err(match Harness::ALL.into_iter().filter(|harness| *harness != Harness::Antigravity).find(|harness| agents.get(harness).is_some_and(|agent| agent.cli.is_some())) {
                Some(harness) => {
                    BridgeError::new("adapter_not_found", format!("{}'s ACP adapter isn't installed. Install it, then turn this on.", harness.name()))
                }
                None => BridgeError::new("agent_not_found", "Neither Claude Code nor Codex is installed on this computer."),
            });
        }
        let session = host.session(owner).ok_or_else(|| BridgeError::new("signed_out", "This account is signed out. Sign in again."))?;
        let created = self.client.create_mac(&session, workspace_id, &self.device).await.map_err(bridge_error)?;
        self.tokens.set(key, "Otterflo: Run my tasks on this computer", &created.token)?;
        let record = MacRecord {
            user_id: owner.to_string(),
            workspace_id: workspace_id.to_string(),
            runner_id: created.runner.id.clone(),
            name: created.runner.name.clone(),
            when_away: created.runner.when_away.as_deref().and_then(WhenAway::parse).unwrap_or_default(),
            keep_awake: created.runner.keep_awake.as_deref().and_then(KeepAwake::parse).unwrap_or_default(),
            turned_on_at: crate::claude_code::now_rfc3339(),
        };
        self.power.set_setting(key, record.keep_awake);
        self.store.lock().unwrap().put(record);
        self.save();
        self.messages.lock().unwrap().remove(key);
        self.open(key, created.token);
        self.changed();
        Ok(self.view_of(key))
    }

    /// Turns a Mac off: its runs end, the API forgets it (`DELETE`), and so does this Mac.
    async fn turn_off(&self, key: &str) -> BridgeResult<MacRunsView> {
        let Some(record) = self.store.lock().unwrap().get(key).cloned() else {
            self.messages.lock().unwrap().remove(key);
            self.changed();
            return Ok(self.view_of(key));
        };
        self.close(key);
        let session = self.host().and_then(|host| host.session(&record.user_id));
        let told = match session {
            Some(session) => match self.client.delete_mac(&session, &record.runner_id).await {
                Ok(()) => true,
                Err(error) => {
                    tracing::warn!("Otterflo didn't hear this computer was turned off: {}", error.message);
                    false
                }
            },
            None => false,
        };
        // The API ends the runs it was told about; otherwise they end from here, saying why.
        self.end_runs(key, if told { StopReason::Off } else { StopReason::TurnedOff });
        self.forget(key);
        self.changed();
        Ok(self.view_of(key))
    }

    /// `setWhenAway(workspaceId, whenAway)`.
    pub async fn set_when_away(&self, workspace_id: &str, when_away: &str, user_id: Option<&str>) -> BridgeResult<MacRunsView> {
        let when_away = WhenAway::parse(when_away).ok_or_else(|| BridgeError::new("invalid", "If this computer sleeps is ask or wait."))?;
        let (key, owner) = self.key_for(workspace_id, user_id)?;
        let record =
            self.store.lock().unwrap().get(&key).cloned().ok_or_else(|| BridgeError::new("invalid", "Turn on Run my tasks on this computer first."))?;
        let session = self
            .host()
            .and_then(|host| host.session(&owner))
            .ok_or_else(|| BridgeError::new("signed_out", "This account is signed out. Sign in again."))?;
        self.client.update_mac(&session, &record.runner_id, json!({ "whenAway": when_away.as_str() })).await.map_err(bridge_error)?;
        if let Some(record) = self.store.lock().unwrap().get_mut(&key) {
            record.when_away = when_away;
        }
        self.save();
        self.changed();
        Ok(self.view_of(&key))
    }

    /// `setKeepAwake(workspaceId, keepAwake)`: "Keep this Mac awake for runs", `keepAwake` on the
    /// Mac's row (`PATCH /v1/runners/:id`). This app is what acts on it, so an API that doesn't
    /// keep it yet (a `400` for the field) leaves it set here all the same.
    pub async fn set_keep_awake(&self, workspace_id: &str, keep_awake: &str, user_id: Option<&str>) -> BridgeResult<MacRunsView> {
        let keep_awake = KeepAwake::parse(keep_awake)
            .ok_or_else(|| BridgeError::new("invalid", "Keep this computer awake is running_on_power, running, on_power or never."))?;
        let (key, owner) = self.key_for(workspace_id, user_id)?;
        let record =
            self.store.lock().unwrap().get(&key).cloned().ok_or_else(|| BridgeError::new("invalid", "Turn on Run my tasks on this computer first."))?;
        let session = self
            .host()
            .and_then(|host| host.session(&owner))
            .ok_or_else(|| BridgeError::new("signed_out", "This account is signed out. Sign in again."))?;
        match self.client.update_mac(&session, &record.runner_id, json!({ "keepAwake": keep_awake.as_str() })).await {
            Ok(_) => {}
            Err(error) if error.status == 400 => tracing::info!("Otterflo doesn't keep keepAwake on this computer's row yet: {}", error.message),
            Err(error) => return Err(bridge_error(error)),
        }
        if let Some(record) = self.store.lock().unwrap().get_mut(&key) {
            record.keep_awake = keep_awake;
        }
        self.save();
        self.power.set_setting(&key, keep_awake);
        self.changed();
        Ok(self.view_of(&key))
    }

    /// An account signs out of this Mac: its Macs turn off first, while its session still works.
    pub async fn turn_off_user(&self, user_id: &str) {
        let keys: Vec<String> = self.store.lock().unwrap().macs.iter().filter(|mac| mac.user_id == user_id).map(MacRecord::key).collect();
        for key in keys {
            let _ = self.turn_off(&key).await;
        }
    }

    /// A workspace's drive or folder was turned off: its Mac turns off unless the workspace is
    /// still on this Mac the other way (a drive replaced by a folder).
    pub async fn workspace_changed(&self, workspace_id: &str, user_id: Option<&str>) {
        let Ok((key, owner)) = self.key_for(workspace_id, user_id) else { return };
        if self.store.lock().unwrap().get(&key).is_none() {
            return;
        }
        let here = match self.host() {
            Some(host) => host.root(&owner, workspace_id).await.is_some(),
            None => true,
        };
        if !here {
            let _ = self.turn_off(&key).await;
        }
    }

    /// The backstop for what the bridge didn't see: an account gone, a workspace off this Mac.
    async fn reconcile(&self) {
        let Some(host) = self.host().cloned() else { return };
        let records = self.store.lock().unwrap().macs.clone();
        for record in records {
            let key = record.key();
            if host.owner(&record.workspace_id, Some(&record.user_id)).as_deref() != Some(record.user_id.as_str()) {
                // Signed out, or no longer in the workspace: nothing to tell the API with.
                self.close(&key);
                self.end_runs(&key, StopReason::Off);
                self.forget(&key);
                self.changed();
            } else if host.root(&record.user_id, &record.workspace_id).await.is_none() {
                let _ = self.turn_off(&key).await;
            }
        }
    }

    /// The app quits: each run ends, saying so, and the channels close.
    pub async fn shutdown(&self) {
        let handles: Vec<Arc<RunHandle>> = self.runs.lock().unwrap().values().cloned().collect();
        for handle in &handles {
            handle.end(StopReason::Quit);
        }
        let _ = tokio::time::timeout(QUIT_WAIT, async {
            for handle in &handles {
                handle.done.wait().await;
            }
        })
        .await;
        let keys: Vec<String> = self.channels.lock().unwrap().keys().cloned().collect();
        for key in keys {
            self.close(&key);
        }
        self.power.release_all();
    }

    // The channel --------------------------------------------------------------------------------

    fn open(self: &Arc<Self>, key: &str, token: String) {
        let channel = Arc::new(Channel { key: key.to_string(), token, stop: Signal::new(), link: Mutex::new(Link::Connecting) });
        if let Some(old) = self.channels.lock().unwrap().insert(key.to_string(), channel.clone()) {
            old.stop.fire();
        }
        let me = self.clone();
        let beating = channel.clone();
        tokio::spawn(async move { me.heartbeats(beating).await });
        let me = self.clone();
        tokio::spawn(async move { me.work(channel).await });
    }

    fn close(&self, key: &str) {
        if let Some(channel) = self.channels.lock().unwrap().remove(key) {
            channel.stop.fire();
        }
    }

    fn end_runs(&self, key: &str, reason: StopReason) {
        let handles: Vec<Arc<RunHandle>> = self.runs.lock().unwrap().values().filter(|run| run.key == key).cloned().collect();
        for handle in handles {
            handle.end(reason);
        }
    }

    fn forget(&self, key: &str) {
        self.power.forget(key);
        self.store.lock().unwrap().remove(key);
        self.save();
        if let Err(error) = self.tokens.delete(key) {
            tracing::warn!("Keychain: {error}");
        }
    }

    /// The API refused the token: turned off elsewhere, or the person left the workspace. The
    /// API ended its runs already.
    fn refused(&self, key: &str) {
        tracing::warn!("Otterflo refused a Mac's token; turning it off here");
        self.close(key);
        self.end_runs(key, StopReason::Off);
        self.forget(key);
        self.messages.lock().unwrap().insert(key.to_string(), REFUSED_MESSAGE.to_string());
        self.changed();
    }

    fn set_link(&self, channel: &Channel, link: Link) {
        let changed = {
            let mut current = channel.link.lock().unwrap();
            let changed = *current != link;
            *current = link;
            changed
        };
        if changed {
            self.changed();
        }
    }

    /// The runs this Mac holds now, for its heartbeat.
    fn runs_of(&self, key: &str) -> Vec<String> {
        let mut runs: Vec<String> = self.runs.lock().unwrap().values().filter(|run| run.key == key).map(|run| run.run_id.clone()).collect();
        runs.extend(self.starting.lock().unwrap().iter().filter(|(_, of)| of.as_str() == key).map(|(id, _)| id.clone()));
        runs.sort();
        runs
    }

    /// Each agent whose CLI and adapter are here, with its account as its CLI reports it; and
    /// Claude Code's alone under its older name, for an API from before 2026-11-28.
    pub fn heartbeat_body(&self, key: &str) -> Heartbeat {
        let agents = self.agents_now();
        let user = user_of(key);
        let ready: Vec<&AgentInfo> = Harness::ALL.iter().filter_map(|harness| agents.get(harness)).filter(|agent| self.ready_for(agent, user)).collect();
        let claude = agents.get(&Harness::ClaudeCode).cloned().unwrap_or_else(|| AgentInfo::none(Harness::ClaudeCode));
        Heartbeat {
            version: env!("CARGO_PKG_VERSION").to_string(),
            agents: ready.iter().map(|agent| agent.harness.id().to_string()).collect(),
            runs: self.runs_of(key),
            accounts: ready
                .iter()
                .map(|agent| {
                    let method = if agent.harness == Harness::Antigravity { Some(crate::antigravity::SIGN_IN_METHOD.to_string()) } else { agent.method.clone() };
                    let report = AccountReport { version: agent.version.clone(), plan: agent.plan.clone(), email: agent.email.clone(), method };
                    (agent.harness.id().to_string(), report)
                })
                .collect(),
            claude_code: ClaudeCodeReport { version: claude.version, plan: claude.plan, email: claude.email },
            power: Some(self.power.report()),
            ..Heartbeat::default()
        }
    }

    async fn heartbeats(self: Arc<Self>, channel: Arc<Channel>) {
        loop {
            if channel.stop.is_set() {
                return;
            }
            // Plugged in or unplugged since the last one: held or released to match.
            self.power.tick();
            let body = self.heartbeat_body(&channel.key);
            match self.client.heartbeat(&channel.token, &body).await {
                Ok(_) => self.set_link(&channel, Link::Online),
                Err(error) if error.status == 401 => return self.refused(&channel.key),
                Err(error) if error.transient() => self.set_link(&channel, Link::Offline),
                Err(error) => tracing::warn!("This computer's heartbeat was refused: {}", error.message),
            }
            tokio::select! {
                _ = tokio::time::sleep(HEARTBEAT) => {}
                _ = channel.stop.wait() => return,
            }
        }
    }

    async fn work(self: Arc<Self>, channel: Arc<Channel>) {
        let mut cursor: Option<String> = None;
        let mut backoff = Duration::from_secs(1);
        while !channel.stop.is_set() {
            // No cap on runs at once (the founder, 2026-12-14: "Why don't we just have unlimited?",
            // after chats sat waiting behind a cap of 2): Claude Code has none of its own, so the
            // person's plan limits and the Mac's memory are the ceiling.
            let room = true;
            let polled = tokio::select! {
                polled = self.client.work(&channel.token, WORK_WAIT, cursor.as_deref(), room) => polled,
                _ = channel.stop.wait() => return,
            };
            match polled {
                Ok(work) => {
                    backoff = Duration::from_secs(1);
                    self.set_link(&channel, Link::Online);
                    cursor = Some(work.cursor);
                    for item in &work.items {
                        self.item(&channel, item);
                    }
                }
                Err(error) if error.status == 401 => return self.refused(&channel.key),
                Err(error) => {
                    if error.transient() {
                        self.set_link(&channel, Link::Offline);
                    }
                    tracing::debug!("This computer's work poll failed ({}); trying again in {} s", error.message, backoff.as_secs());
                    tokio::select! {
                        _ = tokio::time::sleep(backoff) => {}
                        _ = channel.stop.wait() => return,
                    }
                    backoff = (backoff * 2).min(MAX_BACKOFF);
                }
            }
        }
    }

    fn item(self: &Arc<Self>, channel: &Arc<Channel>, item: &Value) {
        match item.get("type").and_then(Value::as_str) {
            Some("run") => {
                let Some(run_id) = item.get("runId").and_then(Value::as_str).filter(|id| is_uuid(id)).map(str::to_string) else { return };
                {
                    let runs = self.runs.lock().unwrap();
                    let mut starting = self.starting.lock().unwrap();
                    if runs.contains_key(&run_id) || starting.contains_key(&run_id) {
                        return;
                    }
                    starting.insert(run_id.clone(), channel.key.clone());
                }
                let me = self.clone();
                let channel = channel.clone();
                tokio::spawn(async move { me.take(channel, run_id).await });
            }
            Some("control") => {
                let Some(control) = item.get("control") else { return };
                let Some(run_id) = control.get("runId").and_then(Value::as_str) else { return };
                let handle = self.runs.lock().unwrap().get(run_id).cloned();
                match handle {
                    Some(handle) => handle.control(control),
                    None if control.get("type").and_then(Value::as_str) == Some("stop") && self.starting.lock().unwrap().contains_key(run_id) => {
                        self.stops.lock().unwrap().insert(run_id.to_string(), StopReason::of_stop(control));
                    }
                    None => {}
                }
            }
            // Source requests never come to a Mac; anything newer is left alone.
            _ => {}
        }
    }

    /// Claims a run sent to this Mac, reads its context, and runs it.
    async fn take(self: Arc<Self>, channel: Arc<Channel>, run_id: String) {
        let done = |me: &Self| {
            me.starting.lock().unwrap().remove(&run_id);
            me.stops.lock().unwrap().remove(&run_id);
        };
        let lease = match self.client.claim(&channel.token, &run_id).await {
            Ok(lease) => lease,
            Err(error) => {
                if error.status == 401 {
                    self.refused(&channel.key);
                }
                tracing::debug!("A run wasn't claimed: {}", error.message);
                return done(&self);
            }
        };
        let outbox = Outbox::start(Arc::new(LeasePoster { client: self.client.clone(), lease: lease.clone(), run_id: run_id.clone() }));
        let handle = RunHandle::with_connectors(&run_id, &channel.key, self.connectors.clone());
        self.runs.lock().unwrap().insert(run_id.clone(), handle.clone());
        let stopped = self.stops.lock().unwrap().get(&run_id).copied();
        if let Some(reason) = stopped {
            handle.end(reason);
        }
        done(&self);
        self.changed();
        self.run(channel, handle, lease, outbox).await;
        self.runs.lock().unwrap().remove(&run_id);
        self.power.run_ended(&run_id);
        self.changed();
    }

    async fn run(self: &Arc<Self>, channel: Arc<Channel>, handle: Arc<RunHandle>, lease: String, outbox: Arc<Outbox>) {
        let run_id = handle.run_id.clone();
        let context = match self.context(&lease, &run_id).await {
            Ok(context) => context,
            Err(error) if error.status == 404 || error.status == 401 => return outbox.close(),
            Err(error) => {
                outbox.push("run.failed", json!({ "error": format!("{} couldn't read the run's context: {}", self.device, error.message) }));
                let _ = outbox.flush(Duration::from_secs(60)).await;
                return outbox.close();
            }
        };
        let status = context.pointer("/run/status").and_then(Value::as_str).unwrap_or("queued");
        if status != "queued" {
            // Stopped between the claim and the context: the stop came to this Mac, so it ends it.
            if status == "stopped" && context.pointer("/run/finishedAt").is_none_or(Value::is_null) {
                outbox.push(
                    "run.finished",
                    json!({ "status": "stopped", "summary": "Stopped before it started.", "usage": { "inputTokens": 0, "outputTokens": 0, "costCents": 0 }, "changedFiles": [], "conflicts": [] }),
                );
                let _ = outbox.flush(Duration::from_secs(60)).await;
            }
            return outbox.close();
        }
        // It goes: the Mac stays awake for it, as its setting says, for its maxMinutes plus 5.
        self.power.run_started(&run_id, &channel.key, context.pointer("/budget/maxMinutes").and_then(Value::as_u64));
        let spec = match RunSpec::from_context(&context, &lease, &self.device) {
            Ok(spec) => spec,
            Err(error) => {
                outbox.push("run.failed", json!({ "error": error }));
                let _ = outbox.flush(Duration::from_secs(60)).await;
                return outbox.close();
            }
        };
        let record = self.store.lock().unwrap().get(&channel.key).cloned();
        let Some(host) = self.host().cloned() else { return outbox.close() };
        let root = match &record {
            Some(record) => host.root(&record.user_id, &record.workspace_id).await,
            None => None,
        };
        // The run's own agent: the person's Claude Code or Codex, or Antigravity in the account's
        // own profile, as found here.
        let harness = spec.harness;
        let agent = self.agent_now(harness);
        let user = record.as_ref().map(|record| record.user_id.clone()).unwrap_or_default();
        let profile = (harness == Harness::Antigravity).then(|| crate::antigravity::Profile::of(&self.data_dir, &user));
        let command = match (&profile, harness) {
            (Some(profile), Harness::Antigravity) => {
                // Chats the person types only: the API refuses anything else, and so does the app.
                let chat = spec.run.get("kind").and_then(Value::as_str) == Some("chat");
                if !chat || !self.ready_for(&agent, &user) {
                    outbox.push("run.started", json!({ "run": spec.run }));
                    let why = if !chat {
                        "Antigravity runs on your Mac only for chats you type yourself.".to_string()
                    } else if agent.ready() {
                        harness.not_signed_in(&self.device)
                    } else {
                        harness.no_adapter(&self.device)
                    };
                    outbox.push("run.failed", json!({ "error": why, "usage": { "inputTokens": 0, "outputTokens": 0, "costCents": 0 }, "changedFiles": [], "conflicts": [] }));
                    let _ = outbox.flush(Duration::from_secs(60)).await;
                    return outbox.close();
                }
                self.antigravity_command(&agent, profile)
            }
            _ => agent.command(),
        };
        // The repos of the run's context that are cloned here get the conversation's worktrees.
        let setup = match &record {
            Some(record) if !spec.repos.is_empty() => match host.repo_home(&record.user_id, &record.workspace_id).await {
                Some(home) => Some(repos::RepoSetup {
                    git: host.git().await,
                    home,
                    store: self.worktrees.clone(),
                    place_id: record.key(),
                    task_id: spec.task_id.clone(),
                    chat_id: spec.chat_id.clone(),
                    private: Some((crate::private_files::Store::at(&self.data_dir), crate::private_files::Kind::of(&spec.kind))),
                }),
                None => None,
            },
            _ => None,
        };
        let had_repos = setup.is_some();
        let io: Arc<dyn RunIo> = Arc::new(LeaseIo { client: self.client.clone(), lease, run_id, host, macs: self.clone(), harness, profile, user });
        run::execute(spec, root, command, outbox, handle, io, setup).await;
        if had_repos {
            self.sweep_worktrees().await;
        }
    }

    /// A window a run's adapter reported (Claude Code's `usage_update`, or the error of a prompt
    /// that hit the limit), for D19.
    fn note_limit(&self, harness: Harness, limit: &PlanLimit) {
        if self.limits.lock().unwrap().entry(harness).or_default().note(limit) {
            self.changed();
        }
    }

    /// The run's context, tried again for about a minute while the API is out of reach.
    async fn context(&self, lease: &str, run_id: &str) -> Result<Value, ClientError> {
        let mut delay = Duration::from_secs(1);
        let mut tries = 0;
        loop {
            match self.client.context(lease, run_id).await {
                Err(error) if error.transient() && tries < 6 => {
                    tries += 1;
                    tokio::time::sleep(delay).await;
                    delay = (delay * 2).min(MAX_BACKOFF);
                }
                other => return other,
            }
        }
    }
}

/// A run's calls with its lease, its edits through the app, and the plan's windows for D19.
struct LeaseIo {
    client: Client,
    lease: String,
    run_id: String,
    host: Arc<dyn Host>,
    macs: Arc<MacRuns>,
    /// The run's agent: whose edits these are, and whose plan.
    harness: Harness,
    /// Antigravity's profile for the run's account: its session log is read for a refused turn.
    profile: Option<crate::antigravity::Profile>,
    user: String,
}

#[async_trait]
impl RunIo for LeaseIo {
    async fn expire(&self, approval_id: &str) -> Option<Value> {
        for delay in [1u64, 2, 4] {
            match self.client.expire(&self.lease, &self.run_id, approval_id).await {
                Ok(answer) => return Some(answer),
                Err(error) if error.transient() => tokio::time::sleep(Duration::from_secs(delay)).await,
                Err(_) => return None,
            }
        }
        None
    }

    fn edited(&self, path: &Path, session: Option<&str>) {
        self.host.edited(path, session, self.harness);
    }

    fn plan_limit(&self, limit: &PlanLimit) {
        self.macs.note_limit(self.harness, limit);
    }

    async fn usage_now(&self) -> Option<Usage> {
        match self.harness {
            Harness::Codex => self.macs.probe_codex().await,
            Harness::ClaudeCode | Harness::Antigravity => None,
        }
    }

    async fn turn_start(&self, session_id: &str) -> i64 {
        let log = self.profile.as_ref().and_then(|profile| crate::antigravity::history::log_of(&profile.app_data(), session_id));
        crate::antigravity::history::last_step(log.as_deref()).await
    }

    async fn turn_error(&self, session_id: &str, after: i64) -> Option<String> {
        let log = crate::antigravity::history::log_of(&self.profile.as_ref()?.app_data(), session_id)?;
        crate::antigravity::history::turn_error(&log, after).await
    }

    fn signed_out(&self) {
        if self.harness == Harness::Antigravity {
            self.macs.antigravity_signed_out(&self.user);
        }
    }

    async fn pushed(&self, push: &Value) {
        for delay in [1u64, 2, 4, 8] {
            match self.client.pushed(&self.lease, &self.run_id, push).await {
                Ok(()) => return,
                Err(error) if error.transient() => tokio::time::sleep(Duration::from_secs(delay)).await,
                Err(error) => {
                    tracing::warn!("The API didn't take a push of the run's branch: {}", error.message);
                    return;
                }
            }
        }
    }

    async fn branch_made(&self, branch: &Value) {
        let mut last = String::new();
        for delay in [1u64, 2, 4, 8] {
            match self.client.branch_made(&self.lease, &self.run_id, branch).await {
                Ok(_) => return,
                Err(error) if error.transient() => {
                    last = error.message;
                    tokio::time::sleep(Duration::from_secs(delay)).await;
                }
                Err(error) => {
                    last = error.message;
                    break;
                }
            }
        }
        // The push report makes the API's record of the branch too: nothing is lost.
        tracing::warn!("The API didn't take the run's new branch: {last}");
    }

    async fn turn_ended(&self, turn: &Value) -> Option<Value> {
        // The same turn again answers the same: a try that timed out is safe to repeat.
        for delay in [1u64, 2, 4, 8, 16] {
            match self.client.turn_ended(&self.lease, &self.run_id, turn).await {
                Ok(answer) => return Some(answer),
                Err(error) if error.transient() => tokio::time::sleep(Duration::from_secs(delay)).await,
                Err(error) => {
                    tracing::warn!("The API didn't take the run's turn end: {}", error.message);
                    return None;
                }
            }
        }
        None
    }
}

/// The pull requests of the conversations whose worktrees a sweep looks at, as the API knows
/// them: `GET /v1/tasks/:taskId/pull-requests` or `GET /v1/chats/:chatId/branches`, with the
/// account's session, once per conversation and sweep. When the API can't say (signed out, a
/// server without the route, offline), git's guess stands.
struct ApiPullRequests<'a> {
    client: &'a Client,
    host: &'a Arc<dyn Host>,
    answers: tokio::sync::Mutex<HashMap<String, Option<Value>>>,
}

#[async_trait]
impl repos::PullRequests for ApiPullRequests<'_> {
    async fn state(&self, record: &repos::WorktreeRecord) -> Option<repos::PullRequest> {
        let (user, workspace) = record.account()?;
        let key = match (&record.task_id, &record.chat_id) {
            (Some(task), _) => format!("task:{workspace}:{task}"),
            (None, Some(chat)) => format!("chat:{chat}"),
            (None, None) => return None,
        };
        let mut answers = self.answers.lock().await;
        if !answers.contains_key(&key) {
            let answer = match (self.host.session(user), &record.task_id, &record.chat_id) {
                (Some(session), Some(task), _) => self.client.task_branches(&session, workspace, task).await.ok(),
                (Some(session), None, Some(chat)) => self.client.chat_branches(&session, chat).await.ok(),
                _ => None,
            };
            answers.insert(key.clone(), answer);
        }
        repos::pull_request_in(answers.get(&key)?.as_ref()?, &record.mount_id, &record.branch)
    }
}

/// The account of a Mac's key, `<userId>.<workspaceId>` (workspace ids have no dots).
fn user_of(key: &str) -> &str {
    key.rsplit_once('.').map(|(user, _)| user).unwrap_or(key)
}

fn unix_now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

fn is_uuid(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 36 && bytes.iter().enumerate().all(|(i, b)| if matches!(i, 8 | 13 | 18 | 23) { *b == b'-' } else { b.is_ascii_hexdigit() })
}

fn bridge_error(error: ClientError) -> BridgeError {
    match error.status {
        0 => BridgeError::new("network", error.message),
        401 => BridgeError::new("signed_out", "This account is signed out. Sign in again."),
        _ => BridgeError::new("failed", error.message),
    }
}

// The app as the host ----------------------------------------------------------------------------

/// The app itself: its accounts, places, agents and edit labels (src/state.rs).
pub struct AppHost(pub tauri::AppHandle);

#[async_trait]
impl Host for AppHost {
    fn owner(&self, workspace_id: &str, user_id: Option<&str>) -> Option<String> {
        use tauri::Manager;
        self.0.state::<crate::state::AppState>().owner_of(workspace_id, user_id)
    }

    fn session(&self, user_id: &str) -> Option<String> {
        use tauri::Manager;
        self.0.state::<crate::state::AppState>().session_token(user_id)
    }

    async fn root(&self, user_id: &str, workspace_id: &str) -> Option<PathBuf> {
        use tauri::Manager;
        let state = self.0.state::<crate::state::AppState>();
        state.workspace_root(&crate::drive_host::domain_id(user_id, workspace_id)).await
    }

    fn edited(&self, path: &Path, session: Option<&str>, agent: Harness) {
        use tauri::Manager;
        self.0.state::<crate::state::AppState>().record_edit(crate::hook_protocol::Edit {
            path: path.display().to_string(),
            tool: "Edit".into(),
            session: session.map(str::to_string),
            agent: Some(agent.id().to_string()),
        });
    }

    fn changed(&self) {
        use tauri::Manager;
        self.0.state::<crate::state::AppState>().notify(crate::state::Change::MacRuns);
    }

    fn open_link(&self, url: &str) {
        if let Err(error) = crate::windows::open_external(url) {
            tracing::warn!("Couldn't open Google's sign-in page: {error}");
        }
    }

    async fn shell_path(&self) -> String {
        crate::claude_code::detect::shell_path_or_default().await
    }

    async fn repo_home(&self, user_id: &str, workspace_id: &str) -> Option<repos::RepoHome> {
        use tauri::Manager;
        self.0.state::<crate::state::AppState>().repo_home(&crate::drive_host::domain_id(user_id, workspace_id)).await
    }

    async fn git(&self) -> Option<crate::folders::git::Git> {
        use tauri::Manager;
        self.0.state::<crate::state::AppState>().person_git().await
    }

    async fn agent(&self, harness: Harness, path_var: &str, probe: bool) -> AgentInfo {
        use crate::claude_code::{account, detect};
        let own = Pinned::of(harness).and_then(|pinned| adapter_install::installed(&pinned.folder(&self.data_dir()), &pinned));
        match harness {
            Harness::ClaudeCode => {
                let claude = detect::find_in(Some(path_var), &detect::usual_places(&self.home()), detect::executable);
                let version = match &claude {
                    Some(claude) => detect::version_of(claude, Some(path_var)).await,
                    None => None,
                };
                let adapter = account::find_adapter(Some(path_var), claude.as_deref(), own);
                let auth = match &claude {
                    Some(claude) => account::auth_status(claude, path_var).await,
                    None => None,
                };
                AgentInfo {
                    cli: claude,
                    version,
                    adapter,
                    path_var: Some(path_var.to_string()),
                    plan: auth.as_ref().and_then(|auth| auth.plan.clone()),
                    email: auth.as_ref().and_then(|auth| auth.email.clone()),
                    method: auth.and_then(|auth| auth.auth_method),
                    ..AgentInfo::none(harness)
                }
            }
            Harness::Codex => {
                let (codex, version) = crate::codex::detect::detect(&self.home(), path_var).await;
                let adapter = crate::codex::account::find_adapter(Some(path_var), codex.as_deref(), own);
                // The account probe: the person's own `codex app-server`, for a moment.
                let probed = match (&codex, probe) {
                    (Some(codex), true) => crate::codex::account::probe(codex, path_var, &self.data_dir().join("codex-probe"), &[]).await,
                    _ => None,
                };
                let account = probed.as_ref().and_then(|probe| probe.account.clone()).unwrap_or_default();
                AgentInfo {
                    note: crate::codex::version_note(version.as_deref()),
                    cli: codex,
                    version,
                    adapter,
                    path_var: Some(path_var.to_string()),
                    plan: account.plan,
                    email: account.email,
                    method: account.method,
                    usage: probed.map(|probe| probe.usage.unwrap_or_default()),
                    ..AgentInfo::none(harness)
                }
            }
            Harness::Antigravity => antigravity_info(&self.data_dir(), path_var),
        }
    }
}

/// Antigravity's `agy` on this Mac: the debug builds' stand-in (`OTTERFLO_ANTIGRAVITY_ACP`), else
/// the person's own `agy` when they named one, else the copy Install put in the app's folder. It is
/// its own ACP agent, so it is both the CLI and the adapter.
pub fn antigravity_info(data_dir: &Path, path_var: &str) -> AgentInfo {
    let pin = crate::antigravity::install::Pin::app();
    let settings = crate::antigravity::Settings::load(data_dir);
    #[cfg(debug_assertions)]
    let stand_in = std::env::var(Harness::Antigravity.override_var()).ok().map(PathBuf::from).filter(|path| path.is_absolute() && path.is_file());
    #[cfg(not(debug_assertions))]
    let stand_in: Option<PathBuf> = None;
    let own = settings.own.as_deref().and_then(|path| crate::antigravity::own_agy(path).ok());
    let installed = crate::antigravity::install::installed(data_dir, &pin);
    let (agy, version) = match (stand_in, own, installed) {
        (Some(agy), _, _) => (Some(agy), Some(pin.version.clone())),
        (None, Some(agy), _) => {
            let said = settings.accounts.values().filter_map(|account| account.version.clone()).next();
            (Some(agy), said)
        }
        (None, None, Some(agy)) => (Some(agy), Some(pin.version.clone())),
        _ => (None, None),
    };
    AgentInfo {
        note: crate::antigravity::version_note(version.as_deref(), &pin.version),
        cli: agy.clone(),
        version,
        adapter: agy,
        path_var: Some(path_var.to_string()),
        ..AgentInfo::none(Harness::Antigravity)
    }
}

impl AppHost {
    fn home(&self) -> PathBuf {
        use tauri::Manager;
        self.0.state::<crate::state::AppState>().config.home.clone()
    }

    fn data_dir(&self) -> PathBuf {
        use tauri::Manager;
        self.0.state::<crate::state::AppState>().config.data_dir.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::accounts::keychain::MemoryStore;

    struct Fake {
        root: Option<PathBuf>,
        agents: Vec<AgentInfo>,
        session: Option<String>,
        /// What Codex's probe answers, when the app asks it: its windows, and its plan and email.
        probe: Mutex<Option<Usage>>,
        account: Mutex<Option<(String, String)>>,
        probes: Mutex<u32>,
        opened: Mutex<Vec<String>>,
    }

    fn fake(root: Option<PathBuf>, agents: Vec<AgentInfo>, session: Option<String>) -> Arc<Fake> {
        Arc::new(Fake { root, agents, session, probe: Mutex::new(None), account: Mutex::new(None), probes: Mutex::new(0), opened: Mutex::new(Vec::new()) })
    }

    #[async_trait]
    impl Host for Fake {
        fn owner(&self, _workspace_id: &str, user_id: Option<&str>) -> Option<String> {
            Some(user_id.unwrap_or("u1").to_string())
        }
        fn session(&self, _user_id: &str) -> Option<String> {
            self.session.clone()
        }
        async fn root(&self, _user_id: &str, _workspace_id: &str) -> Option<PathBuf> {
            self.root.clone()
        }
        fn edited(&self, _path: &Path, _session: Option<&str>, _agent: Harness) {}
        fn changed(&self) {}
        async fn shell_path(&self) -> String {
            "/usr/bin:/bin".into()
        }
        fn open_link(&self, url: &str) {
            self.opened.lock().unwrap().push(url.to_string());
        }
        async fn agent(&self, harness: Harness, _path_var: &str, probe: bool) -> AgentInfo {
            let mut found = self.agents.iter().find(|agent| agent.harness == harness).cloned().unwrap_or_else(|| AgentInfo::none(harness));
            if probe {
                *self.probes.lock().unwrap() += 1;
                found.usage = self.probe.lock().unwrap().clone();
                if let Some((plan, email)) = self.account.lock().unwrap().clone() {
                    (found.plan, found.email, found.method) = (Some(plan), Some(email), Some("chatgpt".into()));
                }
            }
            found
        }
    }

    fn manager(dir: &Path) -> Arc<MacRuns> {
        MacRuns::new(url::Url::parse("http://127.0.0.1:9").unwrap(), "test", "Alex’s Mac", dir, Arc::new(MemoryStore::default())).unwrap()
    }

    fn claude(cli: Option<&str>, adapter: Option<&str>) -> AgentInfo {
        AgentInfo { cli: cli.map(PathBuf::from), adapter: adapter.map(PathBuf::from), ..AgentInfo::none(Harness::ClaudeCode) }
    }

    fn codex(cli: Option<&str>, adapter: Option<&str>) -> AgentInfo {
        AgentInfo { cli: cli.map(PathBuf::from), adapter: adapter.map(PathBuf::from), ..AgentInfo::none(Harness::Codex) }
    }

    #[tokio::test]
    async fn refuses_to_turn_on_without_the_workspace_or_an_agent_with_its_adapter() {
        let dir = tempfile::tempdir().unwrap();
        let ready = claude(Some("/usr/local/bin/claude"), Some("/usr/local/bin/claude-agent-acp"));
        let cases: [(Option<PathBuf>, Vec<AgentInfo>, &str, &str); 5] = [
            (None, vec![ready.clone()], "not_a_drive", "Turn this workspace on as a drive or a folder on this computer first."),
            (Some(dir.path().to_path_buf()), vec![], "agent_not_found", "Neither Claude Code nor Codex is installed on this computer."),
            (
                Some(dir.path().to_path_buf()),
                vec![claude(Some("/usr/local/bin/claude"), None)],
                "adapter_not_found",
                "Claude Code's ACP adapter isn't installed. Install it, then turn this on.",
            ),
            (
                Some(dir.path().to_path_buf()),
                vec![codex(Some("/opt/homebrew/bin/codex"), None)],
                "adapter_not_found",
                "Codex's ACP adapter isn't installed. Install it, then turn this on.",
            ),
            // Ready, but nobody to tell the API with.
            (Some(dir.path().to_path_buf()), vec![codex(Some("/opt/homebrew/bin/codex"), Some("/opt/homebrew/bin/codex-acp"))], "signed_out", "This account is signed out. Sign in again."),
        ];
        for (root, agents, code, message) in cases {
            let macs = manager(dir.path());
            let session = (code != "signed_out").then(|| "ofd_x".to_string());
            macs.start(fake(root, agents, session)).await;
            let refused = macs.set("w1", true, None).await.unwrap_err();
            assert_eq!((refused.code, refused.message.as_str()), (code, message));
            assert_eq!(macs.view("w1", None).unwrap().state, "off");
        }
        // Turning off what is off is fine.
        let macs = manager(dir.path());
        macs.start(fake(None, vec![ready], None)).await;
        assert!(!macs.set("w1", false, None).await.unwrap().on);
    }

    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn lists_antigravity_only_for_an_account_that_turned_it_on_and_signed_in() {
        let dir = tempfile::tempdir().unwrap();
        let mut settings = crate::antigravity::Settings::default();
        settings.accounts.insert("u1".into(), crate::antigravity::Account { enabled: true, signed_in_at: Some("2026-11-28T15:00:00Z".into()), version: Some("1.5.14".into()) });
        settings.accounts.insert("u2".into(), crate::antigravity::Account { enabled: true, signed_in_at: None, version: None });
        settings.save(dir.path()).unwrap();
        let agy = AgentInfo { cli: Some("/data/antigravity/versions/1.5.14/agy".into()), adapter: Some("/data/antigravity/versions/1.5.14/agy".into()), version: Some("1.5.14".into()), ..AgentInfo::none(Harness::Antigravity) };
        let macs = manager(dir.path());
        macs.start(fake(Some(dir.path().to_path_buf()), vec![agy], Some("ofd_x".into()))).await;
        let alex = macs.heartbeat_body("u1.w1");
        assert_eq!(alex.agents, vec!["antigravity".to_string()]);
        assert_eq!(alex.accounts["antigravity"], AccountReport { version: Some("1.5.14".into()), plan: None, email: None, method: Some("oauth-personal".into()) });
        // Another account on this Mac hasn't signed in: its Mac lists nothing.
        assert!(macs.heartbeat_body("u2.w1").agents.is_empty());
        let view = macs.view("w1", Some("u1")).unwrap();
        let entry = &view.agents[2];
        assert_eq!((entry.id, entry.ready, entry.method.as_deref()), ("antigravity", true, Some("oauth-personal")));
        let state = entry.antigravity.as_ref().unwrap();
        assert!(state.enabled);
        assert_eq!((state.sign_in.state, state.sign_in.at.as_deref()), ("signedIn", Some("2026-11-28T15:00:00Z")));
        assert_eq!(entry.install.version, crate::antigravity::install::Pin::app().version);
        assert!(view.agents[0].antigravity.is_none());
        let sam = macs.view("w1", Some("u2")).unwrap();
        assert_eq!((sam.agents[2].ready, sam.agents[2].antigravity.as_ref().unwrap().sign_in.state), (false, "signedOut"));
        // Turning it off (the switch) stops listing it, and keeps the sign-in.
        macs.set_antigravity("w1", false, Some("u1")).await.unwrap();
        assert!(macs.heartbeat_body("u1.w1").agents.is_empty());
        assert!(crate::antigravity::Settings::load(dir.path()).account("u1").signed_in_at.is_some());
        // Turning on Run my tasks on this Mac with only an Antigravity that isn't signed in says so.
        let refused = macs.set("w1", true, Some("u2")).await.unwrap_err();
        assert_eq!((refused.code, refused.message.as_str()), ("adapter_not_found", "Antigravity isn't signed in yet. Sign in, then turn this on."));
    }

    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn reports_each_agent_in_the_heartbeat_only_with_its_adapter() {
        let dir = tempfile::tempdir().unwrap();
        let macs = manager(dir.path());
        let claude = AgentInfo {
            version: Some("2.1.323".into()),
            path_var: Some("/c:/usr/bin".into()),
            plan: Some("Max".into()),
            email: Some("alex@acme.example".into()),
            method: Some("claude.ai".into()),
            ..claude(Some("/c/claude"), Some("/c/claude-agent-acp"))
        };
        let codex = AgentInfo {
            version: Some("0.171.0".into()),
            plan: Some("Plus".into()),
            email: Some("alex@acme.example".into()),
            method: Some("chatgpt".into()),
            ..codex(Some("/opt/homebrew/bin/codex"), Some("/opt/homebrew/bin/codex-acp"))
        };
        macs.start(fake(None, vec![claude.clone(), codex.clone()], None)).await;
        let body = macs.heartbeat_body("u1.w1");
        assert_eq!((body.agents.clone(), body.models.len(), body.sandbox, body.sources.len()), (vec!["claude-code".to_string(), "codex".to_string()], 0, false, 0));
        assert_eq!(body.claude_code.plan.as_deref(), Some("Max"));
        assert_eq!(body.accounts["codex"], AccountReport { version: Some("0.171.0".into()), plan: Some("Plus".into()), email: Some("alex@acme.example".into()), method: Some("chatgpt".into()) });
        assert_eq!(body.accounts["claude-code"].method.as_deref(), Some("claude.ai"));
        let view = macs.view("w1", None).unwrap();
        assert_eq!(
            view.claude_code,
            ClaudeView {
                installed: true,
                version: Some("2.1.323".into()),
                adapter: true,
                plan: Some("Max".into()),
                email: Some("alex@acme.example".into()),
                limits: Vec::new(),
                install: InstallView { state: "idle", message: None, version: Pinned::app().version, update: false, progress: None },
            }
        );
        assert_eq!(view.agents.iter().map(|agent| (agent.id, agent.ready, agent.plan.as_deref())).collect::<Vec<_>>(), [
            ("claude-code", true, Some("Max")),
            ("codex", true, Some("Plus")),
            ("antigravity", false, None)
        ]);
        assert_eq!(view.agents[1].install, InstallView { state: "idle", message: None, version: "2.9.0".into(), update: false, progress: None });
        let command = claude.command().unwrap();
        assert_eq!(command.program, PathBuf::from("/c/claude-agent-acp"));
        // Only the person's own claude, the app as the entrypoint, its to-do tools for the run's
        // plan, and their PATH: no key, base URL or model.
        assert_eq!(
            command.env,
            vec![
                ("CLAUDE_CODE_EXECUTABLE".to_string(), "/c/claude".to_string()),
                ("CLAUDE_CODE_ENTRYPOINT".to_string(), "otterflo".to_string()),
                ("CLAUDE_CODE_ENABLE_TODO_TOOLS".to_string(), "1".to_string()),
                ("PATH".to_string(), "/c:/usr/bin".to_string())
            ]
        );
        assert!(AgentInfo { adapter: None, ..claude }.command().is_none());

        // Codex without its adapter: not in the heartbeat, its account not sent.
        let macs = manager(dir.path());
        macs.start(fake(None, vec![AgentInfo { adapter: None, ..codex }], None)).await;
        let body = macs.heartbeat_body("u1.w1");
        assert!(body.agents.is_empty() && body.accounts.is_empty());
    }

    #[test]
    fn starts_the_adapter_without_a_parent_sessions_variables() {
        for (agent, set_count) in [(claude(Some("/c/claude"), Some("/c/claude-agent-acp")), 3), (codex(Some("/c/codex"), Some("/c/codex-acp")), 1)] {
            let command = agent.command().unwrap();
            let process = run::adapter_command(&command, Path::new("/tmp"));
            let set: HashMap<String, Option<String>> = process
                .as_std()
                .get_envs()
                .map(|(name, value)| (name.to_string_lossy().into_owned(), value.map(|v| v.to_string_lossy().into_owned())))
                .collect();
            for name in agent.harness.taken_out() {
                assert_eq!(set.get(*name), Some(&None), "{name} is taken out");
            }
            // Nothing else is set: no key, base URL, model, settings or override.
            assert_eq!(set.values().filter(|value| value.is_some()).count(), set_count, "{set:?}");
            match agent.harness {
                Harness::ClaudeCode => {
                    assert_eq!(command.remove.len(), 19);
                    assert_eq!(set.get("CLAUDE_CODE_ENTRYPOINT"), Some(&Some("otterflo".to_string())));
                    assert_eq!(set.get("CLAUDE_CODE_EXECUTABLE"), Some(&Some("/c/claude".to_string())));
                    assert_eq!(set.get("CLAUDE_CODE_ENABLE_TODO_TOOLS"), Some(&Some("1".to_string())));
                }
                Harness::Codex => {
                    assert_eq!(set.get("CODEX_PATH"), Some(&Some("/c/codex".to_string())));
                    for name in ["OPENAI_API_KEY", "CODEX_API_KEY", "CODEX_ACCESS_TOKEN", "CODEX_INTERNAL_ORIGINATOR_OVERRIDE"] {
                        assert_eq!(set.get(name), Some(&None), "{name}");
                    }
                    assert!(!set.contains_key("CODEX_CONFIG") && !set.contains_key("INITIAL_AGENT_MODE") && !set.contains_key("MODEL_PROVIDER"));
                }
                // Its command is `antigravity::run_command`, tested there.
                Harness::Antigravity => unreachable!(),
            }
        }
    }

    #[tokio::test]
    async fn shows_the_plans_windows_the_adapter_reported_for_this_claude_code_account() {
        let dir = tempfile::tempdir().unwrap();
        let macs = manager(dir.path());
        let claude = AgentInfo { email: Some("alex@acme.example".into()), ..AgentInfo::none(Harness::ClaudeCode) };
        let host = fake(None, vec![claude], None);
        macs.start(host.clone()).await;
        assert!(macs.view("w1", None).unwrap().claude_code.limits.is_empty());
        let soon = unix_now() + 3600;
        let five = PlanLimit { window: Some("five_hour".into()), status: Some("allowed_warning".into()), resets_at: Some(soon), percent: Some(62) };
        macs.note_limit(Harness::ClaudeCode, &five);
        let limits = macs.view("w1", None).unwrap().claude_code.limits;
        assert_eq!(
            limits,
            vec![WindowView {
                window: "five_hour".into(),
                percent: Some(62),
                status: Some("allowed_warning".into()),
                resets_at: crate::claude_code::rfc3339(soon as u64)
            }]
        );
        // Every workspace's card: it is this Mac's Claude Code, whatever the workspace.
        assert_eq!(macs.view("w2", None).unwrap().claude_code.limits.len(), 1);
        // Codex's windows are its own.
        assert!(macs.view("w1", None).unwrap().agents[1].limits.is_empty());
        // Claude Code signed in as someone else: their windows aren't known.
        assert!(macs.found(AgentInfo { email: Some("sam@acme.example".into()), ..AgentInfo::none(Harness::ClaudeCode) }));
        assert!(macs.view("w1", None).unwrap().claude_code.limits.is_empty());
    }

    #[tokio::test]
    async fn asks_codex_about_its_account_and_keeps_it_between_looks() {
        let dir = tempfile::tempdir().unwrap();
        let macs = manager(dir.path());
        let soon = unix_now() + 3600;
        let found = codex(Some("/opt/homebrew/bin/codex"), Some("/opt/homebrew/bin/codex-acp"));
        let host = fake(None, vec![found], None);
        *host.account.lock().unwrap() = Some(("Plus".into(), "alex@acme.example".into()));
        *host.probe.lock().unwrap() = Some(Usage {
            windows: vec![
                PlanLimit { window: Some("five_hour".into()), status: Some("allowed".into()), resets_at: Some(soon), percent: Some(62) },
                PlanLimit { window: Some("seven_day".into()), status: Some("allowed".into()), resets_at: Some(soon + 86_400), percent: Some(31) },
            ],
            reached: None,
        });
        // No Mac on: the app doesn't ask Codex at start.
        macs.start(host.clone()).await;
        assert_eq!(*host.probes.lock().unwrap(), 0);
        // The card opening asks it, once a minute at most.
        let _ = macs.view("w1", None).unwrap();
        for _ in 0..50 {
            if *host.probes.lock().unwrap() == 1 && !macs.view_of("u1.w1").agents[1].limits.is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        let view = macs.view("w1", None).unwrap();
        assert_eq!(*host.probes.lock().unwrap(), 1);
        let windows: Vec<(&str, Option<u8>)> = view.agents[1].limits.iter().map(|w| (w.window.as_str(), w.percent)).collect();
        assert_eq!(windows, [("five_hour", Some(62)), ("seven_day", Some(31))]);
        assert_eq!(view.agents[1].plan.as_deref(), Some("Plus"));
        // A look without asking keeps what Codex said last.
        macs.refresh_agents(false).await;
        assert_eq!(macs.view_of("u1.w1").agents[1].email.as_deref(), Some("alex@acme.example"));
        // A run that hit a limit asks again, whatever the time.
        assert!(macs.probe_codex().await.is_some());
        assert_eq!(*host.probes.lock().unwrap(), 2);
    }

    #[tokio::test]
    async fn install_says_what_it_installs_and_why_it_couldnt() {
        let dir = tempfile::tempdir().unwrap();
        let macs = manager(dir.path());
        let claude = AgentInfo { path_var: Some("/nonexistent".into()), ..claude(Some("/c/claude"), None) };
        let codex = AgentInfo { path_var: Some("/nonexistent".into()), ..codex(Some("/c/codex"), None) };
        macs.start(fake(None, vec![claude, codex], None)).await;
        let install = macs.view("w1", None).unwrap().claude_code.install;
        assert_eq!((install.state, install.message.as_deref(), install.update), ("idle", None, false));
        assert_eq!(install.version, Pinned::app().version);
        // No Node.js on the login shell's PATH: it says so, and the card keeps saying it.
        let refused = macs.install_adapter("w1", None).await.unwrap_err();
        assert_eq!(refused.code, "node_not_found");
        let install = macs.view("w1", None).unwrap().claude_code.install;
        assert_eq!((install.state, install.message), ("failed", Some(refused.message)));
        // Codex's adapter has its own state and words.
        assert_eq!(macs.view("w1", None).unwrap().agents[1].install.state, "idle");
        let refused = macs.install_agent_adapter("w1", "codex", None).await.unwrap_err();
        assert_eq!(refused.message, "Installing Codex's ACP adapter needs Node.js 22 or later, with npm. Install Node.js, then try again.");
        assert_eq!(macs.view("w1", None).unwrap().agents[1].install.state, "failed");
        assert_eq!(macs.install_agent_adapter("w1", "opencode", None).await.unwrap_err().code, "invalid");
        // An older copy of the app's own (another pin) isn't used, and Install offers to update it.
        std::fs::create_dir_all(dir.path().join("claude-agent-acp")).unwrap();
        std::fs::write(dir.path().join("claude-agent-acp/.otterflo-installed"), "0.0.1 abc\n").unwrap();
        assert!(macs.view("w1", None).unwrap().claude_code.install.update);
        assert!(!macs.view("w1", None).unwrap().agents[1].install.update);
    }

    #[tokio::test]
    async fn forgets_a_mac_whose_token_is_gone_from_the_keychain() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::default();
        store.put(MacRecord {
            user_id: "u1".into(),
            workspace_id: "w1".into(),
            runner_id: "r1".into(),
            name: "Mac".into(),
            when_away: WhenAway::Wait,
            keep_awake: KeepAwake::Never,
            turned_on_at: String::new(),
        });
        store.save(&dir.path().join("mac-runs.json")).unwrap();
        let macs = manager(dir.path());
        assert!(macs.view_of("u1.w1").on);
        macs.start(fake(None, vec![], None)).await;
        assert!(!macs.view_of("u1.w1").on);
        assert!(Store::load(&dir.path().join("mac-runs.json")).macs.is_empty());
    }

    /// A stand-in for the API's `PATCH /v1/runners/:id`, answering `status`; anything else gets
    /// `503`. It keeps each PATCH's body.
    async fn runners_api(status: u16) -> (url::Url, Arc<Mutex<Vec<Value>>>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = url::Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
        let patches = Arc::new(Mutex::new(Vec::new()));
        let seen = patches.clone();
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let seen = seen.clone();
                tokio::spawn(async move {
                    let mut request = Vec::new();
                    let mut buf = [0u8; 4096];
                    let (head, body) = loop {
                        let Ok(n) = socket.read(&mut buf).await else { return };
                        if n == 0 {
                            return;
                        }
                        request.extend_from_slice(&buf[..n]);
                        let text = String::from_utf8_lossy(&request).to_string();
                        if let Some((head, body)) = text.split_once("\r\n\r\n") {
                            let length = head
                                .lines()
                                .find_map(|line| line.to_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                                .unwrap_or(0);
                            if body.len() >= length {
                                break (head.to_string(), body.to_string());
                            }
                        }
                    };
                    let patch = head.starts_with("PATCH /v1/runners/r1 ");
                    if patch {
                        seen.lock().unwrap().push(serde_json::from_str(&body).unwrap_or(Value::Null));
                    }
                    let (code, answer) = match (patch, status) {
                        (true, 200) => (200, json!({ "id": "r1", "name": "Alex’s Mac" })),
                        (true, code) => (code, json!({ "error": { "code": "invalid", "message": "property keepAwake should not exist" } })),
                        (false, _) => (503, json!({ "error": { "code": "unavailable", "message": "down" } })),
                    };
                    let answer = answer.to_string();
                    let _ = socket
                        .write_all(format!("HTTP/1.1 {code} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{answer}", answer.len()).as_bytes())
                        .await;
                });
            }
        });
        (url, patches)
    }

    #[tokio::test]
    async fn keeps_each_macs_keep_awake_and_reports_power_in_its_heartbeat() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::default();
        store.put(MacRecord {
            user_id: "u1".into(),
            workspace_id: "w1".into(),
            runner_id: "r1".into(),
            name: "Mac".into(),
            when_away: WhenAway::Ask,
            keep_awake: KeepAwake::Running,
            turned_on_at: String::new(),
        });
        store.save(&dir.path().join("mac-runs.json")).unwrap();
        let (api, patches) = runners_api(200).await;
        let tokens = Arc::new(MemoryStore::default());
        tokens.set("u1.w1", "test", "ofrn_test").unwrap();
        let macs = MacRuns::new(api, "test", "Alex’s Mac", dir.path(), tokens).unwrap();
        macs.start(fake(None, vec![], Some("session".into()))).await;
        // The Mac that was on comes back with its setting; no run goes, so nothing is held.
        assert_eq!(macs.power.setting("u1.w1"), KeepAwake::Running);
        let view = macs.view_of("u1.w1");
        assert_eq!((view.keep_awake, view.keeping_awake), (KeepAwake::Running, false));
        let power = macs.heartbeat_body("u1.w1").power.expect("the heartbeat's power");
        assert!(!power.keeping_awake);
        let wire = serde_json::to_value(macs.heartbeat_body("u1.w1")).unwrap();
        assert!(wire["power"].get("keepingAwake").is_some() && wire["power"].get("batteryPercent").is_some(), "{wire}");

        // Changed on D19's card: on the row and here.
        let error = macs.set_keep_awake("w1", "always", None).await.unwrap_err();
        assert_eq!(error.code, "invalid");
        let view = macs.set_keep_awake("w1", "never", None).await.unwrap();
        assert_eq!(view.keep_awake, KeepAwake::Never);
        assert_eq!(*patches.lock().unwrap(), vec![json!({ "keepAwake": "never" })]);
        assert_eq!(macs.power.setting("u1.w1"), KeepAwake::Never);
        assert_eq!(Store::load(&dir.path().join("mac-runs.json")).get("u1.w1").unwrap().keep_awake, KeepAwake::Never);

        // Turned off: its setting no longer counts.
        macs.forget("u1.w1");
        assert_eq!(macs.power.setting("u1.w1"), KeepAwake::default());
    }

    #[tokio::test]
    async fn an_api_without_keep_awake_on_the_row_leaves_it_set_on_this_mac() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::default();
        store.put(MacRecord {
            user_id: "u1".into(),
            workspace_id: "w1".into(),
            runner_id: "r1".into(),
            name: "Mac".into(),
            when_away: WhenAway::Ask,
            keep_awake: KeepAwake::default(),
            turned_on_at: String::new(),
        });
        store.save(&dir.path().join("mac-runs.json")).unwrap();
        let (api, patches) = runners_api(400).await;
        let tokens = Arc::new(MemoryStore::default());
        tokens.set("u1.w1", "test", "ofrn_test").unwrap();
        let macs = MacRuns::new(api, "test", "Alex’s Mac", dir.path(), tokens).unwrap();
        macs.start(fake(None, vec![], Some("session".into()))).await;
        let view = macs.set_keep_awake("w1", "never", None).await.unwrap();
        assert_eq!(view.keep_awake, KeepAwake::Never);
        assert_eq!(patches.lock().unwrap().len(), 1);
        assert_eq!(macs.power.setting("u1.w1"), KeepAwake::Never);
    }

    #[test]
    fn knows_a_uuid() {
        assert!(is_uuid("11111111-1111-4111-8111-111111111111"));
        assert!(!is_uuid("11111111-1111-4111-8111-11111111111"));
        assert!(!is_uuid("../etc/passwd/xxxxxxxxxxxxxxxxxxxxxxxxx"));
    }

    /// A stand-in for the API's task and chat branch reads: a task's answer, a chat route that
    /// isn't there (`404`). It counts the requests and keeps their first lines and bearer tokens.
    async fn branches_api() -> (url::Url, Arc<Mutex<Vec<String>>>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = url::Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let kept = seen.clone();
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let kept = kept.clone();
                tokio::spawn(async move {
                    let mut request = Vec::new();
                    let mut buf = [0u8; 4096];
                    while !String::from_utf8_lossy(&request).contains("\r\n\r\n") {
                        let Ok(n) = socket.read(&mut buf).await else { return };
                        if n == 0 {
                            return;
                        }
                        request.extend_from_slice(&buf[..n]);
                    }
                    let text = String::from_utf8_lossy(&request).to_string();
                    let first = text.lines().next().unwrap_or_default().to_string();
                    let bearer = text.lines().find_map(|line| line.to_lowercase().starts_with("authorization:").then(|| line[14..].trim().to_string())).unwrap_or_default();
                    kept.lock().unwrap().push(format!("{first} {bearer}"));
                    let (code, body) = if first.starts_with("GET /v1/tasks/t1/pull-requests?workspaceId=w1 ") {
                        (200, json!([
                            { "mountId": "m1", "branch": "otterflo/DEV-12-fix", "pullRequest": { "number": 14, "state": "merged" } },
                            { "mountId": "m2", "branch": "otterflo/DEV-12-fix", "pullRequest": null },
                        ]))
                    } else {
                        (404, json!({ "error": { "code": "not_found", "message": "Not found." } }))
                    };
                    let body = body.to_string();
                    let _ = socket
                        .write_all(format!("HTTP/1.1 {code} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len()).as_bytes())
                        .await;
                });
            }
        });
        (url, seen)
    }

    #[tokio::test]
    async fn asks_the_api_once_per_conversation_about_its_pull_requests() {
        use repos::{PullRequest, PullRequests, WorktreeRecord};
        let (url, seen) = branches_api().await;
        let client = Client::new(url, "test").unwrap();
        let host: Arc<dyn Host> = fake(None, Vec::new(), Some("session-token".into()));
        let pulls = ApiPullRequests { client: &client, host: &host, answers: tokio::sync::Mutex::new(HashMap::new()) };
        let record = |mount: &str, task: Option<&str>, chat: Option<&str>| WorktreeRecord {
            path: "/w".into(),
            clone: "/c".into(),
            root: "/".into(),
            place_id: "u1.w1".into(),
            mount_id: mount.into(),
            repo: "acme/app".into(),
            branch: "otterflo/DEV-12-fix".into(),
            base_branch: "main".into(),
            conversation: "task-DEV-12".into(),
            last_run_at: 0,
            pushed: true,
            changed: false,
            task_id: task.map(str::to_string),
            chat_id: chat.map(str::to_string),
            detached: false,
        };
        assert_eq!(pulls.state(&record("m1", Some("t1"), None)).await, Some(PullRequest::Merged));
        assert_eq!(pulls.state(&record("m2", Some("t1"), None)).await, Some(PullRequest::None));
        assert_eq!(pulls.state(&record("m3", Some("t1"), None)).await, None, "not in the answer: git's guess");
        // A server without the chats' route: git's guess.
        assert_eq!(pulls.state(&record("m1", None, Some("c1"))).await, None);
        assert_eq!(pulls.state(&record("m1", None, None)).await, None);
        let seen = seen.lock().unwrap().clone();
        assert_eq!(seen, ["GET /v1/tasks/t1/pull-requests?workspaceId=w1 HTTP/1.1 Bearer session-token", "GET /v1/chats/c1/branches HTTP/1.1 Bearer session-token"]);
    }
}
