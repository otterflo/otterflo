//! The harness interface (contracts/agent-runs.md, "Agent kinds") and what every harness does
//! around its agent: make the sandbox, copy the run's folder in, run the agent, save the changed
//! files back and remove the sandbox. The runner enforces budgets itself, so a harness keeps
//! none.

use crate::protocol::Decision;
use crate::rules::Rules;
use crate::sandbox::{CreateOptions, Sandbox, SandboxNetwork, SandboxProvider};
use crate::sessions::{self, Lease, SessionSpec};
use crate::storage::{StorageClient, Tokens};
use crate::workspace::{self, Snapshot};
use async_trait::async_trait;
use futures::future::BoxFuture;
use serde_json::Value;
use std::collections::BTreeMap;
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
    /// By tool name, with `*` as the default.
    pub rules: Rules,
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
}

#[derive(Clone, Debug, PartialEq)]
pub struct ApprovalRequest {
    /// The rule key: what `always_allow` saves a rule for.
    pub tool: String,
    pub title: String,
    /// One plain sentence.
    pub details: String,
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
/// without making a sandbox.
pub async fn run_in_sandbox(
    provider: &dyn SandboxProvider,
    image: &str,
    harness: &str,
    run: &HarnessRun,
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
    let worked: Result<Outcome, String> = async {
        if let Some(view) = &view {
            mounted = Some(
                crate::workspace_view::mount(sandbox.clone(), view.clone(), harness, run).await?,
            );
        } else if let Some(files) = &run.files {
            let client = StorageClient::new(&files.storage_url, files.tokens.clone());
            match lease.as_mut().and_then(|lease| lease.snapshot.take()) {
                // A session's later run: the copy it has, brought up to date first.
                Some(synced) => {
                    let synced = snapshot.insert(synced);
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
                        workspace::copy_in(
                            &client,
                            sandbox.as_ref(),
                            &files.folder,
                            &run.workdir,
                            workspace::DEFAULT_LIMITS,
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
        // Their dependencies, restored from a cache or installed, before the agent starts. It
        // never fails the run (contracts/agent-runs.md, "Dependency caches").
        crate::dep_cache::prepare(sandbox.as_ref(), &run.run_id, stop).await;
        if stop.is_cancelled() {
            return Ok(Outcome {
                status: Status::Stopped,
                summary: "Stopped.".into(),
                notes: Vec::new(),
            });
        }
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

    // A finished run's leftover work in its repo checkouts is committed, and their branches pushed
    // through the git proxy, which asks the person first (contracts/github.md, "Checkouts"). A
    // parked lead pushes nothing: its checkouts stay in its session's sandbox for its next turn.
    let finished = result.status == Status::Finished && !stop.is_cancelled();
    let pushed = crate::git_worktree::finish(
        sandbox.as_ref(),
        &run.run_id,
        &run.workdir,
        finished,
        snapshot.as_ref(),
    )
    .await;
    result.notes.extend(pushed);
    // A move's stop saves the code first: what is uncommitted is committed as "WIP: moved from
    // <place>", and the branches are pushed, so the next place starts from them
    // (contracts/github.md, "Moving keeps the code"). The report goes on `run.finished`.
    if stop.is_cancelled()
        && let Some(from) = crate::git_worktree::moved_from(&run.run_id)
    {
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
    let mut keep = false;
    let saved = match (&mounted, &storage, &mut snapshot) {
        // The view's daemon saves its draft back (contracts/workspace-view.md, "Runs").
        (Some(view), _, _) => {
            // On a person's cloud machine, files holding token-shaped text are never saved.
            let refused = crate::machines::refuse_token_files(&run.run_id, sandbox.as_ref()).await;
            let saved = view.save_back().await.map(|mut saved| {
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
            Some(
                workspace::save_back(
                    storage,
                    sandbox.as_ref(),
                    snapshot,
                    workspace::DEFAULT_LIMITS,
                    retry,
                )
                .await,
            )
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
    use crate::sandbox::testing::FakeProvider;
    use crate::storage::testing::{FakeStorage, tokens};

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
}
