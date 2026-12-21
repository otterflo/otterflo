//! The root's generated files on this Mac (contracts/agents-anywhere.md, "The generated files",
//! "Keeping them current", "Connect, per agent"): AGENTS.md, CLAUDE.md and .otterflo/MAP.md as the
//! API compiles them for the person (`GET …/agent-files`, with its ETag), and the pointer file of
//! each agent whose Connect switch is on, naming the client the app made for that file. They are
//! Otterflo's: written read only and locked, put back within 2 seconds when something changes or
//! deletes one, rebuilt within seconds of an `agent-files` event on `GET /v1/me/events`, and
//! removed when the folder is turned off or the account signs out.
//!
//! - `generated`: the files on disk, their record, moving the person's own aside.
//! - `skills`: the person's skills, copied into `.claude/skills/`, `.agents/skills/` and, for the
//!   workspace's own, `Skills/` (contracts/skills.md, "On a Mac").
//! - `lock`: `0444` and `chflags uchg`.
//! - `pointers`: each agent's pointer file.
//! - `client`: the API's calls and the event stream's parser.
//! - `upgrade`: the key-based Claude Code connection, and old files as personal instructions.
//! - `local_mcp`: Claude Code's entry in a drive's clones.
//! - `local`: the person's own MCP servers on this computer (`crate::local_servers`): their entries
//!   in the pointer files, the bridge's calls, and how `otterflo-mcp --local` starts one.
//!
//! Every pointer file starts the app's own `otterflo-mcp` helper, which asks the app for the
//! agent's tokens over `mcp.sock` (`mcp_token` here, src/mcp_socket.rs; contracts/agents-anywhere.md,
//! "Through the Otterflo app on this Mac").
//!
//! A workspace folder's root is its folder; a drive's is `<domain id>/generated/` in the App Group
//! container, which the drive's extension shows at the drive's top (stream 8).

pub mod client;
pub mod generated;
pub mod local;
pub mod local_mcp;
pub mod lock;
pub mod pointers;
pub mod skills;
pub mod upgrade;

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use otterflo_mcp::{Grant, TokenAnswer, TokenRequest};

use self::client::{ApiFile, ApiSkill, AppClient, Fetched, FilesClient, IssuedToken, SseEvent, SseParser};
use self::generated::{Kind, Planned};
use self::local_mcp::{ClaudeLocalMcp, LocalMcp};
use self::pointers::Pointer;
use crate::accounts::keychain::SecretStore;
use crate::api::ApiError;
use crate::local_servers::{LocalEntry, LocalServers, PolicySource};

/// How often the roots are checked for a file someone changed or deleted.
const CHECK_EVERY: Duration = Duration::from_secs(2);
/// A root's files are rebuilt at most this often.
const REBUILD_AT_MOST: Duration = Duration::from_secs(5);
/// One file is put back at most this often.
const RESTORE_GAP: Duration = Duration::from_secs(5);
/// After this many restores of one file in a minute, the app stops and says so.
const MAX_RESTORES: usize = 10;
/// A drive's files are read again this often without an event (a folder's: its housekeeping).
const DRIVE_EVERY: Duration = Duration::from_secs(30 * 60);
/// The event stream sends a comment every 25 seconds: this long with nothing means it is gone.
const STREAM_IDLE: Duration = Duration::from_secs(60);
/// The CLIs on this Mac are looked for again after this long.
const DETECT_FOR: Duration = Duration::from_secs(60);
/// Before a path in a drive's clones' folder, in the restore bookkeeping.
const CLONES_TAG: &str = "~clones/";

/// Where a root is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Target {
    Folder,
    Drive,
}

impl Target {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Folder => "folder",
            Self::Drive => "drive",
        }
    }
}

/// A root the app keeps the files of: a workspace folder, or a drive's staging folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlaceSpec {
    /// `<userId>.<workspaceId>`, the drive's or folder's id.
    pub id: String,
    pub user_id: String,
    pub workspace_id: String,
    pub root: PathBuf,
    pub target: Target,
    /// The workspace's own files on this Mac, which skills are copied from: a folder's root; a
    /// drive's folder (`~/Otterflo/<name>`), whose files download as they are read. None: not
    /// known yet, and a skill's files keep the copies they have.
    pub source: Option<PathBuf>,
}

#[derive(Debug, Default)]
struct Place {
    spec: Option<PlaceSpec>,
    etag: Option<String>,
    generation: u64,
    /// The API's files as last fetched: what a restore writes back.
    files: Vec<ApiFile>,
    /// The person's skills as last fetched. None until an answer has them (an API from before
    /// skills): the copies there are stay as they are.
    skills: Option<Arc<Vec<ApiSkill>>>,
    /// Copying the skills again is waiting to run (`synced`).
    recopy: bool,
    built: Option<Instant>,
    /// A rebuild waits for the 5 seconds to pass.
    scheduled: bool,
    /// When each file was last put back, for the last minute.
    restores: HashMap<String, VecDeque<Instant>>,
    /// Files that kept changing: not put back again until the next rebuild.
    stuck: HashSet<String>,
    problem: Option<String>,
    /// The person isn't in the workspace any more (`404`).
    gone: bool,
}

impl Place {
    /// The restore bookkeeping for the files that drifted: whether to put any back now (each at
    /// most once every 5 seconds), and whether one just became stuck (put back 10 times in a
    /// minute: left alone until the next rebuild, with D18b's message).
    fn plan_restores(&mut self, drifted: &[String], now: Instant) -> (bool, bool) {
        let (mut restore, mut newly_stuck) = (false, false);
        for path in drifted {
            if self.stuck.contains(path) {
                continue;
            }
            let times = self.restores.entry(path.clone()).or_default();
            while times.front().is_some_and(|at| now.duration_since(*at) > Duration::from_secs(60)) {
                times.pop_front();
            }
            if times.back().is_some_and(|at| now.duration_since(*at) < RESTORE_GAP) {
                continue;
            }
            if times.len() >= MAX_RESTORES {
                self.stuck.insert(path.clone());
                // A skill's copies all have the same file names: the message names the whole path.
                let name = if skills::is_skill_path(path) { path.as_str() } else { path.rsplit('/').next().unwrap_or(path) };
                self.problem = Some(format!("Something keeps changing {name} on this computer."));
                newly_stuck = true;
                continue;
            }
            times.push_back(now);
            restore = true;
        }
        (restore, newly_stuck)
    }
}

/// The client the app made for a pointer file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientRef {
    pub client_id: String,
    #[serde(default)]
    pub callback_port: Option<u16>,
    /// `waiting` or `signedIn`, as the API last said.
    #[serde(default)]
    pub state: Option<String>,
    /// When the helper last got a token for it (RFC 3339): the card's "last used".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_used: Option<String>,
}

/// A file of the person's that went to `.otterflo/your-files/`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MovedFile {
    pub path: String,
    pub to: String,
}

/// A root's Connect switches, kept in `agents.json`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Switches {
    /// The workspace's slug: Gemini CLI's server is `otterflo-<slug>`.
    #[serde(default)]
    pub slug: String,
    /// The agents turned on, with when (RFC 3339).
    #[serde(default)]
    pub agents: BTreeMap<String, String>,
    /// By pointer file: the client the app made for it.
    #[serde(default)]
    pub clients: BTreeMap<String, ClientRef>,
    /// The person's own files moved aside, until they say Add or Not now.
    #[serde(default)]
    pub moved: Vec<MovedFile>,
    /// A one-time line for the Agents card ("Claude Code now signs in to Otterflo…").
    #[serde(default)]
    pub notice: Option<String>,
    /// Why the last switch failed.
    #[serde(default)]
    pub failed: BTreeMap<String, String>,
    /// Claude Code's entry the app added for a folder below the root (a drive's clone): the
    /// folder, and the server's name there, so it can be removed again.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub local_mcp: BTreeMap<String, String>,
    /// The command each of those entries starts (the helper and its arguments). An entry without
    /// one is of the older form (`--transport http` with the address): it is replaced once, as is
    /// one whose helper moved with the app.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub local_mcp_command: BTreeMap<String, Vec<String>>,
    /// The agents a person turned off here: never turned on by default again
    /// (`connect_by_default`), until a person turns one on. Kept when the place goes and comes back.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub off: BTreeSet<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct SwitchFile {
    #[serde(default)]
    places: BTreeMap<String, Switches>,
}

/// One agent's row on the Agents card (`agents(workspaceId)`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRow {
    pub id: &'static str,
    pub name: &'static str,
    /// Its pointer file at the root.
    pub file: &'static str,
    pub found: bool,
    pub version: Option<String>,
    pub install_url: &'static str,
    pub on: bool,
    /// `off`, `waiting` (the pointer is written, the agent hasn't used it yet), `signedIn` (it has),
    /// `failed`.
    pub state: &'static str,
    /// When its helper last got a token from the app (RFC 3339), for `signedIn`.
    pub last_used_at: Option<String>,
    /// Why, for `failed`.
    pub message: Option<String>,
    /// What to do once, for `waiting`.
    pub first_steps: Option<String>,
    /// The name its tools are under: `otterflo`, Gemini CLI's `otterflo-<slug>`.
    pub server: String,
}

/// The Agents card (Settings › This Mac), for one workspace on this Mac.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentsView {
    pub workspace_id: String,
    pub target: Option<Target>,
    pub root: Option<String>,
    /// The MCP server's address, for agents without a pointer file ("copy the address").
    pub server_url: String,
    pub agents: Vec<AgentRow>,
    /// "Something keeps changing AGENTS.md on this Mac.", or why the files couldn't be read.
    pub problem: Option<String>,
    pub moved: Vec<MovedView>,
    pub notice: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MovedView {
    pub path: String,
    pub to: String,
    /// What the card says of it.
    pub message: String,
    /// AGENTS.md or CLAUDE.md: "Add to my instructions" is offered.
    pub instructions: bool,
}

type Notifier = Arc<dyn Fn() + Send + Sync>;

#[derive(Debug, Clone, Default)]
struct Found {
    at: Option<Instant>,
    agents: HashMap<&'static str, (bool, Option<String>)>,
}

/// The generated files of every root on this Mac.
pub struct AgentFiles {
    client: FilesClient,
    /// The API's public address: the MCP server's addresses start with it.
    api_url: String,
    device: String,
    home: PathBuf,
    switches_file: PathBuf,
    secrets: Arc<dyn SecretStore>,
    places: Mutex<HashMap<String, Place>>,
    switches: Mutex<SwitchFile>,
    refreshing: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    streams: Mutex<HashSet<String>>,
    watching: AtomicBool,
    notifier: Mutex<Option<Notifier>>,
    /// Tells a drive's extension its items changed (`signalEnumerator(for: .workingSet)`).
    drive_signal: Mutex<Option<DriveSignal>>,
    found: Mutex<Found>,
    /// A drive's clones' parent folder (`~/Otterflo/.repos/<name>`), by the drive's id: it gets the
    /// root's AGENTS.md, CLAUDE.md and map too (contracts/desktop.md, "Repo folders on a drive").
    clone_roots: Mutex<HashMap<String, PathBuf>>,
    /// A drive's clones, by the drive's id: each gets Claude Code's entry while its switch is on.
    clone_folders: Mutex<HashMap<String, Vec<PathBuf>>>,
    local_mcp: Mutex<Arc<dyn LocalMcp>>,
    /// `otterflo-mcp` in the running app: what every pointer file starts.
    mcp_helper: Mutex<PathBuf>,
    /// Each app-made client's access token, by client id, until a minute before it ends.
    tokens: Mutex<HashMap<String, Grant>>,
    tokens_from: Mutex<Arc<dyn TokenSource>>,
    /// One change to the clones' entries at a time.
    mcp_gate: tokio::sync::Mutex<()>,
    /// One write of the roots' files at a time: a restore, a rebuild and a skill's copying again
    /// never interleave over one record.
    writing: tokio::sync::Mutex<()>,
    /// One switch turned on at a time per root, so a default and a click never make two clients
    /// for one file.
    switching: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// One pass of `connect_by_default` at a time.
    defaults: tokio::sync::Mutex<()>,
    /// The agents each root's defaults pass has tried this run, by its id: one whose client
    /// couldn't be made is tried again at the next start.
    tried: Mutex<HashMap<String, HashSet<&'static str>>>,
    /// The person's own MCP servers on this computer, by root id: one more entry each in the
    /// root's pointer files (`local`).
    local_servers: Arc<LocalServers>,
    /// Where `allowLocal` comes from: the API, or a fake in tests.
    policy_from: Mutex<Arc<dyn PolicySource>>,
    /// The login shell's `PATH`, once read: local servers' commands are found and started with it.
    shell_path: Mutex<Option<String>>,
}

/// A root's own turn at something, from `gates`.
fn gate_of(gates: &Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>, id: &str) -> Arc<tokio::sync::Mutex<()>> {
    gates.lock().unwrap().entry(id.to_string()).or_insert_with(|| Arc::new(tokio::sync::Mutex::new(()))).clone()
}

type DriveSignal = Arc<dyn Fn(&str) + Send + Sync>;

/// Where the app gets an app-made client's access token: the API (`POST …/agent-clients/:clientId/token`),
/// or a fake in tests.
#[async_trait::async_trait]
pub trait TokenSource: Send + Sync {
    async fn token(&self, session: &str, workspace_id: &str, client_id: &str) -> Result<IssuedToken, ApiError>;
}

#[async_trait::async_trait]
impl PolicySource for FilesClient {
    async fn allow_local(&self, session: &str, workspace_id: &str) -> Result<Option<bool>, ApiError> {
        FilesClient::allow_local(self, session, workspace_id).await
    }
}

#[async_trait::async_trait]
impl TokenSource for FilesClient {
    async fn token(&self, session: &str, workspace_id: &str, client_id: &str) -> Result<IssuedToken, ApiError> {
        self.agent_client_token(session, workspace_id, client_id).await
    }
}

/// `otterflo-mcp` in the running app: `<…>.app/Contents/MacOS/<exe>` → `<…>.app/Contents/Helpers/otterflo-mcp`,
/// or, running from a build folder, beside the app's binary (`cargo build --workspace`). Rewritten
/// into the pointer files on their next write when the app moved.
pub fn mcp_helper_path() -> PathBuf {
    crate::platform::helpers::path(crate::platform::helpers::MCP)
}

#[cfg(all(test, unix))]
fn mcp_helper_for(exe: &Path) -> PathBuf {
    crate::platform::helpers::beside(exe, crate::platform::helpers::MCP)
}

/// Beside a drive's `generated/` folder: the repo folders the extension makes read only
/// (`{ "version": 1, "repos": ["/Development/web"] }`), read by `SharedFiles.swift`.
pub const REPOS_FILE: &str = "repos.json";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReposFile {
    pub version: u32,
    pub repos: Vec<String>,
}

/// Writes a drive's repo folders when they changed; true when it did.
pub fn write_repos(dir: &Path, mut repos: Vec<String>) -> anyhow::Result<bool> {
    repos.sort();
    repos.dedup();
    let file = dir.join(REPOS_FILE);
    let next = ReposFile { version: 1, repos };
    let current = std::fs::read(&file).ok().and_then(|bytes| serde_json::from_slice::<ReposFile>(&bytes).ok());
    if current.as_ref() == Some(&next) {
        return Ok(false);
    }
    std::fs::create_dir_all(dir)?;
    crate::files::write_private(&file, &serde_json::to_vec_pretty(&next)?)?;
    Ok(true)
}

/// The kind of a file the API compiles.
fn kind_of(path: &str) -> Kind {
    match path {
        "CLAUDE.md" => Kind::Claude,
        ".otterflo/MAP.md" => Kind::Map,
        _ => Kind::Agents,
    }
}

/// The files hidden in Finder at a root (changed 2026-12-18): AGENTS.md and CLAUDE.md, which agents
/// open by name. The rest are dot-named already; a team folder's own AGENTS.md is the person's.
pub const HIDDEN: &[&str] = &["AGENTS.md", "CLAUDE.md"];

/// Every file a root has now: the API's, AGENTS.md and CLAUDE.md hidden, then each pointer file
/// with a switch on and its client made, starting `helper` for the person, the workspace and the
/// file's client agent, with an entry for each of `locals` (the person's servers on this computer).
pub fn plan(files: &[ApiFile], switches: &Switches, helper: &Path, user_id: &str, workspace_id: &str, locals: &[LocalEntry]) -> Vec<Planned> {
    let mut planned: Vec<Planned> = files
        .iter()
        .map(|file| Planned { path: file.path.clone(), content: file.content.clone(), kind: kind_of(&file.path), hidden: HIDDEN.contains(&file.path.as_str()) })
        .collect();
    let mut files_on: Vec<&'static str> = Vec::new();
    for agent in switches.agents.keys() {
        if let Some(entry) = pointers::find(agent)
            && !files_on.contains(&entry.file)
        {
            files_on.push(entry.file);
        }
    }
    for file in files_on {
        // The helper's token is the client's: no client, no file.
        if !switches.clients.contains_key(file) {
            continue;
        }
        let Some(agent) = pointers::client_agent_of(file) else { continue };
        let pointer = Pointer {
            helper: helper.display().to_string(),
            user_id: user_id.to_string(),
            workspace_id: workspace_id.to_string(),
            agent: agent.to_string(),
            slug: switches.slug.clone(),
        };
        if let Some(content) = pointers::content(file, &pointer, locals) {
            planned.push(Planned { path: file.to_string(), content, kind: Kind::Pointer, hidden: false });
        }
    }
    planned
}

fn now_rfc3339() -> String {
    crate::claude_code::now_rfc3339()
}

impl AgentFiles {
    pub fn new(api_url: &url::Url, user_agent: &str, device: &str, home: &Path, data_dir: &Path, secrets: Arc<dyn SecretStore>) -> anyhow::Result<Arc<Self>> {
        let switches_file = data_dir.join("agents.json");
        let switches = std::fs::read(&switches_file).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
        let client = FilesClient::new(api_url.clone(), user_agent)?;
        Ok(Arc::new(Self {
            tokens_from: Mutex::new(Arc::new(client.clone())),
            policy_from: Mutex::new(Arc::new(client.clone())),
            local_servers: Arc::new(LocalServers::new(data_dir)),
            shell_path: Mutex::new(None),
            client,
            api_url: api_url.as_str().trim_end_matches('/').to_string(),
            device: device.to_string(),
            home: home.to_path_buf(),
            switches_file,
            secrets,
            places: Mutex::new(HashMap::new()),
            switches: Mutex::new(switches),
            refreshing: Mutex::new(HashMap::new()),
            streams: Mutex::new(HashSet::new()),
            watching: AtomicBool::new(false),
            notifier: Mutex::new(None),
            drive_signal: Mutex::new(None),
            found: Mutex::new(Found::default()),
            clone_roots: Mutex::new(HashMap::new()),
            clone_folders: Mutex::new(HashMap::new()),
            local_mcp: Mutex::new(Arc::new(ClaudeLocalMcp { home: home.to_path_buf() })),
            mcp_gate: tokio::sync::Mutex::new(()),
            writing: tokio::sync::Mutex::new(()),
            mcp_helper: Mutex::new(mcp_helper_path()),
            tokens: Mutex::new(HashMap::new()),
            switching: Mutex::new(HashMap::new()),
            defaults: tokio::sync::Mutex::new(()),
            tried: Mutex::new(HashMap::new()),
        }))
    }

    /// Where the pointer files' helper is (tests: a fixed path).
    pub fn set_mcp_helper(&self, path: PathBuf) {
        *self.mcp_helper.lock().unwrap() = path;
    }

    fn mcp_helper(&self) -> PathBuf {
        self.mcp_helper.lock().unwrap().clone()
    }

    /// Tests: where the clients' access tokens come from.
    #[cfg(test)]
    pub fn set_token_source(&self, source: Arc<dyn TokenSource>) {
        *self.tokens_from.lock().unwrap() = source;
    }

    /// Tests: how the clones' Claude Code entries are added and removed.
    #[cfg(test)]
    pub fn set_local_mcp(&self, runner: Arc<dyn LocalMcp>) {
        *self.local_mcp.lock().unwrap() = runner;
    }

    /// Tests: the agents' CLIs "found" on this Mac, as if just looked for, so no test looks at
    /// the computer it runs on.
    #[cfg(test)]
    pub fn set_found(&self, here: &[&str]) {
        let mut found = self.found.lock().unwrap();
        found.at = Some(Instant::now());
        found.agents = pointers::AGENTS.iter().map(|entry| (entry.agent, (here.contains(&entry.agent), None))).collect();
    }

    pub fn set_notifier(&self, notifier: impl Fn() + Send + Sync + 'static) {
        *self.notifier.lock().unwrap() = Some(Arc::new(notifier));
    }

    /// How a drive's extension hears that its generated files or repo folders changed.
    pub fn set_drive_signal(&self, signal: impl Fn(&str) + Send + Sync + 'static) {
        *self.drive_signal.lock().unwrap() = Some(Arc::new(signal));
    }

    fn signal_drive(&self, spec: &PlaceSpec) {
        if spec.target != Target::Drive {
            return;
        }
        let signal = self.drive_signal.lock().unwrap().clone();
        if let Some(signal) = signal {
            signal(&spec.id);
        }
    }

    fn changed(&self) {
        let notifier = self.notifier.lock().unwrap().clone();
        if let Some(notifier) = notifier {
            notifier();
        }
    }

    fn switches_of(&self, id: &str) -> Switches {
        self.switches.lock().unwrap().places.get(id).cloned().unwrap_or_default()
    }

    fn update_switches(&self, id: &str, change: impl FnOnce(&mut Switches)) -> anyhow::Result<()> {
        let mut file = self.switches.lock().unwrap();
        change(file.places.entry(id.to_string()).or_default());
        crate::files::write_private(&self.switches_file, &serde_json::to_vec_pretty(&*file)?)
    }

    fn spec(&self, id: &str) -> Option<PlaceSpec> {
        self.places.lock().unwrap().get(id).and_then(|place| place.spec.clone())
    }

    /// The root of a workspace on this Mac, by its id.
    pub fn place_for(&self, user_id: &str, workspace_id: &str) -> Option<PlaceSpec> {
        self.places.lock().unwrap().values().filter_map(|place| place.spec.clone()).find(|spec| spec.user_id == user_id && spec.workspace_id == workspace_id)
    }

    /// Every root kept on this Mac now, by id.
    pub fn place_specs(&self) -> Vec<PlaceSpec> {
        let mut specs: Vec<PlaceSpec> = self.places.lock().unwrap().values().filter_map(|place| place.spec.clone()).collect();
        specs.sort_by(|a, b| a.id.cmp(&b.id));
        specs
    }

    /// A root starts being kept: its files are read now, and the account's event stream runs.
    /// Only where its files are copied from changed (a drive's link came): kept as it is.
    pub fn register(self: &Arc<Self>, spec: PlaceSpec) {
        let fresh = {
            let mut places = self.places.lock().unwrap();
            let place = places.entry(spec.id.clone()).or_default();
            let same_place = place.spec.as_ref().is_some_and(|known| PlaceSpec { source: spec.source.clone(), ..known.clone() } == spec);
            if same_place {
                place.spec = Some(spec.clone());
            } else {
                *place = Place { spec: Some(spec.clone()), ..Place::default() };
            }
            !same_place
        };
        self.ensure_watching();
        self.ensure_stream(&spec.user_id);
        if fresh {
            let me = self.clone();
            let id = spec.id.clone();
            tokio::spawn(async move {
                if let Err(error) = me.refresh(&id, true).await {
                    tracing::warn!("agent files of {id}: {error}");
                }
            });
        }
    }

    /// Drives on this Mac now: each one's staging folder is kept, and a drive that went is forgotten.
    pub fn sync_drives(self: &Arc<Self>, drives: Vec<PlaceSpec>) {
        let known: Vec<String> = self
            .places
            .lock()
            .unwrap()
            .values()
            .filter_map(|place| place.spec.as_ref())
            .filter(|spec| spec.target == Target::Drive)
            .map(|spec| spec.id.clone())
            .collect();
        for id in known {
            if !drives.iter().any(|drive| drive.id == id) {
                self.forget(&id);
            }
        }
        for drive in drives {
            self.register(drive);
        }
    }

    /// A root stops being kept (the folder was turned off, the account signed out): every
    /// generated file goes, every switch turns off, and the app's clients for it are deleted,
    /// which ends their connections. The switches a person turned off stay recorded: back on this
    /// Mac, the workspace gets its defaults without them.
    pub fn forget(self: &Arc<Self>, id: &str) {
        let spec = self.places.lock().unwrap().remove(id).and_then(|place| place.spec);
        self.tried.lock().unwrap().remove(id);
        let switches = {
            let mut file = self.switches.lock().unwrap();
            let taken = file.places.remove(id).unwrap_or_default();
            if !taken.off.is_empty() {
                file.places.insert(id.to_string(), Switches { off: taken.off.clone(), ..Switches::default() });
            }
            if let Ok(bytes) = serde_json::to_vec_pretty(&*file) {
                let _ = crate::files::write_private(&self.switches_file, &bytes);
            }
            taken
        };
        // A drive's clones stay, but its files above them and Claude Code's entries in them go.
        self.clone_folders.lock().unwrap().remove(id);
        if let Some(clone_root) = self.clone_roots.lock().unwrap().remove(id)
            && let Err(error) = generated::remove_all(&clone_root)
        {
            tracing::warn!("agent files of {id}'s clones: {error}");
        }
        if !switches.local_mcp.is_empty() {
            let runner = self.local_mcp.lock().unwrap().clone();
            let entries = switches.local_mcp.clone();
            tokio::spawn(async move {
                for (folder, name) in entries {
                    let folder = PathBuf::from(folder);
                    if folder.is_dir()
                        && let Err(error) = runner.remove(&folder, &name).await
                    {
                        tracing::warn!("Claude Code's entry in {}: {error}", folder.display());
                    }
                }
            });
        }
        let Some(spec) = spec else { return };
        if let Err(error) = generated::remove_all(&spec.root) {
            tracing::warn!("agent files of {id}: {error}");
        }
        if spec.target == Target::Drive
            && let Some(dir) = spec.root.parent()
        {
            let _ = std::fs::remove_file(dir.join(REPOS_FILE));
        }
        self.signal_drive(&spec);
        {
            let mut tokens = self.tokens.lock().unwrap();
            for client_ref in switches.clients.values() {
                tokens.remove(&client_ref.client_id);
            }
        }
        // The session may be ending: its token is read now, the calls made after.
        if let Some(token) = self.secrets.get(&spec.user_id).ok().flatten() {
            let client = self.client.clone();
            tokio::spawn(async move {
                for client_ref in switches.clients.values() {
                    let _ = client.delete_client(&token, &spec.workspace_id, &client_ref.client_id).await;
                }
            });
        }
        self.changed();
    }

    /// Reads the root's files from the API (with the ETag the app has) and writes them, with the
    /// pointer files. At most once every 5 seconds: a call sooner is done once that passes, unless
    /// `now` (a switch, a start).
    pub async fn refresh(self: &Arc<Self>, id: &str, now: bool) -> anyhow::Result<()> {
        if !now {
            let wait = {
                let mut places = self.places.lock().unwrap();
                let Some(place) = places.get_mut(id) else { return Ok(()) };
                let wait = place.built.map(|at| REBUILD_AT_MOST.saturating_sub(at.elapsed())).unwrap_or_default();
                if !wait.is_zero() {
                    if place.scheduled {
                        return Ok(());
                    }
                    place.scheduled = true;
                }
                wait
            };
            if !wait.is_zero() {
                let me = self.clone();
                let id = id.to_string();
                tokio::spawn(async move {
                    tokio::time::sleep(wait).await;
                    if let Some(place) = me.places.lock().unwrap().get_mut(&id) {
                        place.scheduled = false;
                    }
                    if let Err(error) = me.rebuild(&id).await {
                        tracing::warn!("agent files of {id}: {error}");
                    }
                });
                return Ok(());
            }
        }
        self.rebuild(id).await
    }

    /// The read and the write, one at a time per root.
    async fn rebuild(&self, id: &str) -> anyhow::Result<()> {
        let gate = gate_of(&self.refreshing, id);
        let _turn = gate.lock().await;
        let Some(spec) = self.spec(id) else { return Ok(()) };
        let token = self.secrets.get(&spec.user_id).ok().flatten().ok_or_else(|| anyhow::anyhow!("signed out"))?;
        let etag = self.places.lock().unwrap().get(id).and_then(|place| place.etag.clone());
        let fetched = self.client.agent_files(&token, &spec.workspace_id, spec.target.as_str(), &self.device, etag.as_deref()).await;
        match fetched {
            Ok(Fetched::Files { etag, generation, files, skills }) => {
                if let Some(place) = self.places.lock().unwrap().get_mut(id) {
                    place.etag = etag;
                    place.generation = generation;
                    place.files = files;
                    place.gone = false;
                    // An answer without skills (an API from before them) leaves the copies as they are.
                    if let Some(skills) = skills {
                        place.skills = Some(Arc::new(skills));
                    }
                }
            }
            Ok(Fetched::NotModified) => {}
            Ok(Fetched::Gone) => {
                // Out of the workspace: what it said of their access is wrong now.
                if let Some(place) = self.places.lock().unwrap().get_mut(id) {
                    place.gone = true;
                    place.files.clear();
                    place.skills = None;
                    place.etag = None;
                }
                let root = spec.root.clone();
                let _ = tokio::task::spawn_blocking(move || generated::remove_all(&root)).await;
                self.signal_drive(&spec);
                self.changed();
                return Ok(());
            }
            Err(error) => {
                // The files stay as they are; the next event, start or half hour tries again.
                if let Some(place) = self.places.lock().unwrap().get_mut(id) {
                    place.problem = Some(format!("The files for agents couldn't be read: {error}"));
                }
                return Err(error.into());
            }
        }
        // A drive's repo folders are read only there: the extension reads them beside its files.
        if spec.target == Target::Drive
            && let Some(dir) = spec.root.parent()
        {
            match self.client.repo_folders(&token, &spec.workspace_id).await {
                Ok(repos) => match write_repos(dir, repos) {
                    Ok(true) => self.signal_drive(&spec),
                    Ok(false) => {}
                    Err(error) => tracing::warn!("repo folders of {id}: {error}"),
                },
                Err(error) => tracing::debug!("repo folders of {id}: {error}"),
            }
        }
        self.check_local_policy(&spec, &token).await;
        self.write(id, &spec).await
    }

    /// Writes the root's planned files (the API's as last read, and the pointer files), then the
    /// skills' copies.
    async fn write(&self, id: &str, spec: &PlaceSpec) -> anyhow::Result<()> {
        let _turn = self.writing.lock().await;
        let (files, skills) = self.places.lock().unwrap().get(id).map(|place| (place.files.clone(), place.skills.clone())).unwrap_or_default();
        if files.is_empty() {
            return Ok(());
        }
        let planned = plan(&files, &self.switches_of(id), &self.mcp_helper(), &spec.user_id, &spec.workspace_id, &self.local_entries(spec));
        self.write_clone_root(id, &planned).await;
        let root = spec.root.clone();
        let source = spec.source.clone();
        let applied = tokio::task::spawn_blocking(move || {
            let mut applied = generated::apply(&root, &planned)?;
            let copies = skills.map(|skills| skills::plan(&skills, source.as_deref()));
            applied.absorb(skills::apply(&root, copies.as_ref())?);
            anyhow::Ok(applied)
        })
        .await??;
        {
            let mut places = self.places.lock().unwrap();
            if let Some(place) = places.get_mut(id) {
                place.built = Some(Instant::now());
                place.stuck.clear();
                place.problem = None;
            }
        }
        if !applied.moved.is_empty() {
            self.update_switches(id, |entry| {
                for (path, to) in &applied.moved {
                    entry.moved.push(MovedFile { path: path.clone(), to: to.clone() });
                }
            })?;
        }
        if !applied.written.is_empty() || !applied.removed.is_empty() || !applied.moved.is_empty() {
            self.signal_drive(spec);
            self.changed();
        }
        Ok(())
    }

    fn ensure_watching(self: &Arc<Self>) {
        if self.watching.swap(true, Ordering::SeqCst) {
            return;
        }
        let me = self.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(CHECK_EVERY).await;
                let ids: Vec<String> = me.places.lock().unwrap().keys().cloned().collect();
                for id in ids {
                    me.check(&id).await;
                }
            }
        });
    }

    /// Puts back what someone changed, deleted or unlocked; and reads a drive's files every half hour.
    async fn check(self: &Arc<Self>, id: &str) {
        let Some(spec) = self.spec(id) else { return };
        let (built, gone) = self.places.lock().unwrap().get(id).map(|place| (place.built, place.gone)).unwrap_or((None, true));
        if gone {
            return;
        }
        let Some(built) = built else { return };
        if spec.target == Target::Drive && built.elapsed() > DRIVE_EVERY {
            let _ = self.refresh(id, false).await;
            return;
        }
        let root = spec.root.clone();
        let clone_root = self.clone_roots.lock().unwrap().get(id).cloned();
        // Skill copies are put back only from an answer that has skills.
        let skills_known = self.places.lock().unwrap().get(id).is_some_and(|place| place.skills.is_some());
        let Ok(drifted) = tokio::task::spawn_blocking(move || {
            let mut drifted: Vec<String> =
                generated::drifted_where(&root, |entry| skills_known || entry.kind != Kind::Skill).into_iter().map(|(path, _)| path).collect();
            // The clones' copies are counted apart, so each file has its own restores.
            if let Some(clone_root) = clone_root {
                drifted.extend(generated::drifted(&clone_root).into_iter().map(|(path, _)| format!("{CLONES_TAG}{path}")));
            }
            drifted
        })
        .await
        else {
            return;
        };
        if drifted.is_empty() {
            return;
        }
        let paths = drifted;
        let (restore, newly_stuck) = {
            let mut places = self.places.lock().unwrap();
            let Some(place) = places.get_mut(id) else { return };
            place.plan_restores(&paths, Instant::now())
        };
        if !restore {
            if newly_stuck {
                self.changed();
            }
            return;
        }
        let problem = self.places.lock().unwrap().get(id).and_then(|place| place.problem.clone());
        if let Err(error) = self.write(id, &spec).await {
            tracing::warn!("agent files of {id}: putting a file back: {error}");
        }
        // A stuck file's message stays until its next rebuild from the API.
        if let Some(problem) = problem
            && let Some(place) = self.places.lock().unwrap().get_mut(id)
        {
            place.problem = Some(problem);
        }
    }

    /// Files a workspace folder's mirror just downloaded (storage paths, `/Fernway/Skills/Launch
    /// email/template.md`): a skill copied from one of them is copied again, so its copies follow
    /// the synced files, not only the API's events. Quick: the copying runs on its own task.
    pub fn synced(self: &Arc<Self>, id: &str, paths: &[String]) {
        let Ok(runtime) = tokio::runtime::Handle::try_current() else { return };
        if paths.is_empty() {
            return;
        }
        let due = {
            let mut places = self.places.lock().unwrap();
            let Some(place) = places.get_mut(id) else { return };
            let ours = place.skills.as_ref().is_some_and(|skills| {
                skills.iter().filter(|skill| !skill.workspace && !skill.path.is_empty()).any(|skill| {
                    let folder = skill.path.trim_end_matches('/').to_lowercase();
                    paths.iter().any(|path| path.to_lowercase().strip_prefix(&folder).is_some_and(|rest| rest.starts_with('/')))
                })
            });
            let due = ours && !place.recopy && place.built.is_some();
            place.recopy |= due;
            due
        };
        if !due {
            return;
        }
        let me = self.clone();
        let id = id.to_string();
        runtime.spawn(async move {
            if let Some(place) = me.places.lock().unwrap().get_mut(&id) {
                place.recopy = false;
            }
            let Some(spec) = me.spec(&id) else { return };
            if let Err(error) = me.write(&id, &spec).await {
                tracing::warn!("agent files of {id}: copying skills again: {error}");
            }
        });
    }

    fn has_places_for(&self, user_id: &str) -> bool {
        self.places.lock().unwrap().values().any(|place| place.spec.as_ref().is_some_and(|spec| spec.user_id == user_id))
    }

    fn ensure_stream(self: &Arc<Self>, user_id: &str) {
        if !self.streams.lock().unwrap().insert(user_id.to_string()) {
            return;
        }
        let me = self.clone();
        let user_id = user_id.to_string();
        tokio::spawn(async move {
            me.stream(&user_id).await;
            me.streams.lock().unwrap().remove(&user_id);
        });
    }

    /// `GET /v1/me/events` for one account while it has a root here, reconnecting with the last
    /// event's id: a stream that missed events is told to rebuild (`reasons: ["missed"]`).
    async fn stream(self: &Arc<Self>, user_id: &str) {
        let mut last_id: Option<String> = None;
        let mut backoff = Duration::from_secs(1);
        while self.has_places_for(user_id) {
            let Some(token) = self.secrets.get(user_id).ok().flatten() else {
                tokio::time::sleep(Duration::from_secs(30)).await;
                continue;
            };
            match self.client.events(&token, last_id.as_deref()).await {
                Ok(mut response) => {
                    backoff = Duration::from_secs(1);
                    let mut parser = SseParser::from_last(last_id.clone());
                    let mut pending: Vec<u8> = Vec::new();
                    while let Ok(Ok(Some(bytes))) = tokio::time::timeout(STREAM_IDLE, response.chunk()).await {
                        pending.extend_from_slice(&bytes);
                        // Only whole characters: a chunk may end inside one.
                        let valid = match std::str::from_utf8(&pending) {
                            Ok(text) => text.len(),
                            Err(error) => error.valid_up_to(),
                        };
                        let text = String::from_utf8_lossy(&pending[..valid]).into_owned();
                        pending.drain(..valid);
                        for event in parser.feed(&text) {
                            self.handle(user_id, &event);
                        }
                        last_id = parser.last_id.clone();
                        if !self.has_places_for(user_id) {
                            return;
                        }
                    }
                }
                Err(ApiError::Unauthorized | ApiError::Status { status: 403, .. }) => tokio::time::sleep(Duration::from_secs(60)).await,
                Err(_) => {
                    tokio::time::sleep(backoff).await;
                    backoff = (backoff * 2).min(Duration::from_secs(60));
                }
            }
        }
    }

    fn handle(self: &Arc<Self>, user_id: &str, event: &SseEvent) {
        let data: serde_json::Value = serde_json::from_str(&event.data).unwrap_or_default();
        let Some(workspace_id) = data.get("workspaceId").and_then(|value| value.as_str()) else { return };
        let Some(spec) = self.place_for(user_id, workspace_id) else { return };
        let me = self.clone();
        match event.event.as_str() {
            "agent-files" => {
                tokio::spawn(async move {
                    if let Err(error) = me.refresh(&spec.id, false).await {
                        tracing::warn!("agent files of {}: {error}", spec.id);
                    }
                });
            }
            "agent-connections" => {
                tokio::spawn(async move {
                    me.read_client_states(&spec).await;
                });
            }
            _ => {}
        }
    }

    /// Each pointer file's client state (`waiting`, `signedIn`), as the API says now.
    async fn read_client_states(&self, spec: &PlaceSpec) {
        let Some(token) = self.secrets.get(&spec.user_id).ok().flatten() else { return };
        let Ok(clients) = self.client.clients(&token, &spec.workspace_id).await else { return };
        let _ = self.update_switches(&spec.id, |entry| {
            for client_ref in entry.clients.values_mut() {
                client_ref.state = clients.iter().find(|client: &&AppClient| client.client_id == client_ref.client_id).and_then(|client| client.state.clone());
            }
        });
        self.changed();
    }

    // --- the Agents card --------------------------------------------------------------------------

    /// Which agents' CLIs are on this Mac, with Claude Code's and Codex's versions.
    async fn found(&self) -> HashMap<&'static str, (bool, Option<String>)> {
        {
            let found = self.found.lock().unwrap();
            if found.at.is_some_and(|at| at.elapsed() < DETECT_FOR) {
                return found.agents.clone();
            }
        }
        let path_var = crate::claude_code::detect::shell_path_or_default().await;
        let mut agents = HashMap::new();
        let claude = crate::claude_code::detect::detect(&self.home).await;
        agents.insert("claude-code", (claude.installed, claude.version));
        let (codex, codex_version) = crate::codex::detect::detect(&self.home, &path_var).await;
        agents.insert("codex", (codex.is_some(), codex_version));
        for entry in pointers::AGENTS.iter().filter(|entry| !matches!(entry.agent, "claude-code" | "codex")) {
            let here = crate::claude_code::detect::find_named_in(Some(&path_var), entry.command, &[], crate::claude_code::detect::executable).is_some();
            agents.insert(entry.agent, (here, None));
        }
        let mut found = self.found.lock().unwrap();
        found.at = Some(Instant::now());
        found.agents = agents.clone();
        agents
    }

    /// The Agents card for a workspace's root on this Mac (none: the workspace isn't on this Mac).
    pub async fn agents(&self, user_id: &str, workspace_id: &str) -> AgentsView {
        let spec = self.place_for(user_id, workspace_id);
        let switches = spec.as_ref().map(|spec| self.switches_of(&spec.id)).unwrap_or_default();
        let found = self.found().await;
        let problem = spec.as_ref().and_then(|spec| self.places.lock().unwrap().get(&spec.id).and_then(|place| place.problem.clone()));
        let root = spec.as_ref().map(|spec| spec.root.display().to_string());
        let agents: Vec<AgentRow> = pointers::AGENTS
            .iter()
            .map(|entry| {
                let on = switches.agents.contains_key(entry.agent);
                let client = switches.clients.get(entry.file);
                let failed = switches.failed.get(entry.agent).cloned();
                let last_used = client.and_then(|client| client.last_used.clone());
                let state = if failed.is_some() {
                    "failed"
                } else if !on {
                    "off"
                } else if last_used.is_some() || client.and_then(|client| client.state.as_deref()) == Some("signedIn") {
                    "signedIn"
                } else {
                    "waiting"
                };
                let server = pointers::server_name(entry.agent, &switches.slug);
                let (here, version) = found.get(entry.agent).cloned().unwrap_or((false, None));
                AgentRow {
                    id: entry.agent,
                    name: entry.name,
                    file: entry.file,
                    found: here,
                    version,
                    install_url: entry.install_url,
                    on,
                    state,
                    last_used_at: last_used.filter(|_| state == "signedIn"),
                    message: failed,
                    first_steps: (state == "waiting")
                        .then(|| entry.first_steps.replace("{root}", root.as_deref().map(|root| self.tilde(root)).as_deref().unwrap_or("the folder")).replace("{server}", &server)),
                    server,
                }
            })
            .collect();
        let moved = switches
            .moved
            .iter()
            .map(|moved| {
                let instructions = matches!(moved.path.as_str(), "AGENTS.md" | "CLAUDE.md");
                let message = if instructions {
                    format!("Otterflo writes {} here now. Yours is kept in .otterflo/your-files. Add it to your instructions?", moved.path)
                } else if skills::is_skill_path(&moved.path) {
                    format!("Otterflo keeps a copy of a skill at {} now. Yours is kept in {}.", moved.path, moved.to)
                } else {
                    let agent = pointers::readers(&moved.path).next().map(|entry| entry.name).unwrap_or("the agent");
                    let hint = if moved.path == ".mcp.json" { " Add them in Claude Code with claude mcp add --scope user." } else { "" };
                    format!("Your {} is kept in .otterflo/your-files: your other servers belong in {agent}'s own settings now.{hint}", moved.path)
                };
                MovedView { path: moved.path.clone(), to: moved.to.clone(), message, instructions }
            })
            .collect();
        AgentsView {
            workspace_id: workspace_id.to_string(),
            target: spec.as_ref().map(|spec| spec.target),
            root,
            server_url: pointers::server_url(&self.api_url, workspace_id),
            problem,
            moved,
            // The upgrade's notice goes once Claude Code has used its entry.
            notice: switches.notice.clone().filter(|_| !agents.iter().any(|row| row.id == "claude-code" && row.state == "signedIn")),
            agents,
        }
    }

    fn tilde(&self, path: &str) -> String {
        match Path::new(path).strip_prefix(&self.home) {
            Ok(rest) if rest.as_os_str().is_empty() => "~".into(),
            Ok(rest) => format!("~/{}", rest.display()),
            Err(_) => path.to_string(),
        }
    }

    /// Turns an agent's Connect on or off, as a person does on the Agents card. On: the client for
    /// its pointer file (made once per file and device), then the file, locked. Off: the file goes
    /// once no agent reading it is on, then its client, which ends its connections; the switch is
    /// recorded as turned off, so it never comes on by default again (`connect_by_default`).
    pub async fn set_agent(self: &Arc<Self>, user_id: &str, workspace_id: &str, slug: &str, agent: &str, on: bool) -> Result<(), ApiError> {
        let entry = pointers::find(agent).ok_or_else(|| ApiError::Status { status: 400, code: "invalid".into(), message: format!("{agent} has no pointer file Otterflo writes.") })?;
        let spec = self.place_for(user_id, workspace_id).ok_or_else(|| ApiError::Status {
            status: 404,
            code: "not_a_drive".into(),
            message: "Turn this workspace on as a drive or a folder first.".into(),
        })?;
        let token = self.secrets.get(user_id).ok().flatten().ok_or(ApiError::Unauthorized)?;
        if on {
            let _ = self.update_switches(&spec.id, |entry_switches| {
                entry_switches.off.remove(agent);
            });
            self.switch_on(&spec, &token, slug, entry, false).await?;
            self.written_on(&spec, &[entry.agent]).await;
            return Ok(());
        }
        let (switches, still_read) = {
            let gate = gate_of(&self.switching, &spec.id);
            let _turn = gate.lock().await;
            let switches = self.switches_of(&spec.id);
            let still_read = pointers::readers(entry.file).any(|reader| reader.agent != agent && switches.agents.contains_key(reader.agent));
            let _ = self.update_switches(&spec.id, |entry_switches| {
                entry_switches.agents.remove(agent);
                entry_switches.failed.remove(agent);
                entry_switches.off.insert(agent.to_string());
                if !still_read {
                    entry_switches.clients.remove(entry.file);
                }
            });
            (switches, still_read)
        };
        // The file goes first, so the agent's saved sign-in stops at once.
        if let Err(error) = self.write(&spec.id, &spec).await {
            tracing::warn!("agent files of {}: {error}", spec.id);
        }
        if !still_read
            && let Some(client_ref) = switches.clients.get(entry.file)
        {
            self.tokens.lock().unwrap().remove(&client_ref.client_id);
            self.client.delete_client(&token, workspace_id, &client_ref.client_id).await?;
        }
        if agent == "claude-code" {
            self.sync_local_mcp(&spec.id).await;
        }
        self.changed();
        Ok(())
    }

    /// One switch on: the client for its pointer file, made once per file and device, then the
    /// switch. A client that can't be made leaves the switch off, with why on the card (`failed`).
    /// The file is written by `written_on`. `by_default`: not when a person turned it off
    /// meanwhile (false then).
    async fn switch_on(&self, spec: &PlaceSpec, token: &str, slug: &str, entry: &pointers::AgentFile, by_default: bool) -> Result<bool, ApiError> {
        let gate = gate_of(&self.switching, &spec.id);
        let _turn = gate.lock().await;
        let switches = self.switches_of(&spec.id);
        if by_default && (switches.off.contains(entry.agent) || switches.agents.contains_key(entry.agent)) {
            return Ok(false);
        }
        if !switches.clients.contains_key(entry.file) {
            let made = match self.client.create_client(token, &spec.workspace_id, entry.client_agent, &self.device).await {
                Ok(made) => made,
                Err(error) => {
                    let _ = self.update_switches(&spec.id, |entry_switches| {
                        entry_switches.failed.insert(entry.agent.to_string(), format!("The connection couldn't be set up: {error}"));
                    });
                    self.changed();
                    return Err(error);
                }
            };
            let _ = self.update_switches(&spec.id, |entry_switches| {
                entry_switches.clients.insert(entry.file.to_string(), ClientRef { client_id: made.client_id, callback_port: made.callback_port, state: made.state, last_used: None });
            });
        }
        let _ = self.update_switches(&spec.id, |entry_switches| {
            entry_switches.slug = slug.to_string();
            entry_switches.failed.remove(entry.agent);
            entry_switches.agents.entry(entry.agent.to_string()).or_insert_with(now_rfc3339);
        });
        Ok(true)
    }

    /// After switches came on: Claude Code's entries in a drive's clones, then the root's files,
    /// read and written now. A file that couldn't be written says so on the card.
    async fn written_on(self: &Arc<Self>, spec: &PlaceSpec, agents: &[&str]) {
        if agents.contains(&"claude-code") {
            self.sync_local_mcp(&spec.id).await;
        }
        if let Err(error) = self.refresh(&spec.id, true).await {
            let _ = self.update_switches(&spec.id, |entry_switches| {
                for agent in agents {
                    entry_switches.failed.insert(agent.to_string(), format!("The file couldn't be written: {error}"));
                }
            });
        }
        self.changed();
    }

    /// Every agent's Connect on by default (contracts/agents-anywhere.md, "Connect, per agent",
    /// changed 2026-12-18), in each root on this Mac, with the steps a click takes: Claude Code's
    /// always, so `.mcp.json` is always written, and each other agent's once its CLI is found here.
    /// Never a switch a person turned off there, nor one whose pointer file's path holds a file of
    /// the person's own: that is moved aside only by their click. Each root and agent is tried once a run: one whose
    /// client couldn't be made shows `failed`, never holds up the others, and is tried again at the
    /// next start. `slugs`: each root's workspace slug, by its id; a root without one (an account
    /// the app doesn't know) waits. True when a switch came on.
    pub async fn connect_by_default(self: &Arc<Self>, slugs: &HashMap<String, String>) -> bool {
        let _turn = self.defaults.lock().await;
        let specs: Vec<PlaceSpec> = {
            let places = self.places.lock().unwrap();
            let mut specs: Vec<PlaceSpec> = places.values().filter(|place| !place.gone).filter_map(|place| place.spec.clone()).collect();
            specs.sort_by(|a, b| a.id.cmp(&b.id));
            specs
        };
        if specs.is_empty() {
            return false;
        }
        let found = self.found().await;
        let mut any = false;
        for spec in specs {
            let Some(slug) = slugs.get(&spec.id) else { continue };
            // Signed out: its places get their switches once it signs in again.
            let Some(token) = self.secrets.get(&spec.user_id).ok().flatten() else { continue };
            let switches = self.switches_of(&spec.id);
            // A file of the person's own where a pointer file goes: that agent stays off here, as
            // it was, until they turn it on (which moves theirs aside). Looked at again each pass.
            let root = spec.root.clone();
            let files: Vec<&'static str> = pointers::AGENTS.iter().map(|entry| entry.file).collect();
            let theirs = tokio::task::spawn_blocking(move || generated::persons_own(&root, &files)).await.unwrap_or_default();
            let wanted: Vec<&'static pointers::AgentFile> = {
                let mut tried = self.tried.lock().unwrap();
                let tried = tried.entry(spec.id.clone()).or_default();
                pointers::AGENTS
                    .iter()
                    .filter(|entry| entry.agent == "claude-code" || found.get(entry.agent).is_some_and(|(here, _)| *here))
                    .filter(|entry| !switches.agents.contains_key(entry.agent) && !switches.off.contains(entry.agent))
                    .filter(|entry| !theirs.contains(&entry.file))
                    .filter(|entry| tried.insert(entry.agent))
                    .collect()
            };
            let mut on: Vec<&str> = Vec::new();
            for entry in wanted {
                match self.switch_on(&spec, &token, slug, entry, true).await {
                    Ok(true) => on.push(entry.agent),
                    Ok(false) => {}
                    Err(error) => {
                        tracing::warn!("{}'s switch for {}: {error}", entry.name, spec.id);
                        // A session that ended: tried again once the account signs in again.
                        if matches!(error, ApiError::Unauthorized)
                            && let Some(tried) = self.tried.lock().unwrap().get_mut(&spec.id)
                        {
                            tried.remove(entry.agent);
                        }
                    }
                }
            }
            if !on.is_empty() {
                self.written_on(&spec, &on).await;
                any = true;
            }
        }
        any
    }

    /// Whether Claude Code's switch is on, and since when: the drives' `claudeCode` field.
    pub fn claude_code_since(&self, id: &str) -> Option<String> {
        self.switches_of(id).agents.get("claude-code").cloned()
    }

    // --- a drive's clones (contracts/desktop.md, "Repo folders on a drive") ----------------------

    /// The folder holding a drive's clones (`~/Otterflo/.repos/<name>`), or none once it has none:
    /// it gets the root's AGENTS.md, CLAUDE.md and map, read only, as the root does, since agents
    /// started in a clone read those files from the folders above. Never inside a clone itself.
    pub async fn set_clone_root(&self, id: &str, root: Option<PathBuf>) {
        let old = {
            let mut roots = self.clone_roots.lock().unwrap();
            let old = roots.get(id).cloned();
            if old == root {
                return;
            }
            match &root {
                Some(root) => roots.insert(id.to_string(), root.clone()),
                None => roots.remove(id),
            };
            old
        };
        // A folder renamed with the drive has its files with it already; one that stays loses them.
        if let Some(old) = old.filter(|old| old.is_dir()) {
            let _ = tokio::task::spawn_blocking(move || generated::remove_all(&old)).await;
        }
        let Some(spec) = self.spec(id) else { return };
        let files = self.places.lock().unwrap().get(id).map(|place| place.files.clone()).unwrap_or_default();
        if files.is_empty() {
            return;
        }
        let planned = plan(&files, &self.switches_of(id), &self.mcp_helper(), &spec.user_id, &spec.workspace_id, &self.local_entries(&spec));
        self.write_clone_root(id, &planned).await;
    }

    /// The root's files, without the pointer files (the clones get Claude Code's entry instead),
    /// at the drive's clones' folder, none of them hidden.
    async fn write_clone_root(&self, id: &str, planned: &[Planned]) {
        let Some(root) = self.clone_roots.lock().unwrap().get(id).cloned() else { return };
        let planned: Vec<Planned> = planned.iter().filter(|file| file.kind != Kind::Pointer).map(|file| Planned { hidden: false, ..file.clone() }).collect();
        if planned.is_empty() {
            return;
        }
        let written = tokio::task::spawn_blocking(move || {
            std::fs::create_dir_all(&root)?;
            generated::apply(&root, &planned)
        })
        .await;
        match written {
            Ok(Ok(_)) => {}
            Ok(Err(error)) => tracing::warn!("agent files of {id}'s clones: {error}"),
            Err(error) => tracing::warn!("agent files of {id}'s clones: {error}"),
        }
    }

    /// A drive's clones now (each a git checkout): while Claude Code's switch is on for the
    /// workspace, each gets its entry; the ones that went lose it.
    pub async fn set_clone_folders(&self, id: &str, folders: Vec<PathBuf>) {
        self.clone_folders.lock().unwrap().insert(id.to_string(), folders);
        self.sync_local_mcp(id).await;
    }

    /// Brings Claude Code's entries in a drive's clones to what its switch and clones say:
    /// `claude mcp add --scope local` in each clone while the switch is on, `remove` in each that
    /// went, or in all once the switch is off. Each starts the helper, as the root's `.mcp.json`
    /// does; one added in another form (the older `--transport http`, or a helper that moved) is
    /// removed and added again. What was added is recorded in `agents.json`.
    async fn sync_local_mcp(&self, id: &str) {
        let _turn = self.mcp_gate.lock().await;
        let switches = self.switches_of(id);
        let spec = self.spec(id);
        let command = spec.as_ref().map(|spec| {
            Pointer { helper: self.mcp_helper().display().to_string(), user_id: spec.user_id.clone(), workspace_id: spec.workspace_id.clone(), agent: "claude-code".into(), slug: switches.slug.clone() }
                .command()
        });
        let wanted: Vec<String> = match (&command, switches.agents.contains_key("claude-code")) {
            (Some(_), true) => {
                self.clone_folders.lock().unwrap().get(id).cloned().unwrap_or_default().iter().map(|folder| folder.display().to_string()).collect()
            }
            _ => Vec::new(),
        };
        let runner = self.local_mcp.lock().unwrap().clone();
        let mut recorded = switches.local_mcp.clone();
        let mut commands = switches.local_mcp_command.clone();
        commands.retain(|folder, _| recorded.contains_key(folder));
        let stale = |folder: &String| !wanted.contains(folder) || commands.get(folder) != command.as_ref();
        let going: Vec<(String, String)> = switches.local_mcp.iter().filter(|(folder, _)| stale(folder)).map(|(folder, name)| (folder.clone(), name.clone())).collect();
        for (folder, name) in going {
            let path = Path::new(&folder);
            // A clone deleted by hand has nothing left to remove from.
            let gone = !path.is_dir() || runner.remove(path, &name).await.map_err(|error| tracing::warn!("Claude Code's entry in {folder}: {error}")).is_ok();
            if gone {
                recorded.remove(&folder);
                commands.remove(&folder);
            }
        }
        if let Some(command) = command {
            // `otterflo`, as at the drive's root: the generated CLAUDE.md above the clones names
            // Otterflo's tools `mcp__otterflo__*`.
            let name = "otterflo".to_string();
            let missing: Vec<&String> = wanted.iter().filter(|folder| !recorded.contains_key(*folder)).collect();
            for folder in missing {
                match runner.add(Path::new(folder), &name, &command).await {
                    Ok(()) => {
                        recorded.insert(folder.clone(), name.clone());
                        commands.insert(folder.clone(), command.clone());
                    }
                    Err(error) => tracing::warn!("Claude Code's entry in {folder}: {error}"),
                }
            }
        }
        if recorded != switches.local_mcp || commands != switches.local_mcp_command {
            let _ = self.update_switches(id, |entry| {
                entry.local_mcp = recorded;
                entry.local_mcp_command = commands;
            });
        }
    }

    // --- otterflo-mcp's tokens (contracts/agents-anywhere.md, "Through the Otterflo app on this Mac") ---

    /// The answer to one ask on `mcp.sock`: a token for the agent's app-made client, only for a
    /// workspace folder or drive of that person and workspace on this Mac, and only while a switch
    /// whose file's client agent is `agent` is on there (the switch is the person's yes). Each
    /// client's token is kept until a minute before it ends, unless the helper says it was refused.
    pub async fn mcp_token(&self, request: &TokenRequest, workspace_name: Option<&str>) -> TokenAnswer {
        let agent_name = pointers::find(&request.agent)
            .or_else(|| pointers::AGENTS.iter().find(|entry| entry.client_agent == request.agent))
            .map(|entry| entry.name)
            .unwrap_or(request.agent.as_str());
        let not_connected = || TokenAnswer::refused(otterflo_mcp::NOT_CONNECTED, otterflo_mcp::not_connected_message(agent_name, workspace_name));
        if request.v != otterflo_mcp::VERSION {
            return TokenAnswer::refused(otterflo_mcp::FAILED, "This Otterflo helper and the app don't match. Update Otterflo.");
        }
        let Some(session) = self.secrets.get(&request.user_id).ok().flatten() else {
            return TokenAnswer::refused(otterflo_mcp::SIGNED_OUT, otterflo_mcp::SIGNED_OUT_MESSAGE);
        };
        let Some(spec) = self.place_for(&request.user_id, &request.workspace_id) else { return not_connected() };
        let switches = self.switches_of(&spec.id);
        let file = switches.agents.keys().filter_map(|agent| pointers::find(agent)).find(|entry| entry.client_agent == request.agent).map(|entry| entry.file);
        let Some(file) = file else { return not_connected() };
        let Some(client_ref) = switches.clients.get(file) else { return not_connected() };
        let client_id = client_ref.client_id.clone();
        let url = pointers::server_url(&self.api_url, &spec.workspace_id);
        let now = otterflo_mcp::now_secs();
        let kept = self.tokens.lock().unwrap().get(&client_id).filter(|grant| grant.fresh_at(now) && grant.url == url).cloned();
        if let Some(grant) = kept.filter(|_| !request.refresh) {
            self.record_use(&spec.id, file);
            return TokenAnswer::token(&grant);
        }
        let source = self.tokens_from.lock().unwrap().clone();
        match source.token(&session, &spec.workspace_id, &client_id).await {
            Ok(issued) => {
                let grant = Grant { url, access_token: issued.access_token, expires_at: issued.expires_at };
                self.tokens.lock().unwrap().insert(client_id, grant.clone());
                self.record_use(&spec.id, file);
                TokenAnswer::token(&grant)
            }
            Err(ApiError::Unauthorized) => TokenAnswer::refused(otterflo_mcp::SIGNED_OUT, otterflo_mcp::SIGNED_OUT_MESSAGE),
            Err(ApiError::Status { status: 404, .. }) => {
                self.tokens.lock().unwrap().remove(&client_id);
                not_connected()
            }
            Err(error) => {
                tracing::warn!("{agent_name}'s token for {}: {error}", spec.id);
                TokenAnswer::refused(otterflo_mcp::FAILED, format!("Otterflo couldn't give {agent_name} access: {error}"))
            }
        }
    }

    /// The card's "last used" for a pointer file's client: written at most once a minute.
    fn record_use(&self, id: &str, file: &str) {
        let now = chrono::Utc::now();
        let due = self.switches_of(id).clients.get(file).is_some_and(|client| {
            client
                .last_used
                .as_deref()
                .and_then(|at| chrono::DateTime::parse_from_rfc3339(at).ok())
                .is_none_or(|at| now.signed_duration_since(at) >= chrono::Duration::seconds(60))
        });
        if !due {
            return;
        }
        let _ = self.update_switches(id, |entry| {
            if let Some(client) = entry.clients.get_mut(file) {
                client.last_used = Some(now_rfc3339());
            }
        });
        self.changed();
    }

    /// A one-time line for the Agents card.
    pub fn set_notice(&self, id: &str, notice: Option<&str>) {
        let _ = self.update_switches(id, |entry| entry.notice = notice.map(str::to_string));
        self.changed();
    }

    /// "Not now" on a moved file: the card stops offering it.
    pub fn dismiss_moved(&self, id: &str, path: &str) {
        let _ = self.update_switches(id, |entry| entry.moved.retain(|moved| moved.path != path));
        self.changed();
    }

    /// "Add to my instructions": a moved AGENTS.md or CLAUDE.md, added to the end of the person's
    /// own instructions (`PUT …/instructions/personal`).
    pub async fn add_moved_to_instructions(&self, user_id: &str, workspace_id: &str, path: &str) -> Result<(), ApiError> {
        let invalid = |message: String| ApiError::Status { status: 400, code: "invalid".into(), message };
        let spec = self.place_for(user_id, workspace_id).ok_or_else(|| invalid("This workspace isn't on this computer.".into()))?;
        let moved = self.switches_of(&spec.id).moved.into_iter().find(|moved| moved.path == path).ok_or_else(|| invalid(format!("No {path} of yours was moved here.")))?;
        let text = std::fs::read_to_string(spec.root.join(&moved.to)).map_err(|_| invalid(format!("{} isn't there any more.", moved.to)))?;
        let token = self.secrets.get(user_id).ok().flatten().ok_or(ApiError::Unauthorized)?;
        let (current, version) = self.client.personal_instructions(&token, workspace_id).await?;
        let joined = upgrade::with_old_file(&current, &text, path).map_err(invalid)?;
        self.client.put_personal_instructions(&token, workspace_id, &joined, version).await?;
        self.dismiss_moved(&spec.id, path);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HELPER: &str = "/Applications/Otterflo.app/Contents/Helpers/otterflo-mcp";

    fn file(path: &str, content: &str) -> ApiFile {
        ApiFile { path: path.into(), content: content.into() }
    }

    fn client(id: &str) -> ClientRef {
        ClientRef { client_id: id.into(), callback_port: Some(47312), state: None, last_used: None }
    }

    #[test]
    fn plans_the_apis_files_and_one_pointer_file_per_file_with_a_switch_on() {
        let files = [file("AGENTS.md", "a"), file("CLAUDE.md", "c"), file(".otterflo/MAP.md", "m")];
        let mut switches = Switches { slug: "acme".into(), ..Switches::default() };
        let planned = plan(&files, &switches, Path::new(HELPER), "u1", "w1", &[]);
        assert_eq!(planned.iter().map(|file| (file.path.as_str(), file.kind)).collect::<Vec<_>>(), [("AGENTS.md", Kind::Agents), ("CLAUDE.md", Kind::Claude), (".otterflo/MAP.md", Kind::Map)]);

        // Claude Code and VS Code both on: one .mcp.json. Codex on but its client not made yet: no file.
        for agent in ["claude-code", "github-copilot", "codex"] {
            switches.agents.insert(agent.into(), "2026-11-28T10:00:00Z".into());
        }
        switches.clients.insert(".mcp.json".into(), client("c1"));
        let planned = plan(&files, &switches, Path::new(HELPER), "u1", "w1", &[]);
        let pointers: Vec<&Planned> = planned.iter().filter(|file| file.kind == Kind::Pointer).collect();
        assert_eq!(pointers.len(), 1);
        assert_eq!(pointers[0].path, ".mcp.json");
        // The helper, for the person, the workspace and the file's client agent; no address or client id.
        let entry: serde_json::Value = serde_json::from_str(&pointers[0].content).unwrap();
        assert_eq!(
            entry["mcpServers"]["otterflo"],
            serde_json::json!({ "type": "stdio", "command": HELPER, "args": ["--user", "u1", "--workspace", "w1", "--agent", "claude-code"], "timeout": 600000 })
        );
        assert!(!pointers[0].content.contains("c1"));

        // Codex's client made too: its own file, for its own agent.
        switches.clients.insert(".codex/config.toml".into(), client("c2"));
        let planned = plan(&files, &switches, Path::new(HELPER), "u1", "w1", &[]);
        let codex = planned.iter().find(|file| file.path == ".codex/config.toml").unwrap();
        assert!(codex.content.contains("\"--agent\", \"codex\"]"));
    }

    #[cfg(unix)]
    #[test]
    fn finds_the_helper_in_the_running_app() {
        assert_eq!(mcp_helper_for(Path::new("/Applications/Otterflo.app/Contents/MacOS/otterflo-desktop")), Path::new(HELPER));
        assert_eq!(mcp_helper_for(Path::new("/Users/alex/My Apps/Otterflo.app/Contents/MacOS/Otterflo")), Path::new("/Users/alex/My Apps/Otterflo.app/Contents/Helpers/otterflo-mcp"));
        // A build folder: beside the app's binary.
        assert_eq!(mcp_helper_for(Path::new("/src/apps/desktop/src-tauri/target/debug/otterflo-desktop")), Path::new("/src/apps/desktop/src-tauri/target/debug/otterflo-mcp"));
        // The socket is beside the hook's.
        assert_eq!(otterflo_mcp::DIR, crate::hook_protocol::HOOK_DIR);
    }

    #[test]
    fn puts_a_file_back_at_most_every_five_seconds_and_stops_after_ten_in_a_minute() {
        let mut place = Place::default();
        let start = Instant::now();
        let at = |seconds: u64| start + Duration::from_secs(seconds);
        let agents = ["AGENTS.md".to_string()];
        assert_eq!(place.plan_restores(&agents, at(0)), (true, false));
        assert_eq!(place.plan_restores(&agents, at(2)), (false, false), "within 5 seconds of the last");
        for restore in 1..10 {
            assert_eq!(place.plan_restores(&agents, at(restore * 5)), (true, false), "restore {restore}");
        }
        assert_eq!(place.plan_restores(&agents, at(50)), (false, true));
        assert_eq!(place.problem.as_deref(), Some("Something keeps changing AGENTS.md on this computer."));
        assert_eq!(place.plan_restores(&agents, at(120)), (false, false), "stuck until the next rebuild");
        // Another file is still put back, and one restored now and then never gets stuck.
        let claude = [".codex/config.toml".to_string()];
        for minute in 0..20 {
            assert!(place.plan_restores(&claude, at(200 + minute * 30)).0);
        }
        assert!(!place.stuck.contains(&claude[0]));
    }

    #[test]
    fn writes_a_drives_repo_folders_only_when_they_change() {
        let dir = tempfile::tempdir().unwrap();
        assert!(write_repos(dir.path(), vec!["/Development/web".into(), "/Development/api".into()]).unwrap());
        assert!(!write_repos(dir.path(), vec!["/Development/api".into(), "/Development/web".into()]).unwrap());
        let file: ReposFile = serde_json::from_slice(&std::fs::read(dir.path().join(REPOS_FILE)).unwrap()).unwrap();
        assert_eq!(file, ReposFile { version: 1, repos: vec!["/Development/api".into(), "/Development/web".into()] });
        assert!(write_repos(dir.path(), vec![]).unwrap());
    }

    #[test]
    fn keeps_switches_in_their_file() {
        let switches = Switches {
            slug: "acme".into(),
            agents: [("claude-code".to_string(), "2026-11-28T10:00:00Z".to_string())].into(),
            clients: [(".mcp.json".to_string(), ClientRef { client_id: "c1".into(), callback_port: Some(47312), state: Some("waiting".into()), last_used: Some("2026-12-03T10:00:00Z".into()) })].into(),
            moved: vec![MovedFile { path: "AGENTS.md".into(), to: ".otterflo/your-files/AGENTS.md".into() }],
            notice: Some(upgrade::UPGRADED.into()),
            failed: BTreeMap::new(),
            local_mcp: [("/Users/alex/Otterflo/.repos/Acme/Development/web".to_string(), "otterflo".to_string())].into(),
            local_mcp_command: [("/Users/alex/Otterflo/.repos/Acme/Development/web".to_string(), vec![HELPER.to_string(), "--user".into(), "u1".into()])].into(),
            off: ["codex".to_string()].into(),
        };
        let file = SwitchFile { places: [("u1.w1".to_string(), switches.clone())].into() };
        let back: SwitchFile = serde_json::from_slice(&serde_json::to_vec(&file).unwrap()).unwrap();
        assert_eq!(back.places["u1.w1"], switches);
        // Files from before the clones' entries read as none.
        let old: Switches = serde_json::from_str(r#"{"slug":"acme","clients":{".mcp.json":{"clientId":"c1","callbackPort":47312}}}"#).unwrap();
        assert!(old.local_mcp.is_empty());
        assert!(old.local_mcp_command.is_empty());
        assert_eq!(old.clients[".mcp.json"].last_used, None);
        // Nothing recorded as turned off before 2026-12-18: every switch comes on by default.
        assert!(old.off.is_empty());
    }

    /// A drive's place with the API's files read, and Claude Code's switch as given.
    fn drive_files(dir: &Path, claude_code: bool) -> (Arc<AgentFiles>, Arc<local_mcp::Recorded>) {
        let api_url = url::Url::parse("http://api.otterflo.localhost:4300").unwrap();
        let files = AgentFiles::new(&api_url, "test", "Alex’s Mac", dir, dir, Arc::new(crate::accounts::keychain::MemoryStore::default())).unwrap();
        files.set_mcp_helper(PathBuf::from(HELPER));
        let recorded = Arc::new(local_mcp::Recorded::default());
        files.set_local_mcp(recorded.clone());
        let root = dir.join("Drives/u1.w1/generated");
        let spec = PlaceSpec { id: "u1.w1".into(), user_id: "u1".into(), workspace_id: "w1".into(), root, target: Target::Drive, source: None };
        let api_files = vec![
            file("AGENTS.md", &format!("{}\n# Acme Software\n", generated::MARKER)),
            file("CLAUDE.md", &format!("{}\n@AGENTS.md\n", generated::MARKER)),
            file(".otterflo/MAP.md", &format!("{}\n/Development\n", generated::MARKER)),
        ];
        files.places.lock().unwrap().insert("u1.w1".into(), Place { spec: Some(spec), files: api_files, ..Place::default() });
        files
            .update_switches("u1.w1", |switches| {
                switches.slug = "acme".into();
                switches.clients.insert(".mcp.json".into(), client("c1"));
                if claude_code {
                    switches.agents.insert("claude-code".into(), "2026-12-03T10:00:00Z".into());
                }
            })
            .unwrap();
        (files, recorded)
    }

    #[tokio::test]
    async fn a_drives_clones_folder_gets_the_roots_instructions_never_inside_a_clone() {
        let dir = tempfile::tempdir().unwrap();
        let (files, _) = drive_files(dir.path(), true);
        let clones = dir.path().join("Otterflo/.repos/Acme Software");
        std::fs::create_dir_all(clones.join("Development/web/.git")).unwrap();
        files.set_clone_root("u1.w1", Some(clones.clone())).await;
        for name in ["AGENTS.md", "CLAUDE.md", ".otterflo/MAP.md"] {
            assert!(clones.join(name).is_file(), "{name}");
            assert!(lock::is_locked(&clones.join(name)), "{name} is read only");
        }
        assert!(!clones.join(".mcp.json").exists(), "the clones get Claude Code's entry instead of a pointer file");
        assert_eq!(std::fs::read_dir(clones.join("Development/web")).unwrap().count(), 1, "nothing inside a clone but its own .git");

        // Something deletes one: the next check puts it back.
        lock::unlock(&clones.join("AGENTS.md")).unwrap();
        std::fs::remove_file(clones.join("AGENTS.md")).unwrap();
        files.places.lock().unwrap().get_mut("u1.w1").unwrap().built = Some(Instant::now());
        files.check("u1.w1").await;
        assert!(clones.join("AGENTS.md").is_file(), "put back");

        // The drive renamed: its folder moved with its files; nothing is left behind or written twice.
        let renamed = dir.path().join("Otterflo/.repos/Acme");
        std::fs::rename(&clones, &renamed).unwrap();
        files.set_clone_root("u1.w1", Some(renamed.clone())).await;
        assert!(renamed.join("AGENTS.md").is_file());
        assert!(!clones.exists());

        // The drive removed: the files go, the clone stays.
        files.forget("u1.w1");
        assert!(!renamed.join("AGENTS.md").exists());
        assert!(!renamed.join(".otterflo-sync/generated.json").exists());
        assert!(renamed.join("Development/web/.git").is_dir());
    }

    #[tokio::test]
    async fn each_clone_gets_claude_codes_entry_while_its_switch_is_on() {
        let dir = tempfile::tempdir().unwrap();
        let (files, recorded) = drive_files(dir.path(), true);
        let web = dir.path().join("Otterflo/.repos/Acme/Development/web");
        let api = dir.path().join("Otterflo/.repos/Acme/Development/api");
        std::fs::create_dir_all(&web).unwrap();
        std::fs::create_dir_all(&api).unwrap();
        let calls = || recorded.calls.lock().unwrap().clone();
        let entry = format!("otterflo {HELPER} --user u1 --workspace w1 --agent claude-code");

        files.set_clone_folders("u1.w1", vec![web.clone(), api.clone()]).await;
        assert_eq!(calls(), [format!("add {} {entry}", web.display()), format!("add {} {entry}", api.display())]);
        files.set_clone_folders("u1.w1", vec![web.clone(), api.clone()]).await;
        assert_eq!(calls().len(), 2, "added once");

        // A repo unmounted: its clone stays, its entry goes.
        files.set_clone_folders("u1.w1", vec![web.clone()]).await;
        assert_eq!(calls().last().unwrap(), &format!("remove {} otterflo", api.display()));
        assert_eq!(files.switches_of("u1.w1").local_mcp.keys().cloned().collect::<Vec<_>>(), [web.display().to_string()]);

        // The switch turned off: every entry goes; on again: back.
        files
            .update_switches("u1.w1", |switches| {
                switches.agents.remove("claude-code");
            })
            .unwrap();
        files.sync_local_mcp("u1.w1").await;
        assert_eq!(calls().last().unwrap(), &format!("remove {} otterflo", web.display()));
        assert!(files.switches_of("u1.w1").local_mcp.is_empty());
        files
            .update_switches("u1.w1", |switches| {
                switches.agents.insert("claude-code".into(), "2026-12-03T11:00:00Z".into());
            })
            .unwrap();
        files.sync_local_mcp("u1.w1").await;
        assert_eq!(calls().last().unwrap(), &format!("add {} {entry}", web.display()));

        // The drive removed: its entries go too.
        files.forget("u1.w1");
        for _ in 0..50 {
            if calls().last().is_some_and(|call| call.starts_with("remove")) {
                break;
            }
            tokio::task::yield_now().await;
        }
        assert_eq!(calls().last().unwrap(), &format!("remove {} otterflo", web.display()));
    }

    #[tokio::test]
    async fn an_entry_of_the_older_form_is_replaced_once() {
        let dir = tempfile::tempdir().unwrap();
        let (files, recorded) = drive_files(dir.path(), true);
        let web = dir.path().join("Otterflo/.repos/Acme/Development/web");
        std::fs::create_dir_all(&web).unwrap();
        // Recorded before the helper: a name and no command (`--transport http <url>`).
        files.update_switches("u1.w1", |switches| switches.local_mcp = [(web.display().to_string(), "otterflo".to_string())].into()).unwrap();
        let calls = || recorded.calls.lock().unwrap().clone();

        files.set_clone_folders("u1.w1", vec![web.clone()]).await;
        let entry = format!("otterflo {HELPER} --user u1 --workspace w1 --agent claude-code");
        assert_eq!(calls(), [format!("remove {} otterflo", web.display()), format!("add {} {entry}", web.display())]);
        assert_eq!(files.switches_of("u1.w1").local_mcp_command[&web.display().to_string()][0], HELPER);
        files.set_clone_folders("u1.w1", vec![web.clone()]).await;
        assert_eq!(calls().len(), 2, "once");

        // The app moved: the entry follows its helper.
        files.set_mcp_helper(PathBuf::from("/Users/alex/Applications/Otterflo.app/Contents/Helpers/otterflo-mcp"));
        files.set_clone_folders("u1.w1", vec![web.clone()]).await;
        assert_eq!(calls().len(), 4);
        assert!(calls()[3].contains("/Users/alex/Applications/Otterflo.app/Contents/Helpers/otterflo-mcp --user u1"));
    }

    /// Tokens from a fake of the API's token route: `t<n>`, counting the calls.
    #[derive(Default)]
    struct FakeTokens {
        calls: Mutex<Vec<String>>,
        lasts: std::sync::atomic::AtomicU64,
        answer: Mutex<Option<ApiError>>,
    }

    #[async_trait::async_trait]
    impl TokenSource for FakeTokens {
        async fn token(&self, session: &str, workspace_id: &str, client_id: &str) -> Result<IssuedToken, ApiError> {
            let mut calls = self.calls.lock().unwrap();
            calls.push(format!("{session} {workspace_id} {client_id}"));
            if let Some(error) = self.answer.lock().unwrap().take() {
                return Err(error);
            }
            let lasts = match self.lasts.load(Ordering::SeqCst) {
                0 => 600,
                lasts => lasts,
            };
            Ok(IssuedToken { access_token: format!("t{}", calls.len()), expires_at: otterflo_mcp::now_secs() + lasts })
        }
    }

    fn ask(agent: &str) -> TokenRequest {
        TokenRequest { v: 1, user_id: "u1".into(), workspace_id: "w1".into(), agent: agent.into(), cwd: "/Users/alex/Otterflo/Acme".into(), refresh: false, local: None }
    }

    /// A drive's place, signed in, with Claude Code's switch as given and the tokens from a fake.
    fn token_place(dir: &Path, claude_code: bool) -> (Arc<AgentFiles>, Arc<FakeTokens>) {
        let (files, _) = drive_files(dir, claude_code);
        files.secrets.set("u1", "Alex Morgan", "session-1").unwrap();
        let tokens = Arc::new(FakeTokens::default());
        files.set_token_source(tokens.clone());
        (files, tokens)
    }

    #[tokio::test]
    async fn gives_a_token_only_to_a_connected_agent() {
        let dir = tempfile::tempdir().unwrap();

        // Signed out.
        let (files, _) = drive_files(dir.path(), true);
        let answer = files.mcp_token(&ask("claude-code"), Some("Acme")).await;
        assert_eq!((answer.code.as_deref(), answer.message.as_deref()), (Some("signed_out"), Some(otterflo_mcp::SIGNED_OUT_MESSAGE)));

        // Signed in, switch off.
        let dir = tempfile::tempdir().unwrap();
        let (files, tokens) = token_place(dir.path(), false);
        let answer = files.mcp_token(&ask("claude-code"), Some("Acme")).await;
        assert!(!answer.ok);
        assert_eq!(answer.code.as_deref(), Some("not_connected"));
        assert_eq!(answer.message.as_deref(), Some("Claude Code isn't connected to Acme in Otterflo. Turn it on in Settings › This computer › Agents."));

        // Claude Code on: Codex still isn't, nor another workspace or person.
        files.update_switches("u1.w1", |switches| { switches.agents.insert("claude-code".into(), "2026-12-03T10:00:00Z".into()); }).unwrap();
        let answer = files.mcp_token(&ask("codex"), None).await;
        assert_eq!(answer.message.as_deref(), Some("Codex isn't connected to this workspace in Otterflo. Turn it on in Settings › This computer › Agents."));
        assert!(!files.mcp_token(&TokenRequest { workspace_id: "w2".into(), ..ask("claude-code") }, None).await.ok);
        let other = files.mcp_token(&TokenRequest { user_id: "u2".into(), ..ask("claude-code") }, None).await;
        assert_eq!(other.code.as_deref(), Some("signed_out"));
        assert!(tokens.calls.lock().unwrap().is_empty(), "no token asked for any of them");

        // The good answer: the workspace's address and the client's token.
        let answer = files.mcp_token(&ask("claude-code"), Some("Acme")).await;
        assert!(answer.ok);
        assert_eq!(answer.url.as_deref(), Some("http://api.otterflo.localhost:4300/mcp/w/w1"));
        assert_eq!(answer.access_token.as_deref(), Some("t1"));
        assert_eq!(tokens.calls.lock().unwrap().clone(), ["session-1 w1 c1"]);

        // VS Code's switch alone serves the same file's client.
        files.update_switches("u1.w1", |switches| {
            switches.agents.remove("claude-code");
            switches.agents.insert("github-copilot".into(), "2026-12-03T10:00:00Z".into());
        })
        .unwrap();
        assert!(files.mcp_token(&ask("claude-code"), None).await.ok);
    }

    #[tokio::test]
    async fn keeps_each_clients_token_until_a_minute_before_it_ends() {
        let dir = tempfile::tempdir().unwrap();
        let (files, tokens) = token_place(dir.path(), true);
        let first = files.mcp_token(&ask("claude-code"), None).await;
        let again = files.mcp_token(&ask("claude-code"), None).await;
        assert_eq!((first.access_token.as_deref(), again.access_token.as_deref()), (Some("t1"), Some("t1")));
        assert_eq!(tokens.calls.lock().unwrap().len(), 1, "kept");

        // Refused by the server: a new one.
        let refreshed = files.mcp_token(&TokenRequest { refresh: true, ..ask("claude-code") }, None).await;
        assert_eq!(refreshed.access_token.as_deref(), Some("t2"));
        assert_eq!(files.mcp_token(&ask("claude-code"), None).await.access_token.as_deref(), Some("t2"));

        // One that ends within the minute is never kept.
        tokens.lasts.store(30, Ordering::SeqCst);
        files.tokens.lock().unwrap().clear();
        assert_eq!(files.mcp_token(&ask("claude-code"), None).await.access_token.as_deref(), Some("t3"));
        assert_eq!(files.mcp_token(&ask("claude-code"), None).await.access_token.as_deref(), Some("t4"));

        // The card says it was used.
        let view = files.agents("u1", "w1").await;
        let row = view.agents.iter().find(|row| row.id == "claude-code").unwrap();
        assert_eq!(row.state, "signedIn");
        assert!(row.last_used_at.is_some());
    }

    #[tokio::test]
    async fn says_why_when_the_api_turns_the_token_down() {
        let dir = tempfile::tempdir().unwrap();
        let (files, tokens) = token_place(dir.path(), true);
        *tokens.answer.lock().unwrap() = Some(ApiError::Unauthorized);
        assert_eq!(files.mcp_token(&ask("claude-code"), None).await.code.as_deref(), Some("signed_out"));
        *tokens.answer.lock().unwrap() = Some(ApiError::Status { status: 404, code: "not_found".into(), message: "No such client.".into() });
        assert_eq!(files.mcp_token(&ask("claude-code"), Some("Acme")).await.code.as_deref(), Some("not_connected"));
        *tokens.answer.lock().unwrap() = Some(ApiError::Network("timed out".into()));
        let failed = files.mcp_token(&ask("claude-code"), None).await;
        assert_eq!(failed.code.as_deref(), Some("failed"));
        assert_eq!(failed.message.as_deref(), Some("Otterflo couldn't give Claude Code access: can't reach Otterflo: timed out"));
        // The card shows it waiting: no token went out.
        let view = files.agents("u1", "w1").await;
        assert_eq!(view.agents.iter().find(|row| row.id == "claude-code").unwrap().state, "waiting");
    }

    /// A workspace folder's place with the API's files and Fernway's Launch email read, its
    /// template synced in the folder.
    fn folder_with_skills(dir: &Path) -> (Arc<AgentFiles>, PathBuf) {
        let api_url = url::Url::parse("http://api.otterflo.localhost:4300").unwrap();
        let files = AgentFiles::new(&api_url, "test", "Alex’s Mac", dir, dir, Arc::new(crate::accounts::keychain::MemoryStore::default())).unwrap();
        files.set_mcp_helper(PathBuf::from(HELPER));
        let root = dir.join("Acme Studio");
        std::fs::create_dir_all(root.join("Fernway/Skills/Launch email")).unwrap();
        std::fs::create_dir_all(root.join(".otterflo-sync")).unwrap();
        std::fs::write(root.join("Fernway/Skills/Launch email/template.md"), "Hi {name},\n").unwrap();
        let spec = PlaceSpec { id: "u1.w1".into(), user_id: "u1".into(), workspace_id: "w1".into(), root: root.clone(), target: Target::Folder, source: Some(root.clone()) };
        let launch = ApiSkill {
            id: "s1".into(),
            name: "launch-email".into(),
            title: "Launch email".into(),
            scope: "team".into(),
            path: "/Fernway/Skills/Launch email".into(),
            workspace: false,
            skill_md: "---\nname: launch-email\ndescription: Use this when writing a launch email.\n---\n".into(),
            files: vec![client::ApiSkillFile { path: "template.md".into(), size: Some(11), content: None }],
        };
        let place = Place {
            spec: Some(spec),
            files: vec![file("AGENTS.md", &format!("{}\n# Acme Studio\n", generated::MARKER)), file("CLAUDE.md", &format!("{}\n@AGENTS.md\n", generated::MARKER))],
            skills: Some(Arc::new(vec![launch])),
            ..Place::default()
        };
        files.places.lock().unwrap().insert("u1.w1".into(), place);
        (files, root)
    }

    #[tokio::test]
    async fn a_folders_skills_are_copied_put_back_and_follow_its_synced_files() {
        let dir = tempfile::tempdir().unwrap();
        let (files, root) = folder_with_skills(dir.path());
        std::fs::create_dir_all(root.join(".claude/skills/launch-email")).unwrap();
        std::fs::write(root.join(".claude/skills/launch-email/SKILL.md"), "my own\n").unwrap();
        let spec = files.spec("u1.w1").unwrap();
        files.write("u1.w1", &spec).await.unwrap();
        let copy = root.join(".claude/skills/launch-email/template.md");
        assert_eq!(std::fs::read_to_string(&copy).unwrap(), "Hi {name},\n");
        assert!(lock::is_locked(&copy));
        assert!(root.join(".agents/skills/launch-email/SKILL.md").is_file());
        assert!(root.join("AGENTS.md").is_file());

        // The person's own skill of that name was moved aside, and the card says so.
        let view = files.agents("u1", "w1").await;
        let moved = view.moved.iter().find(|moved| moved.path == ".claude/skills/launch-email").unwrap();
        assert_eq!(moved.message, "Otterflo keeps a copy of a skill at .claude/skills/launch-email now. Yours is kept in .otterflo/your-files/.claude/skills/launch-email.");
        assert!(!moved.instructions);

        // Deleted: the next check puts it back.
        lock::unlock(&copy).unwrap();
        std::fs::remove_file(&copy).unwrap();
        files.places.lock().unwrap().get_mut("u1.w1").unwrap().built = Some(Instant::now());
        files.check("u1.w1").await;
        assert_eq!(std::fs::read_to_string(&copy).unwrap(), "Hi {name},\n");

        // The mirror downloads a new template: the copies follow. Another folder's files don't count.
        std::fs::write(root.join("Fernway/Skills/Launch email/template.md"), "Hello {name},\n").unwrap();
        files.synced("u1.w1", &["/Studio/notes.md".into()]);
        assert!(!files.places.lock().unwrap()["u1.w1"].recopy);
        files.synced("u1.w1", &["/fernway/skills/launch email/template.md".into()]);
        let agents_copy = root.join(".agents/skills/launch-email/template.md");
        let copied = || [&copy, &agents_copy].iter().all(|path| std::fs::read_to_string(path).is_ok_and(|text| text == "Hello {name},\n"));
        for _ in 0..500 {
            if copied() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert!(copied(), "both copies follow the synced file");

        // Only where its files come from changed: the place keeps what it read.
        let moved_source = PlaceSpec { source: Some(dir.path().join("elsewhere")), ..spec.clone() };
        files.register(moved_source.clone());
        assert_eq!(files.spec("u1.w1"), Some(moved_source));
        assert!(files.places.lock().unwrap()["u1.w1"].skills.is_some());

        // Without skills from the API (from before them), a changed copy is left as it is; the
        // other files are still put back.
        files.places.lock().unwrap().get_mut("u1.w1").unwrap().skills = None;
        lock::unlock(&copy).unwrap();
        std::fs::write(&copy, "edited").unwrap();
        lock::unlock(&root.join("AGENTS.md")).unwrap();
        files.places.lock().unwrap().get_mut("u1.w1").unwrap().built = Some(Instant::now());
        files.check("u1.w1").await;
        assert_eq!(std::fs::read_to_string(&copy).unwrap(), "edited");
        assert!(lock::is_locked(&root.join("AGENTS.md")));

        // The folder turned off: every copy goes; the synced skill stays.
        files.forget("u1.w1");
        assert!(!root.join(".claude/skills").exists());
        assert!(!root.join(".agents").exists());
        assert!(root.join("Fernway/Skills/Launch email/template.md").is_file());
        assert!(root.join(".otterflo/your-files/.claude/skills/launch-email/SKILL.md").is_file());
    }

    #[tokio::test]
    async fn clones_get_no_entry_while_claude_code_is_off() {
        let dir = tempfile::tempdir().unwrap();
        let (files, recorded) = drive_files(dir.path(), false);
        let web = dir.path().join("web");
        std::fs::create_dir_all(&web).unwrap();
        files.set_clone_folders("u1.w1", vec![web]).await;
        assert!(recorded.calls.lock().unwrap().is_empty());
    }

    // --- on by default (contracts/agents-anywhere.md, "Connect, per agent", changed 2026-12-18) ---

    /// A stand-in for the API's agent-files routes on localhost: two files for any workspace, a
    /// client `<workspace>-<agent>` for each `POST …/agent-clients` (`503` for the workspaces in
    /// `down`), `204` for a `DELETE`, no repo folders (`503`). It keeps the client calls, as
    /// "POST w1 claude-code" and "DELETE w1 w1-codex".
    #[derive(Default)]
    struct StandIn {
        calls: Mutex<Vec<String>>,
        down: Mutex<HashSet<String>>,
    }

    impl StandIn {
        fn calls(&self) -> Vec<String> {
            self.calls.lock().unwrap().clone()
        }

        fn answer(&self, method: &str, path: &str, body: &str) -> (u16, String) {
            let path = path.split('?').next().unwrap_or_default();
            let parts: Vec<&str> = path.trim_matches('/').split('/').collect();
            match (method, parts.as_slice()) {
                ("GET", ["v1", "workspaces", ws, "agent-files"]) => {
                    let files = serde_json::json!({
                        "generation": 1,
                        "files": [
                            { "path": "AGENTS.md", "content": format!("{}\n# {ws}\n", generated::MARKER) },
                            { "path": "CLAUDE.md", "content": format!("{}\n@AGENTS.md\n", generated::MARKER) },
                        ],
                    });
                    (200, files.to_string())
                }
                ("POST", ["v1", "workspaces", ws, "agent-clients"]) => {
                    let asked: serde_json::Value = serde_json::from_str(body).unwrap_or_default();
                    let agent = asked["agent"].as_str().unwrap_or_default().to_string();
                    self.calls.lock().unwrap().push(format!("POST {ws} {agent}"));
                    if self.down.lock().unwrap().contains(*ws) {
                        return (503, r#"{"error":{"code":"unavailable","message":"Otterflo is down for a moment."}}"#.into());
                    }
                    (201, serde_json::json!({ "clientId": format!("{ws}-{agent}"), "agent": agent, "device": asked["device"], "callbackPort": null, "state": "waiting" }).to_string())
                }
                ("DELETE", ["v1", "workspaces", ws, "agent-clients", id]) => {
                    self.calls.lock().unwrap().push(format!("DELETE {ws} {id}"));
                    (204, String::new())
                }
                _ => (503, r#"{"error":{"code":"unavailable","message":"Not here."}}"#.into()),
            }
        }
    }

    async fn stand_in() -> (url::Url, Arc<StandIn>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = url::Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
        let api = Arc::new(StandIn::default());
        let serving = api.clone();
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let api = serving.clone();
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
                                .find_map(|line| line.to_lowercase().strip_prefix("content-length:").map(|value| value.trim().parse::<usize>().unwrap_or(0)))
                                .unwrap_or(0);
                            if body.len() >= length {
                                break (head.to_string(), body.to_string());
                            }
                        }
                    };
                    let mut first = head.lines().next().unwrap_or_default().split(' ');
                    let (method, path) = (first.next().unwrap_or_default(), first.next().unwrap_or_default());
                    let (status, answer) = api.answer(method, path, &body);
                    let _ = socket
                        .write_all(format!("HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{answer}", answer.len()).as_bytes())
                        .await;
                });
            }
        });
        (url, api)
    }

    /// The app on a Mac, its data in `<dir>/data`, against the stand-in: Alex (u1) and Sam (u2)
    /// signed in, the CLIs in `found` found, the clones' Claude Code entries recorded. Made again
    /// on the same folder, it is the app's next start.
    fn mac(dir: &Path, api: &url::Url, found: &[&str]) -> (Arc<AgentFiles>, Arc<local_mcp::Recorded>) {
        let secrets = Arc::new(crate::accounts::keychain::MemoryStore::default());
        secrets.set("u1", "Alex Morgan", "session-1").unwrap();
        secrets.set("u2", "Sam Taylor", "session-2").unwrap();
        let files = AgentFiles::new(api, "test", "Alex’s Mac", dir, &dir.join("data"), secrets).unwrap();
        files.set_mcp_helper(PathBuf::from(HELPER));
        files.set_found(found);
        let recorded = Arc::new(local_mcp::Recorded::default());
        files.set_local_mcp(recorded.clone());
        (files, recorded)
    }

    /// A workspace's folder (`~/Otterflo <workspace>`) or drive (its staging folder) kept by the app.
    fn add_place(files: &AgentFiles, dir: &Path, user_id: &str, workspace_id: &str, target: Target) -> PathBuf {
        let id = format!("{user_id}.{workspace_id}");
        let root = match target {
            Target::Folder => dir.join(format!("Otterflo {workspace_id}")),
            Target::Drive => dir.join(format!("Drives/{id}/generated")),
        };
        std::fs::create_dir_all(&root).unwrap();
        let spec = PlaceSpec { id: id.clone(), user_id: user_id.into(), workspace_id: workspace_id.into(), root: root.clone(), target, source: None };
        files.places.lock().unwrap().insert(id, Place { spec: Some(spec), ..Place::default() });
        root
    }

    fn slugs(ids: &[&str]) -> HashMap<String, String> {
        ids.iter().map(|id| (id.to_string(), format!("acme-{}", id.rsplit('.').next().unwrap()))).collect()
    }

    async fn row(files: &AgentFiles, user_id: &str, workspace_id: &str, agent: &str) -> AgentRow {
        files.agents(user_id, workspace_id).await.agents.into_iter().find(|row| row.id == agent).unwrap()
    }

    #[tokio::test]
    async fn a_new_mac_gets_claude_codes_file_in_its_first_workspace_with_no_click() {
        let dir = tempfile::tempdir().unwrap();
        let (api_url, api) = stand_in().await;
        // No agent's CLI found on this Mac, nothing ever turned on.
        let (files, _) = mac(dir.path(), &api_url, &[]);
        let root = add_place(&files, dir.path(), "u1", "w1", Target::Folder);

        assert!(files.connect_by_default(&slugs(&["u1.w1"])).await);
        assert_eq!(api.calls(), ["POST w1 claude-code"]);
        let pointer = std::fs::read_to_string(root.join(".mcp.json")).unwrap();
        assert!(pointer.contains(HELPER) && pointer.contains("\"w1\"") && pointer.contains("\"claude-code\""), "{pointer}");
        assert!(lock::is_locked(&root.join(".mcp.json")));
        assert!(root.join("AGENTS.md").is_file());
        let claude = row(&files, "u1", "w1", "claude-code").await;
        assert_eq!((claude.on, claude.state), (true, "waiting"));
        // An agent not found here stays off, and the next pass asks for nothing more.
        assert!(!row(&files, "u1", "w1", "codex").await.on);
        assert!(!files.connect_by_default(&slugs(&["u1.w1"])).await);
        assert_eq!(api.calls().len(), 1);
    }

    #[tokio::test]
    async fn agents_found_here_come_on_and_one_found_later_at_the_next_look() {
        let dir = tempfile::tempdir().unwrap();
        let (api_url, api) = stand_in().await;
        let (files, _) = mac(dir.path(), &api_url, &["codex", "github-copilot"]);
        let root = add_place(&files, dir.path(), "u1", "w1", Target::Folder);

        assert!(files.connect_by_default(&slugs(&["u1.w1"])).await);
        // VS Code reads Claude Code's .mcp.json: one client for the file.
        assert_eq!(api.calls(), ["POST w1 claude-code", "POST w1 codex"]);
        assert_eq!(files.switches_of("u1.w1").agents.keys().cloned().collect::<Vec<_>>(), ["claude-code", "codex", "github-copilot"]);
        assert!(root.join(".codex/config.toml").is_file());
        assert!(!root.join(".cursor").exists());

        // Cursor installed since: the next look turns it on, and only it.
        files.set_found(&["codex", "github-copilot", "cursor"]);
        assert!(files.connect_by_default(&slugs(&["u1.w1"])).await);
        assert_eq!(api.calls().last().unwrap(), "POST w1 cursor");
        assert_eq!(api.calls().len(), 3);
        assert!(lock::is_locked(&root.join(".cursor/mcp.json")));
    }

    #[tokio::test]
    async fn a_switch_a_person_turns_off_stays_off() {
        let dir = tempfile::tempdir().unwrap();
        let (api_url, api) = stand_in().await;
        let (files, _) = mac(dir.path(), &api_url, &["codex"]);
        let root = add_place(&files, dir.path(), "u1", "w1", Target::Folder);
        files.connect_by_default(&slugs(&["u1.w1"])).await;
        assert!(root.join(".codex/config.toml").is_file());

        files.set_agent("u1", "w1", "acme-w1", "codex", false).await.unwrap();
        files.set_agent("u1", "w1", "acme-w1", "claude-code", false).await.unwrap();
        assert!(!root.join(".codex").exists());
        assert!(!root.join(".mcp.json").exists());
        assert_eq!(api.calls()[2..], ["DELETE w1 w1-codex", "DELETE w1 w1-claude-code"]);
        assert_eq!(files.switches_of("u1.w1").off.iter().cloned().collect::<Vec<_>>(), ["claude-code", "codex"]);
        assert!(!files.connect_by_default(&slugs(&["u1.w1"])).await, "not in this run");

        // The next start: still off.
        let (files, _) = mac(dir.path(), &api_url, &["codex"]);
        add_place(&files, dir.path(), "u1", "w1", Target::Folder);
        assert!(!files.connect_by_default(&slugs(&["u1.w1"])).await);
        assert!(!root.join(".mcp.json").exists());

        // The folder turned off and on again: still off.
        files.forget("u1.w1");
        add_place(&files, dir.path(), "u1", "w1", Target::Folder);
        assert!(!files.connect_by_default(&slugs(&["u1.w1"])).await);
        assert_eq!(api.calls().len(), 4, "no client asked for since");

        // On again by hand: no longer recorded as off.
        files.set_agent("u1", "w1", "acme-w1", "claude-code", true).await.unwrap();
        assert!(root.join(".mcp.json").is_file());
        assert_eq!(files.switches_of("u1.w1").off.iter().cloned().collect::<Vec<_>>(), ["codex"]);
    }

    #[tokio::test]
    async fn the_first_start_after_the_update_turns_the_defaults_on_in_every_place_already_here() {
        let dir = tempfile::tempdir().unwrap();
        let (api_url, api) = stand_in().await;
        // As 0.26.0 left it: Claude Code on in the first workspace's folder only (the upgraded
        // key connection), nothing in the second, nor in Sam's drive.
        let (before, _) = mac(dir.path(), &api_url, &[]);
        before
            .update_switches("u1.w1", |switches| {
                switches.slug = "acme-w1".into();
                switches.agents.insert("claude-code".into(), "2026-12-14T10:00:00Z".into());
                switches.clients.insert(".mcp.json".into(), client("c1"));
                switches.notice = Some(upgrade::UPGRADED.into());
            })
            .unwrap();

        let (files, recorded) = mac(dir.path(), &api_url, &[]);
        add_place(&files, dir.path(), "u1", "w1", Target::Folder);
        let second = add_place(&files, dir.path(), "u1", "w2", Target::Folder);
        let drive = add_place(&files, dir.path(), "u2", "w3", Target::Drive);
        let web = dir.path().join("Otterflo/.repos/w3/Development/web");
        std::fs::create_dir_all(&web).unwrap();
        files.set_clone_folders("u2.w3", vec![web.clone()]).await;
        assert!(recorded.calls.lock().unwrap().is_empty(), "no entry while the switch is off");

        assert!(files.connect_by_default(&slugs(&["u1.w1", "u1.w2", "u2.w3"])).await);
        assert_eq!(api.calls(), ["POST w2 claude-code", "POST w3 claude-code"], "the first workspace keeps its client");
        assert!(second.join(".mcp.json").is_file());
        assert!(drive.join(".mcp.json").is_file());
        // The drive's clone gets Claude Code's entry, as a click gives it.
        assert_eq!(recorded.calls.lock().unwrap().clone(), [format!("add {} otterflo {HELPER} --user u2 --workspace w3 --agent claude-code", web.display())]);
        assert!(files.claude_code_since("u2.w3").is_some());
        assert_eq!(files.switches_of("u1.w1").clients[".mcp.json"].client_id, "c1");

        // The start after: nothing more to do.
        let (files, _) = mac(dir.path(), &api_url, &[]);
        for (user_id, workspace_id, target) in [("u1", "w1", Target::Folder), ("u1", "w2", Target::Folder), ("u2", "w3", Target::Drive)] {
            add_place(&files, dir.path(), user_id, workspace_id, target);
        }
        assert!(!files.connect_by_default(&slugs(&["u1.w1", "u1.w2", "u2.w3"])).await);
        assert_eq!(api.calls().len(), 2);
    }

    #[tokio::test]
    async fn a_client_that_cant_be_made_leaves_that_switch_failed_and_the_rest_go_on() {
        let dir = tempfile::tempdir().unwrap();
        let (api_url, api) = stand_in().await;
        api.down.lock().unwrap().insert("w2".into());
        let (files, _) = mac(dir.path(), &api_url, &[]);
        let roots: Vec<PathBuf> = ["w1", "w2", "w3"].iter().map(|ws| add_place(&files, dir.path(), "u1", ws, Target::Folder)).collect();
        let all = slugs(&["u1.w1", "u1.w2", "u1.w3"]);

        assert!(files.connect_by_default(&all).await);
        assert!(roots[0].join(".mcp.json").is_file());
        assert!(!roots[1].join(".mcp.json").exists());
        assert!(roots[2].join(".mcp.json").is_file());
        let failed = row(&files, "u1", "w2", "claude-code").await;
        assert_eq!((failed.on, failed.state), (false, "failed"));
        assert!(failed.message.unwrap().starts_with("The connection couldn't be set up: Otterflo is down for a moment."));
        // Not again in this run.
        assert!(!files.connect_by_default(&all).await);
        assert_eq!(api.calls().len(), 3);

        // The next start, with the API back: tried again, and only it.
        api.down.lock().unwrap().clear();
        let (files, _) = mac(dir.path(), &api_url, &[]);
        for ws in ["w1", "w2", "w3"] {
            add_place(&files, dir.path(), "u1", ws, Target::Folder);
        }
        assert!(files.connect_by_default(&all).await);
        assert_eq!(api.calls()[3..], ["POST w2 claude-code"]);
        assert!(roots[1].join(".mcp.json").is_file());
        let back = row(&files, "u1", "w2", "claude-code").await;
        assert_eq!((back.on, back.state, back.message), (true, "waiting", None));
    }

    #[tokio::test]
    async fn a_persons_own_pointer_file_keeps_that_switch_off_until_they_turn_it_on() {
        let dir = tempfile::tempdir().unwrap();
        let (api_url, api) = stand_in().await;
        let (files, _) = mac(dir.path(), &api_url, &["codex", "github-copilot"]);
        let root = add_place(&files, dir.path(), "u1", "w1", Target::Folder);
        let mine = r#"{"mcpServers":{"notes":{"type":"http","url":"https://mcp.acme.example/mcp"}}}"#;
        std::fs::write(root.join(".mcp.json"), mine).unwrap();

        // Their .mcp.json stays where it is, as it is: Claude Code and VS Code, which read it, stay
        // off, and nothing says they were turned off. Codex, with no file of theirs, comes on.
        assert!(files.connect_by_default(&slugs(&["u1.w1"])).await);
        assert_eq!(api.calls(), ["POST w1 codex"]);
        assert_eq!(std::fs::read_to_string(root.join(".mcp.json")).unwrap(), mine);
        assert!(!lock::is_locked(&root.join(".mcp.json")));
        assert!(!root.join(".otterflo/your-files").exists());
        let switches = files.switches_of("u1.w1");
        assert!(switches.off.is_empty());
        assert!(!switches.agents.contains_key("claude-code") && !switches.agents.contains_key("github-copilot"));
        let claude = row(&files, "u1", "w1", "claude-code").await;
        assert_eq!((claude.on, claude.state, claude.message), (false, "off", None));
        assert!(files.agents("u1", "w1").await.moved.is_empty());
        // Not on a later pass either.
        files.tried.lock().unwrap().clear();
        assert!(!files.connect_by_default(&slugs(&["u1.w1"])).await);
        assert_eq!(api.calls().len(), 1);

        // They turn Claude Code on: theirs is moved aside, as a click does today.
        files.set_agent("u1", "w1", "acme-w1", "claude-code", true).await.unwrap();
        assert!(std::fs::read_to_string(root.join(".mcp.json")).unwrap().contains(HELPER));
        assert_eq!(std::fs::read_to_string(root.join(".otterflo/your-files/.mcp.json")).unwrap(), mine);
        let view = files.agents("u1", "w1").await;
        let moved = view.moved.iter().find(|moved| moved.path == ".mcp.json").unwrap();
        assert!(moved.message.contains("Your .mcp.json is kept in .otterflo/your-files"), "{}", moved.message);
    }

    #[tokio::test]
    async fn waits_for_an_account_it_has_no_slug_or_session_for() {
        let dir = tempfile::tempdir().unwrap();
        let (api_url, api) = stand_in().await;
        let (files, _) = mac(dir.path(), &api_url, &[]);
        add_place(&files, dir.path(), "u1", "w1", Target::Folder);
        add_place(&files, dir.path(), "u3", "w9", Target::Drive);
        // No slug for w1 yet; u3 has no session on this Mac.
        assert!(!files.connect_by_default(&slugs(&["u3.w9"])).await);
        assert!(api.calls().is_empty());
        assert!(files.connect_by_default(&slugs(&["u1.w1", "u3.w9"])).await);
        assert_eq!(api.calls(), ["POST w1 claude-code"]);
    }

    #[tokio::test]
    async fn the_roots_agents_and_claude_files_are_hidden_but_not_the_clones_copies() {
        let dir = tempfile::tempdir().unwrap();
        let on_a_mac = cfg!(target_os = "macos");
        let (api_url, _) = stand_in().await;
        let (files, _) = mac(dir.path(), &api_url, &[]);
        let root = add_place(&files, dir.path(), "u1", "w1", Target::Folder);
        files.connect_by_default(&slugs(&["u1.w1"])).await;
        for name in ["AGENTS.md", "CLAUDE.md"] {
            assert_eq!(lock::is_hidden(&root.join(name)), on_a_mac, "{name}");
            assert!(lock::is_locked(&root.join(name)), "{name}");
        }
        assert!(!lock::is_hidden(&root.join(".mcp.json")), "dot-named already");

        // Shown by someone: the next check hides it again.
        lock::set_hidden(&root.join("CLAUDE.md"), false).unwrap();
        files.check("u1.w1").await;
        assert_eq!(lock::is_hidden(&root.join("CLAUDE.md")), on_a_mac);

        // The folder turned off: the files go.
        files.forget("u1.w1");
        assert!(!root.join("AGENTS.md").exists() && !root.join("CLAUDE.md").exists());

        // A drive: its root's are hidden (the record tells its extension), its clones' copies aren't.
        let dir = tempfile::tempdir().unwrap();
        let (files, _) = drive_files(dir.path(), true);
        let spec = files.spec("u1.w1").unwrap();
        files.write("u1.w1", &spec).await.unwrap();
        assert_eq!(generated::Record::load(&spec.root).files["AGENTS.md"].hidden, on_a_mac);
        assert!(!generated::Record::load(&spec.root).files[".otterflo/MAP.md"].hidden);
        let clones = dir.path().join("Otterflo/.repos/Acme");
        std::fs::create_dir_all(&clones).unwrap();
        files.set_clone_root("u1.w1", Some(clones.clone())).await;
        assert!(lock::is_locked(&clones.join("AGENTS.md")));
        assert!(!lock::is_hidden(&clones.join("AGENTS.md")));
        assert!(!lock::is_hidden(&clones.join("CLAUDE.md")));
    }
}
