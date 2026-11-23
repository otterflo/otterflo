//! The harness interface (contracts/agent-runs.md, "Agent kinds") and what every harness does
//! around its agent: make the sandbox, copy the run's folder in, run the agent, save the changed
//! files back and remove the sandbox. Ported from packages/sandbox (`types.ts` and
//! `harness/lifecycle.ts`). The runner enforces budgets itself, so a harness keeps none.

use crate::protocol::Decision;
use crate::rules::Rules;
use crate::sandbox::{CreateOptions, Sandbox, SandboxNetwork, SandboxProvider};
use crate::storage::{StorageClient, Tokens};
use crate::workspace::{self, Limits, Snapshot};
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
}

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

#[derive(Clone, Debug, PartialEq)]
pub enum HarnessEvent {
    Delta(String),
    StepStarted {
        step_id: String,
        name: String,
        server: String,
        title: String,
    },
    StepFinished {
        step_id: String,
        status: StepStatus,
        summary: String,
    },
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
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HarnessResult {
    pub status: Status,
    pub summary: String,
    pub changed_files: Vec<String>,
    pub conflicts: Vec<String>,
}

impl HarnessResult {
    fn new(status: Status, summary: impl Into<String>) -> Self {
        Self {
            status,
            summary: summary.into(),
            changed_files: Vec::new(),
            conflicts: Vec::new(),
        }
    }
}

/// What an agent reports when it is done.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Outcome {
    pub status: Status,
    pub summary: String,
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

/// Runs `agent` in a fresh sandbox with the run's files, and always cleans up. `prepare` runs
/// before anything is made, so a run that can't work fails without making a sandbox.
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
    labels.insert("dev.otterflo.run".into(), run.run_id.clone());
    labels.insert("dev.otterflo.harness".into(), harness.into());
    let created = provider
        .create(CreateOptions {
            image: image.into(),
            network: Some(run.network),
            workdir: Some(run.workdir.clone()),
            labels,
            ..Default::default()
        })
        .await;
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

    let mut storage: Option<StorageClient> = None;
    let mut snapshot: Option<Snapshot> = None;
    let worked: Result<Outcome, String> = async {
        if let Some(files) = &run.files {
            let client = StorageClient::new(&files.storage_url, files.tokens.clone());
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
            storage = Some(client);
        }
        if stop.is_cancelled() {
            return Ok(Outcome {
                status: Status::Stopped,
                summary: "Stopped.".into(),
            });
        }
        agent(sandbox.clone()).await
    }
    .await;
    let mut result = match worked {
        Ok(outcome) => HarnessResult::new(outcome.status, outcome.summary),
        Err(_) if stop.is_cancelled() => HarnessResult::new(Status::Stopped, "Stopped."),
        Err(error) => {
            tracing::warn!("Run {}: {}", run.run_id, error);
            HarnessResult::new(Status::Failed, format!("The run failed: {error}"))
        }
    };

    if let (Some(storage), Some(snapshot)) = (&storage, &mut snapshot) {
        match workspace::save_back(
            storage,
            sandbox.as_ref(),
            snapshot,
            Limits {
                ..workspace::DEFAULT_LIMITS
            },
        )
        .await
        {
            Ok(saved) => {
                let mut changed: Vec<String> = saved
                    .saved
                    .iter()
                    .chain(saved.created.iter())
                    .cloned()
                    .collect();
                changed.sort();
                let mut notes = Vec::new();
                if !saved.conflicts.is_empty() {
                    let paths: Vec<&str> = saved
                        .conflicts
                        .iter()
                        .map(|(path, _)| path.as_str())
                        .collect();
                    notes.push(format!(
                        "Not saved, because someone else changed them during the run: {}.",
                        paths.join(", ")
                    ));
                }
                if !saved.skipped.is_empty() {
                    let items: Vec<String> = saved
                        .skipped
                        .iter()
                        .map(|(path, reason)| format!("{path} ({reason})"))
                        .collect();
                    notes.push(format!("Not saved: {}.", items.join(", ")));
                }
                if !saved.deleted.is_empty() {
                    notes.push(format!(
                        "Deleted in the sandbox but kept in the workspace: {}.",
                        saved.deleted.join(", ")
                    ));
                }
                if !notes.is_empty() {
                    result.summary = format!("{}\n\n{}", result.summary, notes.join("\n"));
                }
                result.changed_files = changed;
                result.conflicts = saved.conflicts.into_iter().map(|(path, _)| path).collect();
            }
            Err(error) => {
                tracing::warn!(
                    "Run {}: could not save the changed files: {error}",
                    run.run_id
                );
                if result.status == Status::Finished {
                    result.status = Status::Failed;
                }
                result.summary = format!(
                    "{}\n\nThe changed files could not be saved: {error}",
                    result.summary
                );
            }
        }
    }
    if let Err(error) = sandbox.stop().await {
        tracing::warn!(
            "Run {}: could not remove the sandbox: {}",
            run.run_id,
            error.message
        );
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
            },
            mcp_servers: vec![],
            rules: Rules::new(),
            files,
            network: SandboxNetwork::Internal,
            labels: BTreeMap::from([("dev.otterflo.runner".to_string(), "runner-a".to_string())]),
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
                        String::from_utf8(sandbox.read_file("README.md").await.unwrap()).unwrap();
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
        assert_eq!(
            result.summary,
            "Added docs.\n\nNot saved, because someone else changed them during the run: /Engineering/api/src/index.ts."
        );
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
