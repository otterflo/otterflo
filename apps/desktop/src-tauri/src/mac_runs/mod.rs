//! "Run my tasks on this Mac" (contracts/desktop.md; the API side is contracts/remote-runners.md,
//! "A person's Mac"): tasks and chats a person starts themselves, and sends to this Mac, run here
//! with their own signed-in Claude Code, in the workspace's folder or drive.
//!
//! The rule above everything else: only runs the person starts themselves come here. The API
//! sends this Mac's token nothing else, and the app takes only what its token is sent. Otterflo
//! never touches the person's Claude login: the app starts their own `claude` through its ACP
//! adapter, and Claude Code calls Anthropic itself.
//!
//! The app makes the runner's calls itself rather than embedding `otterflo-runner remote`: a run
//! here has no sandbox, model proxy, budget, save-back or data source, which is most of what the
//! runner's remote mode is, and that mode needs Docker. What is left is a handful of HTTPS calls
//! and an ACP client.
//!
//! - [`MacRuns`]: the switch per account and workspace (D19), each Mac's channel (heartbeats and
//!   the work poll) and its runs, at most [`MAX_RUNS`] at once.
//! - [`run`]: one run, from its context to its last event.

pub mod acp;
pub mod client;
pub mod events;
pub mod rules;
pub mod run;
pub mod signal;
pub mod store;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use async_trait::async_trait;
use serde::Serialize;
use serde_json::{Value, json};

use self::client::{ClaudeCodeReport, Client, ClientError, Heartbeat};
use self::events::{LeasePoster, Outbox};
use self::run::{AgentCommand, RunHandle, RunIo, RunSpec, StopReason};
use self::signal::Signal;
use self::store::{MacRecord, Store, WhenAway};
use crate::accounts::keychain::SecretStore;
use crate::state::{BridgeError, BridgeResult};

/// Runs at once on this Mac, all its tokens together.
pub const MAX_RUNS: usize = 2;
const HEARTBEAT: Duration = Duration::from_secs(15);
/// How long a work poll waits for work.
const WORK_WAIT: u64 = 25;
const MAX_BACKOFF: Duration = Duration::from_secs(30);
/// How often the app looks for Claude Code, its adapter and its sign-in again.
const CLAUDE_EVERY: Duration = Duration::from_secs(5 * 60);
/// How often the app checks each Mac's account and workspace are still here.
const RECONCILE_EVERY: Duration = Duration::from_secs(60);
/// How long a quitting app waits for its runs to end.
const QUIT_WAIT: Duration = Duration::from_secs(5);

/// What the app says when the API refuses a Mac's token.
pub const REFUSED_MESSAGE: &str =
    "Otterflo turned down this Mac's token: it was turned off somewhere else, or you left the workspace. Turn it on again to use it.";

/// What the app found of the person's Claude Code.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ClaudeInfo {
    /// Their `claude`.
    pub claude: Option<PathBuf>,
    pub version: Option<String>,
    /// `claude-agent-acp`.
    pub adapter: Option<PathBuf>,
    /// The login shell's `PATH`.
    pub path_var: Option<String>,
    pub plan: Option<String>,
    pub email: Option<String>,
}

impl ClaudeInfo {
    /// Claude Code and its adapter are both here: this Mac can run Claude Code's runs.
    pub fn ready(&self) -> bool {
        self.claude.is_some() && self.adapter.is_some()
    }

    /// How a run starts the adapter: the login shell's `PATH`, and the person's own `claude`.
    pub fn command(&self) -> Option<AgentCommand> {
        let (claude, adapter) = (self.claude.as_ref()?, self.adapter.as_ref()?);
        let mut env = vec![("CLAUDE_CODE_EXECUTABLE".to_string(), claude.display().to_string())];
        if let Some(path) = &self.path_var {
            env.push(("PATH".to_string(), path.clone()));
        }
        Some(AgentCommand { program: adapter.clone(), env })
    }
}

/// What the manager needs from the rest of the app (AppState, or a test's stand-in).
#[async_trait]
pub trait Host: Send + Sync {
    /// The signed-in account with this workspace: the one named, else the active one first.
    fn owner(&self, workspace_id: &str, user_id: Option<&str>) -> Option<String>;
    /// An account's desktop session token.
    fn session(&self, user_id: &str) -> Option<String>;
    /// The workspace on this Mac: its workspace folder, or its drive's folder.
    async fn root(&self, user_id: &str, workspace_id: &str) -> Option<PathBuf>;
    /// Claude Code changed a file: record it as the hook does.
    fn edited(&self, path: &Path, session: Option<&str>);
    /// D19's card changed (`mac-runs`).
    fn changed(&self);
    /// Claude Code, its adapter and its sign-in, looked for again.
    async fn claude(&self) -> ClaudeInfo;
}

// Views -------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeView {
    pub installed: bool,
    pub version: Option<String>,
    pub adapter: bool,
    pub plan: Option<String>,
    pub email: Option<String>,
}

/// D19's card (`macRuns`).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MacRunsView {
    pub on: bool,
    pub runner_id: Option<String>,
    pub name: Option<String>,
    pub when_away: WhenAway,
    /// `off`, `connecting`, `online`, `offline` or `error`.
    pub state: &'static str,
    pub message: Option<String>,
    pub claude_code: ClaudeView,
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
    /// Stops that came for runs still starting.
    stops: Mutex<HashSet<String>>,
    claude: Mutex<ClaudeInfo>,
    /// Why a Mac turned off by itself (its token refused), by key, for D19.
    messages: Mutex<HashMap<String, String>>,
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
            stops: Mutex::new(HashSet::new()),
            claude: Mutex::new(ClaudeInfo::default()),
            messages: Mutex::new(HashMap::new()),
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
        self.refresh_claude().await;
        let records = self.store.lock().unwrap().macs.clone();
        for record in records {
            match self.tokens.get(&record.key()) {
                Ok(Some(token)) => self.open(&record.key(), token),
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
                tokio::time::sleep(CLAUDE_EVERY).await;
                me.refresh_claude().await;
            }
        });
        let me = self.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(RECONCILE_EVERY).await;
                me.reconcile().await;
            }
        });
    }

    async fn refresh_claude(&self) -> ClaudeInfo {
        let Some(host) = self.host() else { return ClaudeInfo::default() };
        let found = host.claude().await;
        let changed = {
            let mut claude = self.claude.lock().unwrap();
            let changed = *claude != found;
            *claude = found.clone();
            changed
        };
        if changed {
            self.changed();
        }
        found
    }

    fn claude_now(&self) -> ClaudeInfo {
        self.claude.lock().unwrap().clone()
    }

    // The bridge ----------------------------------------------------------------------------------

    fn key_for(&self, workspace_id: &str, user_id: Option<&str>) -> BridgeResult<(String, String)> {
        let owner = self
            .host()
            .and_then(|host| host.owner(workspace_id, user_id))
            .ok_or_else(|| BridgeError::new("not_found", "No signed-in account has that workspace."))?;
        Ok((store::key(&owner, workspace_id), owner))
    }

    /// D19's card for one account's workspace.
    pub fn view(&self, workspace_id: &str, user_id: Option<&str>) -> BridgeResult<MacRunsView> {
        let (key, _) = self.key_for(workspace_id, user_id)?;
        Ok(self.view_of(&key))
    }

    fn view_of(&self, key: &str) -> MacRunsView {
        let record = self.store.lock().unwrap().get(key).cloned();
        let claude = self.claude_now();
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
        MacRunsView {
            on: record.is_some(),
            runner_id: record.as_ref().map(|r| r.runner_id.clone()),
            name: record.as_ref().map(|r| r.name.clone()),
            when_away: record.as_ref().map(|r| r.when_away).unwrap_or_default(),
            state,
            message,
            claude_code: ClaudeView {
                installed: claude.claude.is_some(),
                version: claude.version.clone(),
                adapter: claude.adapter.is_some(),
                plan: claude.plan.clone(),
                email: claude.email.clone(),
            },
            runs,
        }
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
            return Err(BridgeError::new("not_a_drive", "Turn this workspace on as a drive or a folder on this Mac first."));
        }
        let claude = self.refresh_claude().await;
        if claude.claude.is_none() {
            return Err(BridgeError::new("claude_not_found", "Claude Code isn't installed on this Mac."));
        }
        if claude.adapter.is_none() {
            return Err(BridgeError::new(
                "adapter_not_found",
                "Claude Code's ACP adapter isn't installed. Install it with npm install -g @agentclientprotocol/claude-agent-acp.",
            ));
        }
        let session = host.session(owner).ok_or_else(|| BridgeError::new("signed_out", "This account is signed out. Sign in again."))?;
        let created = self.client.create_mac(&session, workspace_id, &self.device).await.map_err(bridge_error)?;
        self.tokens.set(key, "Otterflo: Run my tasks on this Mac", &created.token)?;
        let record = MacRecord {
            user_id: owner.to_string(),
            workspace_id: workspace_id.to_string(),
            runner_id: created.runner.id.clone(),
            name: created.runner.name.clone(),
            when_away: created.runner.when_away.as_deref().and_then(WhenAway::parse).unwrap_or_default(),
            turned_on_at: crate::claude_code::now_rfc3339(),
        };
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
                    tracing::warn!("Otterflo didn't hear this Mac was turned off: {}", error.message);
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
        let when_away = WhenAway::parse(when_away).ok_or_else(|| BridgeError::new("invalid", "If this Mac sleeps is ask or wait."))?;
        let (key, owner) = self.key_for(workspace_id, user_id)?;
        let record =
            self.store.lock().unwrap().get(&key).cloned().ok_or_else(|| BridgeError::new("invalid", "Turn on Run my tasks on this Mac first."))?;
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

    fn active(&self) -> usize {
        self.runs.lock().unwrap().len() + self.starting.lock().unwrap().len()
    }

    /// The runs this Mac holds now, for its heartbeat.
    fn runs_of(&self, key: &str) -> Vec<String> {
        let mut runs: Vec<String> = self.runs.lock().unwrap().values().filter(|run| run.key == key).map(|run| run.run_id.clone()).collect();
        runs.extend(self.starting.lock().unwrap().iter().filter(|(_, of)| of.as_str() == key).map(|(id, _)| id.clone()));
        runs.sort();
        runs
    }

    pub fn heartbeat_body(&self, key: &str) -> Heartbeat {
        let claude = self.claude_now();
        Heartbeat {
            version: env!("CARGO_PKG_VERSION").to_string(),
            agents: if claude.ready() { vec!["claude-code".into()] } else { Vec::new() },
            runs: self.runs_of(key),
            claude_code: ClaudeCodeReport { version: claude.version, plan: claude.plan, email: claude.email },
            ..Heartbeat::default()
        }
    }

    async fn heartbeats(self: Arc<Self>, channel: Arc<Channel>) {
        loop {
            if channel.stop.is_set() {
                return;
            }
            let body = self.heartbeat_body(&channel.key);
            match self.client.heartbeat(&channel.token, &body).await {
                Ok(_) => self.set_link(&channel, Link::Online),
                Err(error) if error.status == 401 => return self.refused(&channel.key),
                Err(error) if error.transient() => self.set_link(&channel, Link::Offline),
                Err(error) => tracing::warn!("This Mac's heartbeat was refused: {}", error.message),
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
            let room = self.active() < MAX_RUNS;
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
                    tracing::debug!("This Mac's work poll failed ({}); trying again in {} s", error.message, backoff.as_secs());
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
                    if runs.contains_key(&run_id) || starting.contains_key(&run_id) || runs.len() + starting.len() >= MAX_RUNS {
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
                        self.stops.lock().unwrap().insert(run_id.to_string());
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
        let handle = RunHandle::new(&run_id, &channel.key);
        self.runs.lock().unwrap().insert(run_id.clone(), handle.clone());
        if self.stops.lock().unwrap().contains(&run_id) {
            handle.end(StopReason::Stop);
        }
        done(&self);
        self.changed();
        self.run(channel, handle, lease, outbox).await;
        self.runs.lock().unwrap().remove(&run_id);
        self.changed();
    }

    async fn run(&self, channel: Arc<Channel>, handle: Arc<RunHandle>, lease: String, outbox: Arc<Outbox>) {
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
        let claude = self.claude_now();
        let io: Arc<dyn RunIo> = Arc::new(LeaseIo { client: self.client.clone(), lease, run_id, host });
        run::execute(spec, root, claude.command(), outbox, handle, io).await;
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

/// A run's calls with its lease, and its edits through the app.
struct LeaseIo {
    client: Client,
    lease: String,
    run_id: String,
    host: Arc<dyn Host>,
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
        self.host.edited(path, session);
    }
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

/// The app itself: its accounts, places, Claude Code and edit labels (src/state.rs).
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

    fn edited(&self, path: &Path, session: Option<&str>) {
        use tauri::Manager;
        self.0.state::<crate::state::AppState>().record_edit(crate::hook_protocol::Edit {
            path: path.display().to_string(),
            tool: "Edit".into(),
            session: session.map(str::to_string),
        });
    }

    fn changed(&self) {
        use tauri::Manager;
        self.0.state::<crate::state::AppState>().notify(crate::state::Change::MacRuns);
    }

    async fn claude(&self) -> ClaudeInfo {
        use crate::claude_code::{account, detect};
        let path_var = detect::shell_path_or_default().await;
        let installed = detect::detect(&self.home()).await;
        let claude = installed.path.filter(|_| installed.installed).map(PathBuf::from);
        let adapter = account::find_adapter(Some(&path_var), claude.as_deref());
        let auth = match &claude {
            Some(claude) => account::auth_status(claude, &path_var).await,
            None => None,
        };
        ClaudeInfo {
            claude,
            version: installed.version,
            adapter,
            path_var: Some(path_var),
            plan: auth.as_ref().and_then(|auth| auth.plan.clone()),
            email: auth.and_then(|auth| auth.email),
        }
    }
}

impl AppHost {
    fn home(&self) -> PathBuf {
        use tauri::Manager;
        self.0.state::<crate::state::AppState>().config.home.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::accounts::keychain::MemoryStore;

    struct Fake {
        root: Option<PathBuf>,
        claude: ClaudeInfo,
        session: Option<String>,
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
        fn edited(&self, _path: &Path, _session: Option<&str>) {}
        fn changed(&self) {}
        async fn claude(&self) -> ClaudeInfo {
            self.claude.clone()
        }
    }

    fn manager(dir: &Path) -> Arc<MacRuns> {
        MacRuns::new(url::Url::parse("http://127.0.0.1:9").unwrap(), "test", "Alex’s Mac", dir, Arc::new(MemoryStore::default())).unwrap()
    }

    #[tokio::test]
    async fn refuses_to_turn_on_without_the_workspace_claude_code_or_its_adapter() {
        let dir = tempfile::tempdir().unwrap();
        let claude = ClaudeInfo {
            claude: Some("/usr/local/bin/claude".into()),
            adapter: Some("/usr/local/bin/claude-agent-acp".into()),
            ..ClaudeInfo::default()
        };
        let cases = [
            (None, claude.clone(), "not_a_drive"),
            (Some(dir.path().to_path_buf()), ClaudeInfo::default(), "claude_not_found"),
            (Some(dir.path().to_path_buf()), ClaudeInfo { adapter: None, ..claude.clone() }, "adapter_not_found"),
        ];
        for (root, claude, code) in cases {
            let macs = manager(dir.path());
            macs.start(Arc::new(Fake { root, claude, session: Some("ofd_x".into()) })).await;
            let refused = macs.set("w1", true, None).await.unwrap_err();
            assert_eq!(refused.code, code);
            assert_eq!(macs.view("w1", None).unwrap().state, "off");
        }
        // Turning off what is off is fine.
        let macs = manager(dir.path());
        macs.start(Arc::new(Fake { root: None, claude, session: None })).await;
        assert!(!macs.set("w1", false, None).await.unwrap().on);
    }

    #[tokio::test]
    async fn reports_claude_code_in_the_heartbeat_only_with_its_adapter() {
        let dir = tempfile::tempdir().unwrap();
        let macs = manager(dir.path());
        let claude = ClaudeInfo {
            claude: Some("/c/claude".into()),
            version: Some("2.1.323".into()),
            adapter: Some("/c/claude-agent-acp".into()),
            path_var: Some("/c:/usr/bin".into()),
            plan: Some("Max".into()),
            email: Some("alex@acme.example".into()),
        };
        macs.start(Arc::new(Fake { root: None, claude: claude.clone(), session: None })).await;
        let body = macs.heartbeat_body("u1.w1");
        assert_eq!((body.agents, body.models.len(), body.sandbox, body.sources.len()), (vec!["claude-code".to_string()], 0, false, 0));
        assert_eq!(body.claude_code.plan.as_deref(), Some("Max"));
        let view = macs.view("w1", None).unwrap();
        assert_eq!(
            view.claude_code,
            ClaudeView {
                installed: true,
                version: Some("2.1.323".into()),
                adapter: true,
                plan: Some("Max".into()),
                email: Some("alex@acme.example".into())
            }
        );
        let command = claude.command().unwrap();
        assert_eq!(command.program, PathBuf::from("/c/claude-agent-acp"));
        // Only the person's own claude and their PATH: no key, base URL or model.
        assert_eq!(
            command.env,
            vec![("CLAUDE_CODE_EXECUTABLE".to_string(), "/c/claude".to_string()), ("PATH".to_string(), "/c:/usr/bin".to_string())]
        );
        assert!(ClaudeInfo { adapter: None, ..claude }.command().is_none());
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
            turned_on_at: String::new(),
        });
        store.save(&dir.path().join("mac-runs.json")).unwrap();
        let macs = manager(dir.path());
        assert!(macs.view_of("u1.w1").on);
        macs.start(Arc::new(Fake { root: None, claude: ClaudeInfo::default(), session: None })).await;
        assert!(!macs.view_of("u1.w1").on);
        assert!(Store::load(&dir.path().join("mac-runs.json")).macs.is_empty());
    }

    #[test]
    fn knows_a_uuid() {
        assert!(is_uuid("11111111-1111-4111-8111-111111111111"));
        assert!(!is_uuid("11111111-1111-4111-8111-11111111111"));
        assert!(!is_uuid("../etc/passwd/xxxxxxxxxxxxxxxxxxxxxxxxx"));
    }
}
