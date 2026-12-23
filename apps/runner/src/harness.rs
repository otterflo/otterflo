//! The harness interface (contracts/agent-runs.md, "Agent kinds") and what every harness does
//! around its agent: make the sandbox, copy the run's folder in, run the agent, save the changed
//! files back and remove the sandbox. The runner enforces budgets itself, so a harness keeps
//! none.

use crate::api::SharedWrites;
use crate::protocol::Decision;
use crate::rules::Rules;
use crate::sandbox::{CreateOptions, Sandbox, SandboxNetwork, SandboxProvider};
use crate::sessions::{self, Lease, SessionSpec};
use crate::storage::{StorageClient, Tokens};
use crate::workspace::{self, SaveBackError, SaveResult, Snapshot};
use async_trait::async_trait;
use futures::future::BoxFuture;
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};
use std::sync::Arc;
use tokio_util::sync::CancellationToken;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HarnessModel {
    pub provider: String,
    pub id: String,
    pub api_key: Option<String>,
    pub base_url: Option<String>,
    /// The model for the agent's small, quick calls.
    pub fast_id: Option<String>,
    /// The model sees images (`prices::sees_images`).
    pub images: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct McpServer {
    pub name: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
}

#[derive(Clone)]
pub struct HarnessFiles {
    /// The storage service, as the runner reaches it.
    pub storage_url: String,
    /// The workspace folder copied into the workdir, such as "/Marketing/Spring launch".
    pub folder: String,
    pub tokens: Arc<dyn Tokens>,
    /// How storage calls are tried again while storage is down.
    pub retry: workspace::Retry,
}

/// How long a sandbox whose changed files could not be saved is kept, so they can be recovered.
pub const KEEP_FAILED_SANDBOX: std::time::Duration = std::time::Duration::from_secs(60 * 60);

#[derive(Clone)]
pub struct HarnessRun {
    pub run_id: String,
    pub instruction: String,
    /// The folder the agent works in, inside the sandbox.
    pub workdir: String,
    pub model: HarnessModel,
    pub mcp_servers: Vec<McpServer>,
    /// By tool name, with `*` as the default: what the agent's own config is written from. While
    /// the run plans first, they ask for every call whose rule changes at approval
    /// (`rules::planning_rules`).
    pub rules: Rules,
    /// The run's rules as they are now, which its plan's approval changes mid-run
    /// (contracts/agent-runs.md, "Plan first"): its permission requests are answered by them, as
    /// `rules::harness_rules` has them. None: by `rules`, which never change.
    pub live_rules: Option<crate::rules::LiveRules>,
    pub files: Option<HarnessFiles>,
    pub network: SandboxNetwork,
    /// More labels for the sandbox, such as the runner that started it.
    pub labels: BTreeMap<String, String>,
    /// The built-in agent's run file (contracts/builtin-agent.md). None for coding agents.
    pub run_file: Option<Value>,
    /// The inline workspace map (contracts/workspace-map.md), written into the workdir after the
    /// folder is copied in. None for the built-in agent, which has it in its run file.
    pub workspace_map: Option<String>,
    /// The run's generated files (contracts/agents-anywhere.md, "In a run"), read only at the
    /// workdir, or the view's virtual files. `None`: an API from before them (the map is served);
    /// `Some(None)`: none (nothing is). None for the built-in agent.
    pub agent_files: Option<Option<crate::protocol::AgentFiles>>,
    /// The run's skills, as the agent's copies (contracts/skills.md, "In a sandbox"): written read
    /// only in its skills folder with its other files. `None`: an API from before skills (nothing
    /// written or removed), and always for the built-in agent; empty: none, and a session's
    /// earlier run's go.
    pub skills: Option<Vec<crate::skills::SkillCopy>>,
    /// The run's session (contracts/agent-runs.md, "Sessions"): its sandbox is the session's,
    /// woken for the run and kept after it. None: a sandbox of its own, removed at the end.
    pub session: Option<crate::sessions::RunSession>,
    /// The images attached to the run's chat message, for its first prompt (contracts/agent-runs.md,
    /// "Images in a run"), read and checked; or why each can't be sent.
    pub images: Vec<crate::images::AttachedImage>,
    /// A lead's or a helper's part (contracts/agent-swarms.md): its turns end through
    /// `turn-ended`, its instructions say what it may do, and a helper's saves keep to its scope.
    /// None: a run that neither leads nor helps, which ends with its agent's first answer.
    pub swarm: Option<RunSwarm>,
    /// People's messages sent while the agent works (`inbox.rs`): steered in, or its next prompt.
    /// None: nobody can send any (tests, and harnesses without a segment).
    pub inbox: Option<Arc<crate::inbox::Inbox>>,
}

/// A lead's or a helper's part of a run.
#[derive(Clone)]
pub struct RunSwarm {
    pub context: crate::protocol::SwarmContext,
    /// Each turn's end goes to the API, which says what's next; the `yield` and `steer` that reach
    /// a turn come from here too.
    pub turns: Arc<dyn crate::turns::Turns>,
    /// The run's history: a woken lead whose agent starts a new session is told it first.
    pub history: Vec<crate::protocol::HistoryMessage>,
}

impl HarnessRun {
    /// A helper's scope (contracts/agent-swarms.md, "Scope"): what its saves keep to.
    pub fn scope(&self) -> Option<&crate::protocol::HelperScope> {
        self.swarm.as_ref().and_then(|swarm| swarm.context.scope())
    }

    /// A woken lead's wake: its first prompt is the wake's text, not the run's instruction.
    pub fn wake(&self) -> Option<&crate::protocol::SwarmWake> {
        self.swarm
            .as_ref()
            .and_then(|swarm| swarm.context.wake.as_ref())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StepStatus {
    Ok,
    Error,
    Denied,
}

impl StepStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            StepStatus::Ok => "ok",
            StepStatus::Error => "error",
            StepStatus::Denied => "denied",
        }
    }
}

/// One item of the agent's plan (ACP `plan`): what it is, and how far along.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlanEntry {
    pub content: String,
    /// `pending`, `in_progress` or `completed`.
    pub status: &'static str,
}

#[derive(Clone, Debug, PartialEq)]
pub enum HarnessEvent {
    Delta(String),
    /// The agent's thinking, streamed (`thought.delta`).
    Thought(String),
    /// The agent's whole plan, each time it changes (`plan.updated`).
    Plan(Vec<PlanEntry>),
    StepStarted {
        step_id: String,
        name: String,
        server: String,
        title: String,
        /// The call's string arguments, for chat sharing to read where it works. None: no
        /// arguments that can be relied on (the step then counts as every folder).
        input: Option<Value>,
        /// The workspace paths the step acts on (`/Marketing/brand.md`), for the run view.
        paths: Vec<String>,
        /// The step this one runs inside: a script's call (the built-in agent's code mode), from
        /// its `_meta.otterflo.parentToolCallId`. The run view folds it under that step.
        parent: Option<String>,
    },
    StepFinished {
        step_id: String,
        status: StepStatus,
        summary: String,
        /// The workspace paths the step acted on, as known when it ended.
        paths: Vec<String>,
    },
    /// Workspace paths a tool call changed (the built-in agent's writes through MCP).
    Changed(Vec<String>),
    /// Share roots the run's workspace view touched, not reported before (`view.roots`,
    /// contracts/workspace-view.md, "Reporting reads").
    ViewRoots(Vec<String>),
    /// The agent got a person's message sent while it worked (`message.delivered`,
    /// contracts/agent-runs.md, "Messages while a run works").
    MessageDelivered {
        message_id: String,
        delivery: crate::inbox::Delivery,
        via: crate::inbox::Via,
    },
}

#[derive(Clone, Debug, PartialEq)]
pub struct ApprovalRequest {
    /// The rule key: what `always_allow` saves a rule for.
    pub tool: String,
    pub title: String,
    /// One plain sentence.
    pub details: String,
    /// The tool's input as it came: the card's event masks and redacts it
    /// (`segment::card_input`), once.
    pub input: Value,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ApprovalDecision {
    pub decision: Decision,
    pub message: Option<String>,
    /// Nobody answered in time: `decision` is deny, and `message` tells the agent to carry on.
    pub expired: bool,
}

/// What a harness reports while it works.
#[async_trait]
pub trait Callbacks: Send + Sync {
    fn event(&self, event: HarnessEvent);
    /// Asks the person. None: the run stopped first.
    async fn request_approval(&self, request: ApprovalRequest) -> Option<ApprovalDecision>;
    /// The name of the run's person, for what the run tells them. None: not known.
    fn person_name(&self) -> Option<String> {
        None
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Finished,
    Failed,
    Stopped,
    /// A lead's turn ended while the agents it started still work (`turn-ended` answered
    /// `park`): its files are saved and its sandbox stays with its session, but the run goes on
    /// when the API wakes it (contracts/agent-swarms.md, "Waiting and waking").
    Parked,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HarnessResult {
    pub status: Status,
    pub summary: String,
    pub changed_files: Vec<String>,
    pub conflicts: Vec<String>,
    /// Files save-back did not save, with the reason.
    pub skipped: Vec<(String, String)>,
    /// Files the agent deleted, kept in the workspace.
    pub deleted: Vec<String>,
    /// Why the changed files could not be saved at all.
    pub save_error: Option<String>,
    /// What the summary says after the agent's words (`Outcome::notes`).
    pub notes: Vec<String>,
}

impl HarnessResult {
    pub fn new(status: Status, summary: impl Into<String>) -> Self {
        Self {
            status,
            summary: summary.into(),
            changed_files: Vec::new(),
            conflicts: Vec::new(),
            skipped: Vec::new(),
            deleted: Vec::new(),
            save_error: None,
            notes: Vec::new(),
        }
    }
}

/// What an agent reports when it is done.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Outcome {
    pub status: Status,
    pub summary: String,
    /// What the run's summary says after the agent's words, such as that it stopped at its
    /// limit for one turn.
    pub notes: Vec<String>,
}

#[async_trait]
pub trait Harness: Send + Sync {
    /// A harness id from packages/agent-registry.
    fn id(&self) -> &str;
    /// The sandbox image it needs.
    fn image(&self) -> &str;
    async fn run(
        &self,
        run: HarnessRun,
        callbacks: Arc<dyn Callbacks>,
        stop: CancellationToken,
    ) -> HarnessResult;
}

/// The agent's part of a run, in its sandbox.
pub type Agent<'a> =
    Box<dyn FnOnce(Arc<dyn Sandbox>) -> BoxFuture<'a, Result<Outcome, String>> + Send + 'a>;

/// The rule key of the card that asks a run's person before its changes are saved where others
/// can read them, once the run used their own account (its storage token then can't write there).
pub const SAVE_SHARED: &str = "save_shared";
/// The most paths that card lists; its `fileCount` counts them all.
const SAVE_SHARED_FILES: usize = 50;
/// Why a file stays unsaved when nobody answered that card in time.
const NOBODY_ANSWERED: &str = "Nobody answered in time, so it wasn't saved.";

/// Why a file stays unsaved when the run's person said no to that card, or the run stopped
/// before they answered.
fn needs_their_ok(person: Option<&str>) -> String {
    let whose = person.map_or_else(|| "its person's".to_string(), |name| format!("{name}'s"));
    format!(
        "Not saved: this run read {whose} own account, and saving it where others can read it needs their OK."
    )
}

/// Where save-back saves a run's changes from.
enum SaveFrom<'a> {
    /// The view's draft, through its daemon.
    View(&'a crate::workspace_view::Mounted),
    /// The sandbox's copy of the run's folder.
    Copy {
        storage: &'a StorageClient,
        sandbox: &'a dyn Sandbox,
        snapshot: &'a mut Snapshot,
        retry: workspace::Retry,
    },
}

impl SaveFrom<'_> {
    /// One save-back, with a storage token minted now, which knows what the run did until its
    /// end (such as using its person's own account). `again`: after the person's OK, for what is
    /// still unsaved.
    #[allow(clippy::result_large_err)]
    async fn pass(&mut self, again: bool) -> Result<SaveResult, SaveBackError> {
        match self {
            SaveFrom::View(view) if again => view.save_again().await,
            SaveFrom::View(view) => view.save_back().await,
            SaveFrom::Copy {
                storage,
                sandbox,
                snapshot,
                retry,
            } => {
                // The token kept since the copy came in may be from before the run used its
                // person's own account, and could still write where others can read.
                storage.forget_token().await;
                workspace::save_back(
                    storage,
                    *sandbox,
                    snapshot,
                    workspace::DEFAULT_LIMITS,
                    *retry,
                )
                .await
            }
        }
    }

    /// What the API said, with the last save-back's token, about the run's writes to places
    /// others can read.
    async fn shared_writes(&self) -> Option<SharedWrites> {
        match self {
            SaveFrom::View(view) => view.shared_writes(),
            SaveFrom::Copy { storage, .. } => storage.shared_writes().await,
        }
    }
}

/// Save-back, asking the run's person once when their OK is needed: the API said so with the
/// token (`sharedWrites`: the run used their own account) and storage refused files for it. One
/// `save_shared` card names them; allowed, another save-back with a token minted after the OK
/// saves what is left, and the two read as one. Otherwise those files stay unsaved, each saying
/// why (a session's sandbox keeps them for its next save-back). Without `sharedWrites` nothing
/// is asked, and one save-back is all.
#[allow(clippy::result_large_err)]
async fn save_asking(
    mut from: SaveFrom<'_>,
    callbacks: &dyn Callbacks,
    run_id: &str,
) -> Result<SaveResult, SaveBackError> {
    let first = from.pass(false).await;
    let refused = match &first {
        Ok(saved) => saved.refused.clone(),
        Err(error) => error.partial.refused.clone(),
    };
    if refused.is_empty() {
        return first;
    }
    let Some(shared) = from.shared_writes().await else {
        return first;
    };
    let person = callbacks
        .person_name()
        .filter(|name| !name.trim().is_empty());
    let mut first = match first {
        Ok(saved) => saved,
        // Storage went out of reach: what isn't saved is kept for later anyway.
        Err(mut error) => {
            not_saved(
                &mut error.partial,
                &refused,
                &needs_their_ok(person.as_deref()),
            );
            return Err(error);
        }
    };
    let mut files = refused.clone();
    files.sort();
    tracing::info!(
        "Run {run_id}: {} files wait for its person's OK to be saved where others can read them",
        files.len()
    );
    let request = ApprovalRequest {
        tool: SAVE_SHARED.into(),
        title: crate::text::truncate(&shared.title, 80),
        details: crate::text::truncate(&shared.details, 240),
        input: serde_json::json!({
            "files": files.iter().take(SAVE_SHARED_FILES).collect::<Vec<_>>(),
            "fileCount": files.len(),
        }),
    };
    let (reason, why) = match callbacks.request_approval(request).await {
        Some(answer) if answer.decision != Decision::Deny => {
            tracing::info!("Run {run_id}: its person allowed it; saving those files again");
            return match from.pass(true).await {
                Ok(again) => Ok(merged(first, again)),
                Err(mut error) => {
                    error.partial = merged(first, error.partial);
                    Err(error)
                }
            };
        }
        Some(answer) if answer.expired => (NOBODY_ANSWERED.to_string(), "nobody answered in time"),
        Some(_) => (needs_their_ok(person.as_deref()), "its person said no"),
        None => (needs_their_ok(person.as_deref()), "the run stopped first"),
    };
    tracing::info!("Run {run_id}: those files are not saved ({why})");
    not_saved(&mut first, &refused, &reason);
    Ok(first)
}

/// Two save-backs as one: what either saved, and for each path the second names (it tried again
/// what the first didn't save), the second's word.
fn merged(first: SaveResult, again: SaveResult) -> SaveResult {
    let named: HashSet<String> = again
        .saved
        .iter()
        .chain(&again.created)
        .chain(again.conflicts.iter().map(|(path, _)| path))
        .chain(again.skipped.iter().map(|(path, _)| path))
        .cloned()
        .collect();
    let both = |mut one: Vec<String>, other: Vec<String>| {
        one.extend(other);
        one.sort();
        one.dedup();
        one
    };
    let unnamed = |list: Vec<(String, String)>| -> Vec<(String, String)> {
        list.into_iter()
            .filter(|(path, _)| !named.contains(path))
            .collect()
    };
    let mut conflicts = unnamed(first.conflicts);
    conflicts.extend(again.conflicts);
    let mut skipped = unnamed(first.skipped);
    skipped.extend(again.skipped);
    let mut notes = first.notes;
    for note in again.notes {
        if !notes.contains(&note) {
            notes.push(note);
        }
    }
    SaveResult {
        saved: both(first.saved, again.saved),
        created: both(first.created, again.created),
        deleted: both(first.deleted, again.deleted),
        conflicts,
        skipped,
        notes,
        refused: again.refused,
    }
}

/// The files storage refused, still unsaved, with `reason` in place of storage's.
fn not_saved(saved: &mut SaveResult, refused: &[String], reason: &str) {
    let refused: HashSet<&str> = refused.iter().map(String::as_str).collect();
    for (path, why) in &mut saved.skipped {
        if refused.contains(path.as_str()) {
            *why = reason.to_string();
        }
    }
}

/// The result with what save-back did: what it saved, and what it did not save and why.
fn with_saved(result: &mut HarnessResult, saved: workspace::SaveResult) {
    let mut changed: Vec<String> = saved.saved.into_iter().chain(saved.created).collect();
    changed.sort();
    result.changed_files = changed;
    result.conflicts = saved.conflicts.into_iter().map(|(path, _)| path).collect();
    result.skipped = saved.skipped;
    result.deleted = saved.deleted;
    for note in saved.notes {
        if !result.notes.contains(&note) {
            result.notes.push(note);
        }
    }
}

/// Runs `agent` in the run's session's sandbox (woken, its copy of the folder refreshed), or in
/// a fresh one with the run's files, and always cleans up: a session's sandbox is given back to
/// it, any other removed. `prepare` runs before anything is made, so a run that can't work fails
/// without making a sandbox. `callbacks` asks the run's person when save-back needs their OK.
#[allow(clippy::too_many_arguments)]
pub async fn run_in_sandbox(
    provider: &dyn SandboxProvider,
    image: &str,
    harness: &str,
    run: &HarnessRun,
    callbacks: &dyn Callbacks,
    stop: &CancellationToken,
    prepare: impl FnOnce() -> Result<(), String>,
    agent: Agent<'_>,
) -> HarnessResult {
    if stop.is_cancelled() {
        return HarnessResult::new(Status::Stopped, "Stopped before it started.");
    }
    if let Err(error) = prepare() {
        return HarnessResult::new(Status::Failed, format!("The run failed: {error}"));
    }
    let mut labels = run.labels.clone();
    labels.insert("dev.otterflo.harness".into(), harness.into());
    // With the workspace view (WORKSPACE_VIEW=fuse), the sandbox's workdir is the view's mount
    // and the agent works in its folder there; nothing is copied in (workspace_view.rs).
    let view = run
        .files
        .as_ref()
        .and_then(|_| crate::workspace_view::of_run(&run.run_id));
    // On a server the daemon runs on the host: the sandbox bind-mounts the view's folder at
    // /view and keeps its own /workspace for scratch (host_view.rs).
    let host_view = view.as_ref().and_then(|view| view.host.clone());
    let view_key = crate::workspace_view::key_of(run);
    let binds: Vec<crate::sandbox::BindMount> = host_view
        .iter()
        .map(|host| host.bind_for(&view_key))
        .collect();
    let sandbox_workdir = match (&view, &host_view) {
        (Some(_), Some(_)) => crate::coding::SANDBOX_WORKDIR.to_string(),
        (Some(_), None) => crate::workspace_view::MOUNTPOINT.to_string(),
        (None, _) => run.workdir.clone(),
    };
    // A session's sandbox is labeled with its session, not with the run that made it.
    let mut lease: Option<Lease> = None;
    if let Some(session) = &run.session {
        let spec = SessionSpec {
            image: image.into(),
            harness: harness.into(),
            network: run.network,
            workdir: sandbox_workdir.clone(),
            // The view holds no copy to refresh.
            folder: match &view {
                Some(_) => None,
                None => run.files.as_ref().map(|files| files.folder.clone()),
            },
            storage_url: run.files.as_ref().map(|files| files.storage_url.clone()),
            labels: labels.clone(),
            view: view.is_some(),
            view_scope: match &view {
                Some(view) => view.write_scope.clone(),
                None => Vec::new(),
            },
            binds: binds.clone(),
        };
        match session.sessions.acquire(session, &spec, &run.run_id).await {
            Ok(held) => lease = held,
            Err(error) => {
                if stop.is_cancelled() {
                    return HarnessResult::new(Status::Stopped, "Stopped.");
                }
                tracing::warn!(
                    "Run {}: the session's sandbox did not start: {}",
                    run.run_id,
                    error.message
                );
                return HarnessResult::new(
                    Status::Failed,
                    format!("The run failed: {}", error.message),
                );
            }
        }
    }
    // A run on a person's cloud machine works in its conversation's box there (machines.rs).
    let machine_box = crate::machines::sandbox_of(&run.run_id);
    let created = match (&lease, machine_box) {
        (_, Some(boxed)) => Ok(boxed),
        (Some(lease), None) => Ok(lease.sandbox.clone()),
        (None, None) => {
            labels.insert("dev.otterflo.run".into(), run.run_id.clone());
            // From the run's dependency cache when it has one (contracts/agent-runs.md,
            // "Dependency caches").
            crate::dep_cache::create(
                provider,
                &run.run_id,
                CreateOptions {
                    image: image.into(),
                    network: Some(run.network),
                    workdir: Some(sandbox_workdir.clone()),
                    labels,
                    binds: binds.clone(),
                    ..Default::default()
                },
            )
            .await
        }
    };
    let sandbox = match created {
        Ok(sandbox) => sandbox,
        Err(error) => {
            if stop.is_cancelled() {
                return HarnessResult::new(Status::Stopped, "Stopped.");
            }
            tracing::warn!(
                "Run {}: the sandbox did not start: {}",
                run.run_id,
                error.message
            );
            return HarnessResult::new(
                Status::Failed,
                format!("The run failed: {}", error.message),
            );
        }
    };
    // Its sandbox's own names for the run-token proxies (`run_hosts.rs`): the run's tokens work
    // there only, and the URLs it is given carry the label. Coding forgets it at the run's end.
    if let Some(label) = sandbox.host_label() {
        crate::run_hosts::bind(&run.run_id, &label);
    }

    // An earlier run of the session worked in it: what it left outside the copy may go stale.
    let reused = lease.as_ref().is_some_and(|lease| lease.reused);
    let mut storage: Option<StorageClient> = None;
    let mut snapshot: Option<Snapshot> = None;
    let mut mounted: Option<Arc<crate::workspace_view::Mounted>> = None;
    // The run's checkouts were made: what is in them now is the agent's, to push at the end.
    let mut checked_out = false;
    let worked: Result<Outcome, String> = async {
        if let Some(view) = &view {
            mounted = Some(
                crate::workspace_view::mount(sandbox.clone(), view.clone(), harness, run).await?,
            );
        } else if let Some(files) = &run.files {
            let client = StorageClient::new(&files.storage_url, files.tokens.clone());
            // What the agent never gets from the workspace, nor saves: as the view hides it.
            let hidden: Vec<String> = otterflo_save_rules::hidden_for(harness)
                .iter()
                .map(|name| name.to_string())
                .collect();
            match lease.as_mut().and_then(|lease| lease.snapshot.take()) {
                // A session's later run: the copy it has, brought up to date first.
                Some(synced) => {
                    let synced = snapshot.insert(synced);
                    synced.hidden = hidden.clone();
                    let refreshed = sessions::refresh(
                        &client,
                        sandbox.as_ref(),
                        synced,
                        workspace::DEFAULT_LIMITS,
                    )
                    .await?;
                    tracing::info!(
                        "Run {}: refreshed its session's copy ({} written, {} removed, {} kept with unsaved changes)",
                        run.run_id,
                        refreshed.updated.len(),
                        refreshed.removed.len(),
                        refreshed.kept.len()
                    );
                }
                None => {
                    snapshot = Some(
                        workspace::copy_in_hiding(
                            &client,
                            sandbox.as_ref(),
                            &files.folder,
                            &run.workdir,
                            workspace::DEFAULT_LIMITS,
                            otterflo_save_rules::hidden_for(harness),
                        )
                        .await?,
                    );
                }
            }
            // A helper's save-back keeps to its scope; another run's in the session doesn't.
            if let Some(snapshot) = snapshot.as_mut() {
                snapshot.scope = run.scope().cloned();
            }
            if let (Some(lease), Some(session), Some(snapshot)) =
                (&lease, &run.session, &snapshot)
            {
                session.sessions.synced(lease, snapshot).await;
            }
            storage = Some(client);
        }
        // The run's generated files, else (from an older API) the map. The view has them as its
        // virtual files already.
        if mounted.is_none() {
            let generated = match (&run.agent_files, &run.workspace_map) {
                // Null: none, and a session's earlier run's go.
                (Some(files), _) => Some(
                    workspace::write_agent_files(
                        sandbox.as_ref(),
                        &run.workdir,
                        snapshot.as_ref(),
                        files.as_ref().map_or(&[][..], |files| &files.files),
                    )
                    .await?,
                ),
                (None, Some(map)) => Some(
                    workspace::write_workspace_map(
                        sandbox.as_ref(),
                        &run.workdir,
                        snapshot.as_ref(),
                        map,
                    )
                    .await?,
                ),
                _ => None,
            };
            if let (Some(generated), Some(snapshot)) = (generated, &mut snapshot) {
                snapshot.generated = generated;
            }
        }
        // The agent's skills folder, ready for this run's copies, which the agent writes with its
        // other files: a session's earlier run's go first (contracts/skills.md, "In a sandbox").
        crate::skills::prepare(sandbox.as_ref(), harness, run, reused).await?;
        // The run's repo checkouts, at their paths in the workdir (contracts/github.md, "Checkouts").
        crate::git_worktree::check_out(sandbox.as_ref(), &run.run_id, &run.workdir, snapshot.as_mut())
            .await?;
        checked_out = true;
        // Turns someone undid before they were pushed leave the session's checkouts first, then
        // a branch that moved on GitHub since the last run catches up (contracts/git-changes.md,
        // "Drop (not pushed)" and "Kept checkouts catch up").
        let generated: Vec<String> = snapshot
            .as_ref()
            .map(|snapshot| snapshot.generated.keys().cloned().collect())
            .unwrap_or_default();
        crate::git_changes::apply_drops(sandbox.as_ref(), &run.run_id, &run.workdir, &generated)
            .await;
        let moved =
            crate::git_worktree::catch_up(sandbox.as_ref(), &run.run_id, &run.workdir, &generated)
                .await;
        crate::git_changes::add_notes(&run.run_id, moved);
        // Their dependencies, restored when a cache of them is ready. Nothing is installed here,
        // and it never fails the run (contracts/agent-runs.md, "Dependency caches").
        crate::dep_cache::prepare(sandbox.as_ref(), &run.run_id, stop).await;
        if stop.is_cancelled() {
            return Ok(Outcome {
                status: Status::Stopped,
                summary: "Stopped.".into(),
                notes: Vec::new(),
            });
        }
        // Where the claim's first turn starts, in each checkout whose turns the API keeps.
        crate::git_changes::begin(sandbox.clone(), &run.run_id, &run.workdir, generated).await;
        match &mounted {
            // A daemon that stops answering fails the run: the agent's files go with it.
            Some(view) => tokio::select! {
                outcome = agent(sandbox.clone()) => outcome,
                _ = view.died() => Err(crate::workspace_view::DIED.to_string()),
            },
            None => agent(sandbox.clone()).await,
        }
    }
    .await;
    let mut result = match worked {
        Ok(outcome) => HarnessResult {
            notes: outcome.notes,
            ..HarnessResult::new(outcome.status, outcome.summary)
        },
        Err(_) if stop.is_cancelled() => HarnessResult::new(Status::Stopped, "Stopped."),
        Err(error) => {
            // What the agent said can hold a secret's value (contracts/secrets.md, "Masking").
            let logged = crate::secrets::mask_text(&run.run_id, &error);
            tracing::warn!("Run {}: {}", run.run_id, logged);
            HarnessResult::new(Status::Failed, format!("The run failed: {error}"))
        }
    };
    // The provider ended the sandbox itself (E2B's time limit): that is why, whatever the agent's
    // connection said as it went.
    if result.status == Status::Failed
        && let Some(reason) = sandbox.ended_by_provider()
    {
        tracing::warn!(
            "Run {}: {reason} {}",
            run.run_id,
            crate::e2b::METRIC_TIME_LIMIT
        );
        result.summary = reason;
    }

    // The run's leftover work in its repo checkouts is committed, and their branches pushed
    // through the git proxy under `git_push`, whether the agent finished, failed or was stopped,
    // so a task's draft pull request has it (contracts/github.md, "Checkouts"). A stopped run
    // can't ask, whatever stopped it (a person, a budget, its time, a shutdown): under Ask its push
    // is refused here, before any card, on this runner and through a server's git proxy alike, and
    // the work stays committed. A parked lead pushes nothing: its checkouts stay in its session's
    // sandbox for its next turn. A move's stop saves the code its own way (below).
    let moved = stop.is_cancelled() && crate::git_worktree::moved_from(&run.run_id).is_some();
    let rules = run.live_rules.as_ref().map(|live| live.rules());
    let pushed = crate::git_worktree::finish(
        sandbox.as_ref(),
        &run.run_id,
        &run.workdir,
        crate::git_worktree::pushes_at_end(checked_out, result.status == Status::Parked, moved),
        crate::git_worktree::refuses_at_end(
            stop.is_cancelled(),
            crate::git_proxy::push_rule(rules.as_ref().unwrap_or(&run.rules), false),
        ),
        snapshot.as_ref(),
    )
    .await;
    result.notes.extend(pushed);
    // A move's stop saves the code first: what is uncommitted is committed as "WIP: moved from
    // <place>", and the branches are pushed, so the next place starts from them
    // (contracts/github.md, "Moving keeps the code"). The report goes on `run.finished`.
    if moved && let Some(from) = crate::git_worktree::moved_from(&run.run_id) {
        let report = crate::git_worktree::save_moved(
            sandbox.as_ref(),
            &run.run_id,
            &run.workdir,
            &from,
            snapshot.as_ref(),
        )
        .await;
        crate::git_worktree::keep_moved_report(&run.run_id, report);
    }

    // A sandbox whose changed files could not be saved is kept for a while, not removed with them.
    // Save-back asks the run's person first when the run used their own account and its changes
    // go where others can read them (`save_asking`).
    let mut keep = false;
    let saved = match (&mounted, &storage, &mut snapshot) {
        // The view's daemon saves its draft back (contracts/workspace-view.md, "Runs").
        (Some(view), _, _) => {
            // On a person's cloud machine, files holding token-shaped text are never saved.
            let refused = crate::machines::refuse_token_files(&run.run_id, sandbox.as_ref()).await;
            let saved = save_asking(SaveFrom::View(view.as_ref()), callbacks, &run.run_id)
                .await
                .map(|mut saved| {
                    saved.skipped.extend(refused);
                    saved
                });
            view.close().await;
            Some(saved)
        }
        (None, Some(storage), Some(snapshot)) => {
            let retry = run
                .files
                .as_ref()
                .map(|files| files.retry)
                .unwrap_or(workspace::DEFAULT_RETRY);
            let from = SaveFrom::Copy {
                storage,
                sandbox: sandbox.as_ref(),
                snapshot,
                retry,
            };
            Some(save_asking(from, callbacks, &run.run_id).await)
        }
        _ => None,
    };
    if let Some(saved) = saved {
        match saved {
            Ok(saved) => with_saved(&mut result, saved),
            Err(error) => {
                // A session's sandbox keeps them anyway, for its next run's save-back.
                keep = lease.is_none();
                with_saved(&mut result, error.partial);
                tracing::warn!(
                    "Run {}: could not save the changed files ({}); {}",
                    run.run_id,
                    error.message,
                    if keep {
                        "the sandbox is kept for an hour"
                    } else {
                        "they stay in the session's sandbox"
                    }
                );
                if result.status == Status::Finished {
                    result.status = Status::Failed;
                }
                result.save_error = Some(if keep {
                    format!(
                        "{} The run's sandbox is kept for an hour, so they can be recovered.",
                        error.message
                    )
                } else {
                    format!(
                        "{} They stay in the session's sandbox, and its next run saves them.",
                        error.message
                    )
                });
            }
        }
    }
    if let (Some(lease), Some(session)) = (lease, &run.session) {
        // A parked lead's session waits for its next turn: it doesn't expire meanwhile
        // (contracts/agent-swarms.md, "Waiting and waking").
        session.set_waiting(result.status == Status::Parked);
        session
            .sessions
            .release(lease, session, snapshot.as_ref())
            .await;
    } else if keep {
        let until = chrono::Utc::now().timestamp_millis() + KEEP_FAILED_SANDBOX.as_millis() as i64;
        if let Err(error) = sandbox.keep_until(until).await {
            tracing::warn!(
                "Run {}: could not mark the kept sandbox: {}",
                run.run_id,
                error.message
            );
        }
        let (kept, run_id) = (sandbox.clone(), run.run_id.clone());
        let (host_view, key) = (host_view.clone(), view_key.clone());
        tokio::spawn(async move {
            tokio::time::sleep(KEEP_FAILED_SANDBOX).await;
            if let Err(error) = kept.stop().await {
                tracing::warn!(
                    "Run {run_id}: could not remove the kept sandbox: {}",
                    error.message
                );
            }
            // Its view's draft held what couldn't be saved: it goes with the sandbox.
            if let Some(host) = host_view {
                host.remove(&key).await;
            }
        });
    } else {
        if let Err(error) = sandbox.stop().await {
            tracing::warn!(
                "Run {}: could not remove the sandbox: {}",
                run.run_id,
                error.message
            );
        }
        // A run's own view on a server goes with its sandbox; a session's stays for its next run.
        if let Some(host) = &host_view {
            host.remove(&view_key).await;
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::StorageToken;
    use crate::sandbox::testing::FakeProvider;
    use crate::storage::testing::{FakeStorage, tokens};
    use crate::workspace_view::tests::{Person, TokenApi, sam_taylors_gmail};
    use serde_json::json;
    use std::sync::atomic::Ordering;

    fn run(files: Option<HarnessFiles>) -> HarnessRun {
        HarnessRun {
            run_id: "run-1".into(),
            instruction: "Add docs.".into(),
            workdir: "/workspace".into(),
            model: HarnessModel {
                provider: "anthropic".into(),
                id: "m".into(),
                api_key: None,
                base_url: None,
                fast_id: None,
                images: false,
            },
            mcp_servers: vec![],
            rules: Rules::new(),
            live_rules: None,
            files,
            network: SandboxNetwork::Internal,
            labels: BTreeMap::from([("dev.otterflo.runner".to_string(), "runner-a".to_string())]),
            run_file: None,
            workspace_map: None,
            agent_files: None,
            skills: None,
            session: None,
            images: Vec::new(),
            swarm: None,
            inbox: None,
        }
    }

    #[tokio::test]
    async fn copies_the_folder_in_and_saves_what_changed_with_conflicts_reported() {
        let storage = FakeStorage::default();
        storage.with(|s| {
            s.add_file("/Engineering/api/README.md", "# API");
            s.add_file("/Engineering/api/src/index.ts", "export {};");
        });
        let url = storage.serve().await;
        let provider = FakeProvider::default();
        let files = HarnessFiles {
            storage_url: url,
            folder: "/Engineering/api".into(),
            tokens: tokens(&["storage-token"]),
            retry: crate::workspace::DEFAULT_RETRY,
        };
        let run = run(Some(files));
        let watched = storage.clone();
        let result = run_in_sandbox(
            &provider,
            "otterflo-sandbox:test",
            "opencode",
            &run,
            &crate::workspace_view::tests::Heard::default(),
            &CancellationToken::new(),
            || Ok(()),
            Box::new(move |sandbox| {
                Box::pin(async move {
                    let text =
                        String::from_utf8(sandbox.read_file("README.md", 1 << 20).await.unwrap())
                            .unwrap();
                    assert_eq!(text, "# API");
                    sandbox
                        .write_files(vec![crate::sandbox::SandboxFile::new(
                            "README.md",
                            "# API\n\nNow with docs.",
                        )])
                        .await
                        .unwrap();
                    sandbox
                        .write_files(vec![crate::sandbox::SandboxFile::new(
                            "src/index.ts",
                            "export const x = 1;",
                        )])
                        .await
                        .unwrap();
                    sandbox
                        .write_files(vec![crate::sandbox::SandboxFile::new(
                            "docs/usage.md",
                            "Usage",
                        )])
                        .await
                        .unwrap();
                    watched.with(|s| {
                        s.save_as_someone_else(
                            "/Engineering/api/src/index.ts",
                            "export const y = 2;",
                        )
                    });
                    Ok(Outcome {
                        status: Status::Finished,
                        summary: "Added docs.".into(),
                        notes: Vec::new(),
                    })
                })
            }),
        )
        .await;
        assert_eq!(result.status, Status::Finished);
        assert_eq!(
            result.changed_files,
            [
                "/Engineering/api/README.md",
                "/Engineering/api/docs/usage.md"
            ]
        );
        assert_eq!(result.conflicts, ["/Engineering/api/src/index.ts"]);
        // What save-back didn't do travels beside the summary, which stays the agent's.
        assert_eq!(result.summary, "Added docs.");
        assert_eq!(
            storage
                .with(|s| s.text("/Engineering/api/README.md"))
                .as_deref(),
            Some("# API\n\nNow with docs.")
        );
        assert!(storage.with(|s| {
            s.requests
                .iter()
                .all(|r| r.2.as_deref() == Some("storage-token"))
        }));
        let (options, sandbox) = provider.created.lock().unwrap()[0].clone();
        assert_eq!(options.network, Some(SandboxNetwork::Internal));
        assert_eq!(
            options.labels.get("dev.otterflo.run").map(String::as_str),
            Some("run-1")
        );
        assert_eq!(
            options
                .labels
                .get("dev.otterflo.runner")
                .map(String::as_str),
            Some("runner-a")
        );
        assert!(sandbox.is_stopped());
    }

    /// A server's view: its sandbox mounts the key's folder at /view and keeps /workspace for
    /// its own disk; a session's sandbox too, by the session's key.
    #[cfg(unix)]
    #[tokio::test]
    async fn a_servers_view_is_bind_mounted_into_the_runs_sandbox() {
        use crate::workspace_view::tests::{Heard, TokenApi, proxy, view_run};
        let dir =
            std::env::temp_dir().join(format!("otterflo-harness-view-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let host = Arc::new(crate::host_view::HostViews {
            // No helper answers: the mount fails after the sandbox is made, which is all this
            // checks.
            helper: dir.join("no-helper.sock"),
            layout: crate::view_helper::Layout::for_data_dir(&dir),
            proxy: proxy().await,
        });
        let storage = FakeStorage::default();
        let url = storage.serve().await;
        let mut run = run(Some(HarnessFiles {
            storage_url: url,
            folder: "/Marketing".into(),
            tokens: tokens(&["storage-token"]),
            retry: crate::workspace::DEFAULT_RETRY,
        }));
        run.run_id = "run-host-view".into();
        run.workdir = crate::host_view::workdir_for(Some("/Marketing"));
        let mut view = view_run(
            host.proxy.clone(),
            TokenApi::new(),
            Arc::new(Heard::default()),
            Some("/Marketing"),
        );
        view.run_id = run.run_id.clone();
        view.host = Some(host.clone());
        crate::workspace_view::register(view);
        let provider = FakeProvider::default();
        let _ = run_in_sandbox(
            &provider,
            "otterflo-sandbox:test",
            "opencode",
            &run,
            &crate::workspace_view::tests::Heard::default(),
            &CancellationToken::new(),
            || Ok(()),
            Box::new(|_| Box::pin(async { Err("not reached".to_string()) })),
        )
        .await;
        crate::workspace_view::forget(&run.run_id);
        let created = provider.created.lock().unwrap();
        let (options, _) = &created[0];
        assert_eq!(
            options.workdir.as_deref(),
            Some("/workspace"),
            "its own disk, not the view"
        );
        assert_eq!(
            options.binds,
            vec![crate::sandbox::BindMount {
                source: dir
                    .join("views/run-host-view")
                    .to_string_lossy()
                    .into_owned(),
                target: "/view".into(),
                read_only: false,
            }]
        );
        assert_eq!(run.workdir, "/view/mnt/Marketing");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn serves_the_runs_generated_files_instead_of_the_map_and_nothing_for_null() {
        let storage = FakeStorage::default();
        storage.with(|s| s.add_file("/Engineering/api/README.md", "# API"));
        let url = storage.serve().await;
        let provider = FakeProvider::default();
        let mut run = run(Some(HarnessFiles {
            storage_url: url,
            folder: "/Engineering/api".into(),
            tokens: tokens(&["storage-token"]),
            retry: crate::workspace::DEFAULT_RETRY,
        }));
        run.workspace_map = Some("# Workspace map\n".into());
        run.agent_files = Some(Some(crate::protocol::AgentFiles {
            generation: 3,
            files: vec![
                crate::protocol::AgentFile {
                    path: "AGENTS.md".into(),
                    content: "# For this run of OpenCode\n".into(),
                },
                crate::protocol::AgentFile {
                    path: "CLAUDE.md".into(),
                    content: "@AGENTS.md\n".into(),
                },
            ],
        }));
        for (files, agents) in [
            (
                run.agent_files.clone(),
                Some("# For this run of OpenCode\n"),
            ),
            (Some(None), None),
        ] {
            let mut run = run.clone();
            run.agent_files = files;
            let result = run_in_sandbox(
                &provider,
                "otterflo-sandbox:test",
                "opencode",
                &run,
                &crate::workspace_view::tests::Heard::default(),
                &CancellationToken::new(),
                || Ok(()),
                Box::new(move |sandbox| {
                    Box::pin(async move {
                        let read = sandbox
                            .read_file("AGENTS.md", 1 << 20)
                            .await
                            .ok()
                            .map(|bytes| String::from_utf8(bytes).unwrap());
                        assert_eq!(read.as_deref(), agents, "the run's own, never the map");
                        // The agent changes it anyway: it isn't saved.
                        let _ = sandbox
                            .write_files(vec![crate::sandbox::SandboxFile::new(
                                "AGENTS.md",
                                "# Mine",
                            )])
                            .await;
                        Ok(Outcome {
                            status: Status::Finished,
                            summary: "Done.".into(),
                            notes: Vec::new(),
                        })
                    })
                }),
            )
            .await;
            assert_eq!(result.status, Status::Finished);
            storage.with(|s| assert!(!s.exists("/Engineering/api/CLAUDE.md")));
            if agents.is_some() {
                assert!(
                    result.changed_files.is_empty(),
                    "{:?}",
                    result.changed_files
                );
                storage.with(|s| assert!(!s.exists("/Engineering/api/AGENTS.md")));
            }
        }
    }

    #[tokio::test]
    async fn writes_the_workspace_map_after_the_copy_and_never_saves_it_back() {
        let storage = FakeStorage::default();
        storage.with(|s| s.add_file("/Engineering/api/README.md", "# API"));
        let url = storage.serve().await;
        let provider = FakeProvider::default();
        let mut run = run(Some(HarnessFiles {
            storage_url: url,
            folder: "/Engineering/api".into(),
            tokens: tokens(&["storage-token"]),
            retry: crate::workspace::DEFAULT_RETRY,
        }));
        run.workspace_map =
            Some("# Workspace map\n\n- /Engineering/ · team Engineering (ENG)\n".into());
        let result = run_in_sandbox(
            &provider,
            "otterflo-sandbox:test",
            "opencode",
            &run,
            &crate::workspace_view::tests::Heard::default(),
            &CancellationToken::new(),
            || Ok(()),
            Box::new(move |sandbox| {
                Box::pin(async move {
                    let agents =
                        String::from_utf8(sandbox.read_file("AGENTS.md", 1 << 20).await.unwrap())
                            .unwrap();
                    assert!(agents.starts_with(workspace::GENERATED_MARKER), "{agents}");
                    assert!(
                        agents.contains("- /Engineering/ · team Engineering (ENG)"),
                        "{agents}"
                    );
                    assert!(sandbox.read_file("CLAUDE.md", 1 << 20).await.is_ok());
                    Ok(Outcome {
                        status: Status::Finished,
                        summary: "Read the map.".into(),
                        notes: Vec::new(),
                    })
                })
            }),
        )
        .await;
        assert_eq!(result.status, Status::Finished);
        assert!(
            result.changed_files.is_empty(),
            "{:?}",
            result.changed_files
        );
        assert!(result.skipped.is_empty(), "{:?}", result.skipped);
        storage.with(|s| {
            assert!(!s.exists("/Engineering/api/AGENTS.md"));
            assert!(!s.exists("/Engineering/api/CLAUDE.md"));
        });
    }

    fn api_folder(storage: &FakeStorage, url: String, retry: workspace::Retry) -> HarnessFiles {
        storage.with(|s| {
            s.add_file("/Engineering/api/README.md", "# API");
            s.add_file("/Engineering/api/old.md", "Old");
        });
        HarnessFiles {
            storage_url: url,
            folder: "/Engineering/api".into(),
            tokens: tokens(&["storage-token"]),
            retry,
        }
    }

    #[tokio::test]
    async fn carries_what_save_back_did_not_save_beside_the_summary() {
        let storage = FakeStorage::default();
        let url = storage.serve().await;
        let provider = FakeProvider::default();
        let run = run(Some(api_folder(&storage, url, workspace::DEFAULT_RETRY)));
        let result = run_in_sandbox(
            &provider,
            "otterflo-sandbox:test",
            "opencode",
            &run,
            &crate::workspace_view::tests::Heard::default(),
            &CancellationToken::new(),
            || Ok(()),
            Box::new(|sandbox| {
                Box::pin(async move {
                    // A second README in another case, and old.md deleted.
                    sandbox
                        .write_files(vec![crate::sandbox::SandboxFile::new(
                            "readme.md",
                            "# Other",
                        )])
                        .await
                        .unwrap();
                    sandbox
                        .exec(
                            &crate::sandbox::command(&["rm", "old.md"]),
                            Default::default(),
                        )
                        .await
                        .unwrap();
                    Ok(Outcome {
                        status: Status::Finished,
                        summary: "Exported the data.\n\nIt took a while.".into(),
                        notes: Vec::new(),
                    })
                })
            }),
        )
        .await;
        assert_eq!(result.status, Status::Finished);
        assert_eq!(result.summary, "Exported the data.\n\nIt took a while.");
        assert_eq!(
            result.skipped,
            [(
                "/Engineering/api/readme.md".to_string(),
                "Another file has the same name in a different case, and the workspace treats them as one name.".to_string()
            )]
        );
        assert_eq!(result.deleted, ["/Engineering/api/old.md"]);
        assert!(provider.sandbox().is_stopped());
    }

    #[tokio::test]
    async fn keeps_the_sandbox_for_an_hour_when_the_changed_files_cannot_be_saved() {
        let storage = FakeStorage::default();
        let url = storage.serve().await;
        let provider = FakeProvider::default();
        let retry = workspace::Retry {
            attempts: 3,
            delay: std::time::Duration::from_millis(1),
        };
        let run = run(Some(api_folder(&storage, url, retry)));
        let down = storage.clone();
        let result = run_in_sandbox(
            &provider,
            "otterflo-sandbox:test",
            "opencode",
            &run,
            &crate::workspace_view::tests::Heard::default(),
            &CancellationToken::new(),
            || Ok(()),
            Box::new(move |sandbox| {
                Box::pin(async move {
                    sandbox
                        .write_files(vec![crate::sandbox::SandboxFile::new(
                            "README.md",
                            "# API v2",
                        )])
                        .await
                        .unwrap();
                    // The storage service goes down for longer than save-back waits.
                    down.with(|s| s.down_for = 1_000);
                    Ok(Outcome {
                        status: Status::Finished,
                        summary: "Exported the data.".into(),
                        notes: Vec::new(),
                    })
                })
            }),
        )
        .await;
        assert_eq!(result.status, Status::Failed);
        assert_eq!(result.summary, "Exported the data.");
        assert_eq!(
            result.save_error.as_deref(),
            Some(
                "The storage service is restarting. The run's sandbox is kept for an hour, so they can be recovered."
            )
        );
        let sandbox = provider.sandbox();
        assert!(!sandbox.is_stopped());
        let kept = sandbox.kept_until.lock().unwrap().expect("marked as kept");
        let in_an_hour = chrono::Utc::now().timestamp_millis() + 3_600_000;
        assert!((in_an_hour - 5_000..=in_an_hour).contains(&kept), "{kept}");
    }

    /// E2B ended the sandbox at its time limit: the run fails saying so, not with what the agent's
    /// broken connection said.
    #[tokio::test]
    async fn a_sandbox_the_provider_ended_fails_the_run_saying_why() {
        let provider = FakeProvider::default();
        let limit = "This run reached the cloud sandbox's 1-hour limit, so the sandbox ended under it. Start the run again to carry on.";
        let result = run_in_sandbox(
            &provider,
            "otterflo-sandbox:test",
            "opencode",
            &run(None),
            &crate::workspace_view::tests::Heard::default(),
            &CancellationToken::new(),
            || Ok(()),
            Box::new(move |sandbox| {
                Box::pin(async move {
                    // E2B ends it under the agent: its connection closes.
                    let fake = sandbox.ended_by_provider();
                    assert_eq!(fake, None);
                    Err("The agent closed the connection.".to_string())
                })
            }),
        )
        .await;
        assert_eq!(
            result.summary,
            "The run failed: The agent closed the connection."
        );
        let ended = FakeProvider::default();
        *ended.configure.lock().unwrap() = Box::new(move |sandbox| {
            *sandbox.ended_by.lock().unwrap() = Some(limit.to_string());
        });
        let result = run_in_sandbox(
            &ended,
            "otterflo-sandbox:test",
            "opencode",
            &run(None),
            &crate::workspace_view::tests::Heard::default(),
            &CancellationToken::new(),
            || Ok(()),
            Box::new(|_| Box::pin(async { Err("The agent closed the connection.".to_string()) })),
        )
        .await;
        assert_eq!(result.status, Status::Failed);
        assert_eq!(result.summary, limit);
    }

    #[tokio::test]
    async fn fails_before_making_a_sandbox_when_the_run_cannot_work() {
        let provider = FakeProvider::default();
        let result = run_in_sandbox(
            &provider,
            "i",
            "h",
            &run(None),
            &crate::workspace_view::tests::Heard::default(),
            &CancellationToken::new(),
            || Err("Bad model.".into()),
            Box::new(|_| Box::pin(async { unreachable!() })),
        )
        .await;
        assert_eq!(
            result,
            HarnessResult::new(Status::Failed, "The run failed: Bad model.")
        );
        assert!(provider.created.lock().unwrap().is_empty());
        let stop = CancellationToken::new();
        stop.cancel();
        let result = run_in_sandbox(
            &provider,
            "i",
            "h",
            &run(None),
            &crate::workspace_view::tests::Heard::default(),
            &stop,
            || Ok(()),
            Box::new(|_| Box::pin(async { unreachable!() })),
        )
        .await;
        assert_eq!(
            result,
            HarnessResult::new(Status::Stopped, "Stopped before it started.")
        );
    }

    #[tokio::test]
    async fn removes_the_sandbox_when_the_agent_fails() {
        let provider = FakeProvider::default();
        let result = run_in_sandbox(
            &provider,
            "i",
            "h",
            &run(None),
            &crate::workspace_view::tests::Heard::default(),
            &CancellationToken::new(),
            || Ok(()),
            Box::new(|_| Box::pin(async { Err("The agent closed the connection.".to_string()) })),
        )
        .await;
        assert_eq!(
            result,
            HarnessResult::new(
                Status::Failed,
                "The run failed: The agent closed the connection."
            )
        );
        assert!(provider.sandbox().is_stopped());
    }

    // --- The run's repo checkouts at its end -------------------------------------------------

    /// How a run with a checkout ends, for `pushes_leftover_work_however_the_agent_ended`.
    #[derive(Clone, Copy, Debug)]
    enum End {
        Finished,
        Failed,
        /// The agent's connection broke: the run fails.
        Broke,
        Stopped,
        Parked,
        /// A move's stop: it saves as "WIP: moved from <place>" instead.
        Moved,
        /// The checkout itself failed, before the agent started.
        NoCheckout,
    }

    /// A run with one checkout, ended as `end` says: its result, and the commit message of each
    /// time the end-of-run push phase (`PUSH`) ran in its sandbox, in order.
    async fn ended_with_a_checkout(
        run_id: &str,
        end: End,
        push_says: &'static str,
    ) -> (HarnessResult, Vec<String>) {
        let (result, finishes) = ended_under(None, run_id, end, push_says).await;
        (
            result,
            finishes.into_iter().map(|args| args[7].clone()).collect(),
        )
    }

    /// `ended_with_a_checkout` with the run's live rules (`live`), and each `PUSH`'s whole
    /// command.
    async fn ended_under(
        live: Option<crate::rules::LiveRules>,
        run_id: &str,
        end: End,
        push_says: &'static str,
    ) -> (HarnessResult, Vec<Vec<String>>) {
        use crate::git_worktree::{CHECK_OUT, COMMIT, PUSH};
        let provider = FakeProvider::default();
        let refuses = matches!(end, End::NoCheckout);
        *provider.configure.lock().unwrap() = Box::new(move |sandbox| {
            *sandbox.on_exec.lock().unwrap() = Some(Box::new(move |command, _options| {
                let said = |exit_code: i64, stdout: &str, stderr: &str| {
                    Some(crate::sandbox::ExecResult {
                        exit_code,
                        stdout: stdout.as_bytes().to_vec(),
                        stderr: stderr.into(),
                        truncated: false,
                    })
                };
                match command.get(2).map(String::as_str) {
                    Some(script) if script == CHECK_OUT && refuses => {
                        said(128, "", "fatal: the remote end hung up")
                    }
                    Some(script) if script == CHECK_OUT => said(0, "checked-out origin/main\n", ""),
                    Some(script) if script == COMMIT || script == PUSH => said(0, push_says, ""),
                    _ if command.first().map(String::as_str) == Some("git") => {
                        said(0, "0123456789abcdef0123456789abcdef01234567\n", "")
                    }
                    _ => None,
                }
            }));
        });
        crate::git_worktree::register(run_id, vec![crate::git_worktree::tests::checkout("app")]);
        if matches!(end, End::Moved) {
            crate::git_worktree::mark_moved(run_id, "alex-server");
        }
        let stop = CancellationToken::new();
        let stopping = stop.clone();
        let mut run = run(None);
        run.run_id = run_id.into();
        run.live_rules = live;
        let result = run_in_sandbox(
            &provider,
            "otterflo-sandbox:agent-test",
            crate::protocol::BUILT_IN_HARNESS,
            &run,
            &crate::workspace_view::tests::Heard::default(),
            &stop,
            || Ok(()),
            Box::new(move |_sandbox| {
                Box::pin(async move {
                    let outcome = |status: Status, summary: &str| {
                        Ok(Outcome {
                            status,
                            summary: summary.into(),
                            notes: Vec::new(),
                        })
                    };
                    match end {
                        End::Finished => outcome(Status::Finished, "Fixed the login page."),
                        End::Failed => outcome(Status::Failed, "The tests still fail."),
                        End::Broke => Err("The agent closed the connection.".to_string()),
                        End::Stopped | End::Moved => {
                            stopping.cancel();
                            outcome(Status::Stopped, "Stopped.")
                        }
                        End::Parked => outcome(Status::Parked, "Waiting for my helpers."),
                        End::NoCheckout => unreachable!("the agent never starts"),
                    }
                })
            }),
        )
        .await;
        let finishes = provider
            .sandbox()
            .execs
            .lock()
            .unwrap()
            .iter()
            .filter(|command| command.get(2).map(String::as_str) == Some(PUSH))
            .cloned()
            .collect();
        crate::git_worktree::forget(run_id);
        crate::git_worktree::forget_moved(run_id);
        (result, finishes)
    }

    /// contracts/github.md, "Checkouts": what the agent left in its checkout is committed with the
    /// run's message and its branch pushed when it finished, failed or was stopped, so a task's
    /// draft pull request has it; a push that didn't go (a stopped run can't ask) is a note. A lead
    /// that parks keeps its work for its next turn, a move's stop saves it as its own WIP, and a
    /// run whose checkout was never made has nothing of the agent's to push.
    #[tokio::test]
    async fn pushes_leftover_work_however_the_agent_ended() {
        let pushed = "committed\npushed 1\n";
        for (end, status) in [
            (End::Finished, Status::Finished),
            (End::Failed, Status::Failed),
            (End::Broke, Status::Failed),
            (End::Stopped, Status::Stopped),
        ] {
            let (result, messages) =
                ended_with_a_checkout(&format!("run-end-{end:?}"), end, pushed).await;
            assert_eq!(result.status, status, "{end:?}");
            assert_eq!(messages, ["DEV-12 Fix login"], "{end:?}");
            assert!(result.notes.is_empty(), "{end:?}: {:?}", result.notes);
        }
        // Under Ask, a stopped run's push is refused: the work stays committed, and the summary says so.
        let (result, messages) = ended_with_a_checkout(
            "run-end-stopped-asking",
            End::Stopped,
            "committed\npush failed (the run stopped before anyone answered)\n",
        )
        .await;
        assert_eq!(result.status, Status::Stopped);
        assert_eq!(messages, ["DEV-12 Fix login"]);
        assert_eq!(
            result.notes,
            [
                "The branch otterflo/DEV-12-fix-login was not pushed to acme/app: the run stopped before anyone answered."
            ]
        );
        // A parked lead pushes nothing.
        let (result, messages) = ended_with_a_checkout("run-end-parked", End::Parked, pushed).await;
        assert_eq!(result.status, Status::Parked);
        assert!(messages.is_empty());
        // A move's stop: once, as its WIP.
        let (_, messages) = ended_with_a_checkout("run-end-moved", End::Moved, pushed).await;
        assert_eq!(messages, ["WIP: moved from alex-server"]);
        // A checkout that failed: the run fails, and nothing is committed or pushed.
        let (result, messages) =
            ended_with_a_checkout("run-end-no-checkout", End::NoCheckout, pushed).await;
        assert_eq!(result.status, Status::Failed);
        assert!(
            result.summary.contains("acme/app could not be checked out"),
            "{}",
            result.summary
        );
        assert!(messages.is_empty());
    }

    /// contracts/github.md, "Checkouts": a stopped run asks nobody, whatever stopped it. Under
    /// Ask, its end commits and refuses the push itself (`PUSH`'s reason), so no card waits on a
    /// server's API for a run that is over; under Allowed it pushes, and a run that finished under
    /// Ask still asks through the proxy.
    #[tokio::test]
    async fn a_stopped_runs_end_refuses_its_push_under_ask_before_anyone_is_asked() {
        use crate::rules::{LiveRules, Rule, Rules};
        let live = |rule: Rule| {
            let mut rules = Rules::new();
            rules.set("git_push", rule);
            Some(LiveRules::new(rules, None))
        };
        let refusal = |finishes: &[Vec<String>]| -> Vec<String> {
            finishes.iter().map(|args| args[10].clone()).collect()
        };
        let refused = "committed\npush failed (the run stopped before anyone answered)\n";
        let (result, finishes) = ended_under(
            live(Rule::Ask),
            "run-end-stopped-ask",
            End::Stopped,
            refused,
        )
        .await;
        assert_eq!(
            refusal(&finishes),
            [crate::git_worktree::STOPPED_BEFORE_ANSWER]
        );
        assert_eq!(
            result.notes,
            [
                "The branch otterflo/DEV-12-fix-login was not pushed to acme/app: the run stopped before anyone answered."
            ]
        );
        let pushed = "committed\npushed 1\n";
        for (rule, end, id) in [
            (Rule::Allowed, End::Stopped, "run-end-stopped-allowed"),
            (Rule::Off, End::Stopped, "run-end-stopped-off"),
            (Rule::Ask, End::Finished, "run-end-finished-ask"),
            (Rule::Ask, End::Failed, "run-end-failed-ask"),
        ] {
            let (_, finishes) = ended_under(live(rule), id, end, pushed).await;
            assert_eq!(refusal(&finishes), [""], "{rule:?} {end:?}");
        }
    }

    // --- Saving where others can read, once the run used its person's own account ----------

    /// The run's storage token as the API answers it; `asking`: with `sharedWrites`, as once the
    /// run used its person's own Gmail.
    fn token(token: &str, asking: bool) -> StorageToken {
        StorageToken {
            token: token.into(),
            expires_at: (chrono::Utc::now() + chrono::Duration::minutes(10)).to_rfc3339(),
            shared_writes: asking.then(sam_taylors_gmail),
        }
    }

    /// A run on /Sales whose storage tokens come from `api`, the first being `token-before`, and
    /// the storage it saves to, where `token-read` reads and can't write.
    async fn sales_run(api: &Arc<TokenApi>) -> (FakeStorage, HarnessRun) {
        let storage = FakeStorage::default();
        storage.with(|s| {
            s.add_file("/Sales/plan.md", "# Plan");
            s.read_only.push(("token-read".into(), "/".into()));
        });
        *api.answer.lock().unwrap() = Ok(token("token-before", false));
        let files = HarnessFiles {
            storage_url: storage.serve().await,
            folder: "/Sales".into(),
            tokens: Arc::new(crate::coding::StorageTokens::new(api.clone(), "run-1")),
            retry: workspace::DEFAULT_RETRY,
        };
        (storage, run(Some(files)))
    }

    /// The agent changes plan.md and writes notes/calls.md; meanwhile the run reads its person's
    /// own Gmail, and the API's tokens are `then` from there on.
    fn agent_then(api: &Arc<TokenApi>, then: StorageToken) -> Agent<'static> {
        let api = api.clone();
        Box::new(move |sandbox| {
            Box::pin(async move {
                sandbox
                    .write_files(vec![
                        crate::sandbox::SandboxFile::new("plan.md", "# Plan v2"),
                        crate::sandbox::SandboxFile::new("notes/calls.md", "Calls"),
                    ])
                    .await
                    .unwrap();
                *api.answer.lock().unwrap() = Ok(then);
                Ok(Outcome {
                    status: Status::Finished,
                    summary: "Planned.".into(),
                    notes: Vec::new(),
                })
            })
        })
    }

    /// The tokens storage got its writes with, in order.
    fn write_tokens(storage: &FakeStorage) -> Vec<String> {
        storage.with(|s| {
            s.requests
                .iter()
                .filter(|r| r.0 != "GET")
                .map(|r| r.2.clone().unwrap_or_default())
                .collect()
        })
    }

    /// The token at save time says the run's writes to places others can read wait for its
    /// person's OK, and can't write: storage refuses the changed and the new file, one
    /// `save_shared` card names them, the person allows, and a second save-back saves them with
    /// the token minted after the OK.
    #[tokio::test]
    async fn asks_once_before_saving_where_others_can_read_and_saves_once_allowed() {
        let api = TokenApi::new();
        let (storage, run) = sales_run(&api).await;
        let allowed = api.clone();
        let person = Person::allowing(move || {
            *allowed.answer.lock().unwrap() = Ok(token("token-write", false));
        });
        let provider = FakeProvider::default();
        let result = run_in_sandbox(
            &provider,
            "otterflo-sandbox:test",
            "opencode",
            &run,
            &person,
            &CancellationToken::new(),
            || Ok(()),
            agent_then(&api, token("token-read", true)),
        )
        .await;
        assert_eq!(result.status, Status::Finished);
        assert_eq!(
            result.changed_files,
            ["/Sales/notes/calls.md", "/Sales/plan.md"]
        );
        assert!(result.skipped.is_empty(), "{:?}", result.skipped);
        assert_eq!(result.save_error, None);
        let asked = person.asked();
        assert_eq!(asked.len(), 1);
        let shared = sam_taylors_gmail();
        assert_eq!(asked[0].tool, SAVE_SHARED);
        assert_eq!(
            (asked[0].title.as_str(), asked[0].details.as_str()),
            (shared.title.as_str(), shared.details.as_str())
        );
        assert_eq!(
            asked[0].input,
            json!({ "files": ["/Sales/notes/calls.md", "/Sales/plan.md"], "fileCount": 2 })
        );
        // The copy's token, the first save-back's (asked for when it began, so never the copy's)
        // and the second's, after the OK.
        assert_eq!(api.asked.load(Ordering::SeqCst), 3);
        assert_eq!(
            write_tokens(&storage),
            [
                "token-read",
                "token-read",
                "token-write",
                "token-write",
                "token-write"
            ]
        );
        storage.with(|s| {
            assert_eq!(s.text("/Sales/plan.md").as_deref(), Some("# Plan v2"));
            assert_eq!(s.text("/Sales/notes/calls.md").as_deref(), Some("Calls"));
        });
        assert!(provider.sandbox().is_stopped());
    }

    /// No, no answer in time, or a run stopped before one: nothing more is tried, and each file
    /// says why it isn't saved.
    #[tokio::test]
    async fn leaves_the_files_unsaved_saying_why_without_the_persons_ok() {
        let no = |expired| {
            Some(ApprovalDecision {
                decision: Decision::Deny,
                message: Some("Not in Sales.".into()),
                expired,
            })
        };
        let needs_ok = "Not saved: this run read Sam Taylor's own account, and saving it where others can read it needs their OK.";
        for (answer, reason) in [
            (no(false), needs_ok),
            (no(true), NOBODY_ANSWERED),
            (None, needs_ok),
        ] {
            let api = TokenApi::new();
            let (storage, run) = sales_run(&api).await;
            let person = Person::answering(answer, || {});
            let provider = FakeProvider::default();
            let result = run_in_sandbox(
                &provider,
                "otterflo-sandbox:test",
                "opencode",
                &run,
                &person,
                &CancellationToken::new(),
                || Ok(()),
                agent_then(&api, token("token-read", true)),
            )
            .await;
            assert_eq!(result.status, Status::Finished);
            assert!(
                result.changed_files.is_empty(),
                "{:?}",
                result.changed_files
            );
            assert_eq!(
                result.skipped,
                [
                    ("/Sales/plan.md".to_string(), reason.to_string()),
                    ("/Sales/notes/calls.md".to_string(), reason.to_string())
                ]
            );
            assert_eq!(person.asked().len(), 1);
            // No second save-back, so no token after the first's.
            assert_eq!(api.asked.load(Ordering::SeqCst), 2);
            assert_eq!(write_tokens(&storage), ["token-read", "token-read"]);
            storage.with(|s| {
                assert_eq!(s.text("/Sales/plan.md").as_deref(), Some("# Plan"));
                assert!(!s.exists("/Sales/notes"));
            });
        }
    }

    /// A token without `sharedWrites` at save time: one save-back, with that token, as before; no
    /// card, and storage's own reason for a file it refuses.
    #[tokio::test]
    async fn without_shared_writes_saves_once_with_the_token_of_the_moment_and_asks_nothing() {
        let api = TokenApi::new();
        let (storage, run) = sales_run(&api).await;
        let person = Person::allowing(|| {});
        let result = run_in_sandbox(
            &FakeProvider::default(),
            "otterflo-sandbox:test",
            "opencode",
            &run,
            &person,
            &CancellationToken::new(),
            || Ok(()),
            agent_then(&api, token("token-now", false)),
        )
        .await;
        assert_eq!(
            result.changed_files,
            ["/Sales/notes/calls.md", "/Sales/plan.md"]
        );
        assert!(person.asked().is_empty());
        assert_eq!(api.asked.load(Ordering::SeqCst), 2);
        assert_eq!(
            write_tokens(&storage),
            ["token-now", "token-now", "token-now"]
        );

        // A token that can't write, without `sharedWrites`: storage's reason, and nothing asked.
        let api = TokenApi::new();
        let (_storage, run) = sales_run(&api).await;
        let result = run_in_sandbox(
            &FakeProvider::default(),
            "otterflo-sandbox:test",
            "opencode",
            &run,
            &person,
            &CancellationToken::new(),
            || Ok(()),
            agent_then(&api, token("token-read", false)),
        )
        .await;
        assert!(result.changed_files.is_empty());
        let refusal = "You can't change this team folder".to_string();
        assert_eq!(
            result.skipped,
            [
                ("/Sales/plan.md".to_string(), refusal.clone()),
                ("/Sales/notes/calls.md".to_string(), refusal)
            ]
        );
        assert!(person.asked().is_empty());
        assert_eq!(api.asked.load(Ordering::SeqCst), 2);
    }

    /// The second save-back's word stands for each path it names; what either saved counts once.
    #[test]
    fn two_save_backs_read_as_one() {
        let path = |name: &str| format!("/Sales/{name}");
        let refused = "You can't change this team folder".to_string();
        let link = (path("link"), "Symbolic links are not saved.".to_string());
        let conflict = (
            path("c.md"),
            "Someone saved version 3 during the run.".to_string(),
        );
        let first = SaveResult {
            saved: vec![path("a.md"), path("Brief.md")],
            created: vec![path("new.md")],
            deleted: vec![path("old.md")],
            conflicts: vec![conflict.clone()],
            skipped: vec![
                (path("plan.md"), refused.clone()),
                link.clone(),
                (
                    path("Brief.md"),
                    format!("Kept as /Sales/brief.md, but not renamed: {refused}"),
                ),
            ],
            notes: vec!["Kept the icon line.".into()],
            refused: vec![path("plan.md")],
        };
        let again = SaveResult {
            saved: vec![path("Brief.md"), path("plan.md")],
            created: Vec::new(),
            deleted: vec![path("old.md")],
            conflicts: vec![conflict.clone()],
            skipped: vec![link.clone()],
            notes: vec!["Kept the icon line.".into()],
            refused: Vec::new(),
        };
        assert_eq!(
            merged(first, again),
            SaveResult {
                saved: vec![path("Brief.md"), path("a.md"), path("plan.md")],
                created: vec![path("new.md")],
                deleted: vec![path("old.md")],
                conflicts: vec![conflict],
                skipped: vec![link],
                notes: vec!["Kept the icon line.".into()],
                refused: Vec::new(),
            }
        );
    }
}
