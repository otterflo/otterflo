//! The product API's internal routes for runners (`Authorization: Bearer <AGENTS_SERVICE_TOKEN>`),
//! as contracts/agent-runs.md has them under "Runner protocol".

use crate::protocol::{Decision, RunContext};
use crate::proxy::{Lender, Refusal};
use async_trait::async_trait;
use serde::Deserialize;
use std::sync::Arc;
use std::time::Duration;

/// The API answered with an error. `status` 0: it could not be reached.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
#[error("{message}")]
pub struct ApiError {
    pub status: u16,
    pub message: String,
}

impl ApiError {
    /// Worth trying again: the API was down, answered 5xx, or asked to slow down (429, a remote
    /// runner's rate limit).
    pub fn transient(&self) -> bool {
        self.status == 0 || self.status == 429 || self.status >= 500
    }
}

/// `POST /internal/runs/:runId/approvals/:approvalId/expire`.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct ExpiredApproval {
    pub status: String,
    pub decision: Option<Decision>,
    pub message: Option<String>,
    #[serde(default)]
    pub expired: u32,
}

/// `POST /internal/runs/:runId/spend/borrow`: the slice the run got (contracts/spend.md, "Slices").
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpendGrant {
    pub granted_cents: f64,
    #[serde(default)]
    pub borrowed_cents: f64,
    #[serde(default)]
    pub held_cents: f64,
}

/// `POST /internal/runs/:runId/spend/release`: what the run gave back, and what it borrowed and
/// holds after it (contracts/spend.md, "Slices").
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpendRelease {
    #[serde(default)]
    pub released_cents: f64,
    #[serde(default)]
    pub borrowed_cents: f64,
    #[serde(default)]
    pub held_cents: f64,
}

/// Why a borrow got no slice.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BorrowError {
    /// A budget refused it (`403` `budget_spent`): the API's message for the agent, the line for
    /// the run's summary, and whether only other runs' holds are short of it now (`retryable`).
    Refused {
        message: String,
        summary: String,
        retryable: bool,
    },
    /// The API couldn't be reached, or answered something else.
    Failed(ApiError),
}

/// The body of `turn-ended` (contracts/agent-swarms.md, "Runner protocol"): the turn that ended,
/// and the run's totals so far, all its turns together.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnEnded {
    /// 1 for the run's first prompt, one more for each prompt Otterflo sent after it; a woken
    /// lead's first is its context's `wake.turn`.
    pub turn: u64,
    /// The agent's (ACP `stopReason`).
    pub stop_reason: String,
    pub usage: TurnUsage,
    /// What the run reported spent to the model proxy so far, in cents.
    pub spent_cents: f64,
    /// The turn's last text, or None.
    pub summary: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnUsage {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cost_cents: Option<f64>,
    /// Whole seconds of working time.
    pub working_seconds: u64,
}

/// What `turn-ended` answers: what the runner does next. Its `Debug` never shows a prompt's text
/// (a person's message, a card's answer): only its length.
#[derive(Clone, PartialEq, Eq)]
pub enum TurnAnswer {
    /// The run ends as before.
    Finish,
    /// The agent is prompted again in the same session with this text.
    Prompt(String),
    /// Helpers still go: the run parks, holding nothing, until the API wakes it.
    Park,
}

impl TurnAnswer {
    /// `{ next: "finish" | "prompt" | "park", text? }`. A prompt without text, or a `next` this
    /// runner doesn't know, finishes the run: it never waits on an answer it can't read.
    pub fn parse(body: &[u8]) -> Option<TurnAnswer> {
        let value: serde_json::Value = serde_json::from_slice(body).ok()?;
        match value.get("next").and_then(|next| next.as_str())? {
            "finish" => Some(TurnAnswer::Finish),
            "park" => Some(TurnAnswer::Park),
            "prompt" => value
                .get("text")
                .and_then(|text| text.as_str())
                .filter(|text| !text.trim().is_empty())
                .map(|text| TurnAnswer::Prompt(text.to_string())),
            _ => None,
        }
    }

    /// What the logs say of it: its kind, and a prompt's length in characters, never its text.
    pub fn logged(&self) -> String {
        match self {
            TurnAnswer::Finish => "finish".into(),
            TurnAnswer::Park => "park".into(),
            TurnAnswer::Prompt(text) => format!("prompt, {}", characters(text)),
        }
    }
}

fn characters(text: &str) -> String {
    match text.chars().count() {
        1 => "1 character".into(),
        count => format!("{count} characters"),
    }
}

impl std::fmt::Debug for TurnAnswer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            TurnAnswer::Finish => f.write_str("Finish"),
            TurnAnswer::Park => f.write_str("Park"),
            TurnAnswer::Prompt(text) => write!(f, "Prompt(<{}>)", characters(text)),
        }
    }
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageToken {
    pub token: String,
    pub expires_at: String,
    /// Present while the run's writes to places others can read wait for a person's OK: the run
    /// used its person's own account, so the token can't write there, and this is what the card
    /// that asks says. None from an API before it.
    #[serde(default)]
    pub shared_writes: Option<SharedWrites>,
}

/// `sharedWrites` beside a run's storage token: the card (tool `save_shared`) that asks the run's
/// person before its changes are saved where others can read them.
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct SharedWrites {
    pub title: String,
    pub details: String,
}

/// Waits between tries while the API is down: about a minute in all, so a restart of the API
/// doesn't fail a run.
pub const RETRY_DELAYS: [Duration; 9] = [
    Duration::from_millis(500),
    Duration::from_secs(1),
    Duration::from_secs(2),
    Duration::from_secs(4),
    Duration::from_secs(8),
    Duration::from_secs(10),
    Duration::from_secs(10),
    Duration::from_secs(10),
    Duration::from_secs(15),
];

/// What a run needs from the API, so tests can stand in for it.
#[async_trait]
pub trait Api: Send + Sync {
    async fn context(&self, run_id: &str) -> Result<RunContext, ApiError>;
    async fn storage_token(&self, run_id: &str) -> Result<StorageToken, ApiError>;
    async fn expire_approval(
        &self,
        run_id: &str,
        approval_id: &str,
    ) -> Result<ExpiredApproval, ApiError>;
    /// Borrows a slice of the run's money from the budgets that charge it.
    async fn borrow_spend(
        &self,
        run_id: &str,
        spent_cents: f64,
        min_cents: f64,
        want_cents: f64,
    ) -> Result<SpendGrant, BorrowError> {
        let _ = (run_id, spent_cents, min_cents, want_cents);
        Err(BorrowError::Failed(ApiError {
            status: 501,
            message: "This API does not lend runs money.".into(),
        }))
    }
    /// Gives back what the run borrowed beyond `spent_cents + keep_cents`.
    async fn release_spend(
        &self,
        run_id: &str,
        spent_cents: f64,
        keep_cents: f64,
    ) -> Result<SpendRelease, ApiError> {
        let _ = (run_id, spent_cents, keep_cents);
        Err(ApiError {
            status: 501,
            message: "This API does not lend runs money.".into(),
        })
    }
    /// Says what became of a session's sandbox (`POST /internal/sessions/:sessionId/state`,
    /// contracts/agent-runs.md, "Sessions"): `resuming`, `ready`, `paused` or `gone`, with the
    /// reason for `gone`. Tried once: the next report says it again.
    async fn session_state(
        &self,
        session_id: &str,
        state: &str,
        sandbox_id: Option<&str>,
        reason: Option<&str>,
    ) -> Result<(), ApiError> {
        let _ = (session_id, state, sandbox_id, reason);
        Ok(())
    }
    /// Says what became of a person's cloud machine (`POST /internal/machines/:machineId/state`,
    /// contracts/agent-runs.md, "The account"): its state, its sign-in and the account's method,
    /// email, plan and when the sign-in ends. Tried once: the next report says it again.
    async fn machine_state(
        &self,
        machine_id: &str,
        body: &serde_json::Value,
    ) -> Result<(), ApiError> {
        let _ = (machine_id, body);
        Ok(())
    }
    /// A storage token for a session's folder (`POST /internal/sessions/:sessionId/storage-token`),
    /// to save an evicted sandbox's unsaved edits (contracts/agent-runs.md, "Paused cap").
    async fn session_storage_token(&self, session_id: &str) -> Result<StorageToken, ApiError> {
        let _ = session_id;
        Err(ApiError {
            status: 501,
            message: "This API gives sessions no storage tokens.".into(),
        })
    }
    /// Where the git proxy fetches from and pushes to for one of a run's repos, with the header it
    /// adds (`POST /internal/runs/:runId/github/upstream`, contracts/github.md).
    async fn git_upstream(&self, run_id: &str, mount_id: &str) -> Result<GitUpstream, ApiError> {
        let _ = (run_id, mount_id);
        Err(ApiError {
            status: 501,
            message: "This runner's API doesn't serve repos.".into(),
        })
    }
    /// The git proxy pushed a run's branch (`POST /internal/runs/:runId/github/pushes`).
    async fn git_pushed(&self, run_id: &str, push: &serde_json::Value) -> Result<(), ApiError> {
        let _ = (run_id, push);
        Ok(())
    }
    /// The run made the conversation's branch in one of its checkouts, or pushed it
    /// (`POST /internal/runs/:runId/github/branches`, contracts/github.md, "Checkouts"): told once
    /// per repo per run, for a repo whose context said `branchMade: false`. The API answers
    /// `{ mountId, branch, baseBranch }`.
    async fn git_branch_made(
        &self,
        run_id: &str,
        mount_id: &str,
        branch: &str,
    ) -> Result<(), ApiError> {
        let _ = (run_id, mount_id, branch);
        Ok(())
    }
    /// A server's run, for the deployment's git proxy to take its tokens
    /// (`GET /internal/runs/:runId/github/remote?scopes=1`, contracts/run-locations.md, "Repos
    /// on a server"): `404` for any run that isn't a server's, `409` once it ended. `scopes=1`
    /// says the proxy holds a helper's pushes to its scope, so the API lists a helper's repos
    /// (contracts/github.md, "Agents a run starts"). Never log it.
    async fn git_remote_run(&self, run_id: &str) -> Result<RemoteGitRun, ApiError> {
        let _ = run_id;
        Err(ApiError {
            status: 501,
            message: "This runner's API doesn't serve servers' runs.".into(),
        })
    }
    /// A push of a server's run that asks (`POST /internal/runs/:runId/github/push-approval`): the
    /// same `git_push` card in its person's Inbox, held until they answer or it expires. `pushed`: a
    /// helper's push's own files, as the proxy checked them against its scope, which the API checks
    /// again (contracts/github.md, "Agents a run starts").
    async fn git_push_approval(
        &self,
        run_id: &str,
        request: &crate::harness::ApprovalRequest,
        pushed: Option<&[String]>,
    ) -> Result<PushAnswer, ApiError> {
        let _ = (run_id, request, pushed);
        Err(ApiError {
            status: 501,
            message: "This runner's API doesn't hold servers' pushes.".into(),
        })
    }
    /// The values of the run's secrets it may have now (`POST /internal/runs/:runId/secrets`,
    /// contracts/secrets.md). They stay in memory: never log them.
    async fn secret_values(
        &self,
        run_id: &str,
        refs: &[String],
    ) -> Result<crate::secrets::SecretValues, ApiError> {
        let _ = (run_id, refs);
        Err(ApiError {
            status: 501,
            message: "This runner's API doesn't serve secrets.".into(),
        })
    }
    /// One turn's changes in one of the run's checkouts (`POST /internal/runs/:runId/turns/:turn/
    /// changes`, a server's runner's with the run's lease; contracts/git-changes.md, "Internal
    /// routes"): the TurnChangesReport as `capture` made it. Sent again for the same turn and
    /// mount, it replaces what the API kept. Never log it: it holds the repo's code.
    async fn git_turn_changes(
        &self,
        run_id: &str,
        turn: u64,
        report: &serde_json::Value,
    ) -> Result<(), ApiError> {
        let _ = (run_id, turn, report);
        Ok(())
    }
    /// What became of a turn the run dropped from its checkout before its agent started
    /// (`POST /internal/runs/:runId/github/undos/:undoId`, contracts/git-changes.md, "Drop"):
    /// `{ state, sha?, files?, message? }`.
    async fn git_undo_reported(
        &self,
        run_id: &str,
        undo_id: &str,
        result: &serde_json::Value,
    ) -> Result<(), ApiError> {
        let _ = (run_id, undo_id, result);
        Ok(())
    }
    /// One of a lead's or a helper's turns ended (`POST /internal/runs/:runId/turn-ended`, a
    /// remote runner's with the run's lease; contracts/agent-swarms.md, "Runner protocol"): the
    /// API says what's next. The same turn again answers the same.
    async fn turn_ended(&self, run_id: &str, ended: &TurnEnded) -> Result<TurnAnswer, ApiError> {
        let _ = (run_id, ended);
        Err(ApiError {
            status: 501,
            message: "This runner's API doesn't take turns.".into(),
        })
    }
}

/// `POST /internal/runs/:runId/github/upstream`. The header stays in memory: never log it.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitUpstream {
    pub repo: String,
    pub upstream_url: String,
    pub authorization: String,
    pub expires_at: String,
}

impl std::fmt::Debug for GitUpstream {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GitUpstream")
            .field("repo", &self.repo)
            .field("upstream_url", &self.upstream_url)
            .field("authorization", &"[hidden]")
            .field("expires_at", &self.expires_at)
            .finish()
    }
}

/// `GET /internal/runs/:runId/github/remote`: a server's run as the deployment's git proxy takes
/// it. Its repos carry their tokens: never log it.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteGitRun {
    pub run_id: String,
    pub runner_id: String,
    /// The run's workspace, when the API says it: the mirrors are kept per workspace.
    #[serde(default)]
    pub workspace_id: Option<String>,
    pub agent: RemoteGitAgent,
    pub person: RemoteGitPerson,
    /// The run's rule for `git_push`: `allowed`, `ask` or `off`; None: no rule, so Allowed.
    #[serde(default)]
    pub git_push: Option<String>,
    /// The run's rule for `git_force_push`, for a push that rewrites the branch: `allowed`, `ask`
    /// or `off`; None: no rule, so Ask (an older API sends none).
    #[serde(default)]
    pub git_force_push: Option<String>,
    /// A helper's scope, as its context's `swarm.helper.scope` has it (contracts/github.md,
    /// "Agents a run starts"): the proxy holds its pushes to it. None for any other run.
    #[serde(default)]
    pub helper_scope: Option<crate::protocol::HelperScope>,
    #[serde(default)]
    pub repos: Vec<crate::git_proxy::RepoContext>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct RemoteGitAgent {
    pub name: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct RemoteGitPerson {
    pub name: String,
}

impl std::fmt::Debug for RemoteGitRun {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RemoteGitRun")
            .field("run_id", &self.run_id)
            .field("runner_id", &self.runner_id)
            .field("git_push", &self.git_push)
            .field("git_force_push", &self.git_force_push)
            .field("helper_scope", &self.helper_scope)
            .field("repos", &self.repos)
            .finish()
    }
}

/// How long the git proxy waits for a push's card: the API holds it up to
/// MCP_APPROVAL_TIMEOUT_SECONDS (at most 540).
pub const PUSH_APPROVAL_WAIT: Duration = Duration::from_secs(11 * 60);

/// The API's answer about a server's push that asks (`POST …/github/push-approval`).
#[derive(Clone, Debug)]
pub struct PushAnswer {
    pub decision: crate::harness::ApprovalDecision,
    /// Otterflo refused the push itself, asking nobody (contracts/github.md, "Agents a run
    /// starts"): `scope`, a helper's push outside its scope. Its `message` is the refusal, never a
    /// person's answer. None: a person answered, or nobody did in time.
    pub refused: Option<String>,
}

/// The most of a helper's push's own files sent with its card: names past either limit are
/// counted, not listed, and the API refuses a push it can't check whole (`PUSHED_FILES` in the
/// API's `github-types.ts`).
pub const PUSHED_FILES_MAX: usize = 20_000;
/// Their names, in bytes in all: well under the API's body limit.
pub const PUSHED_FILES_BYTES: usize = 4 * 1024 * 1024;

/// The first of a helper's push's own files that fit in `PUSHED_FILES_MAX` names and
/// `PUSHED_FILES_BYTES` of them: the rest are counted, not listed.
fn listed_files(files: &[String]) -> &[String] {
    let mut bytes = 0;
    let fit = files
        .iter()
        .take(PUSHED_FILES_MAX)
        .take_while(|file| {
            bytes += file.len();
            bytes <= PUSHED_FILES_BYTES
        })
        .count();
    &files[..fit]
}

pub struct ApiClient {
    base_url: String,
    token: String,
    /// Where a run's routes are: `/internal/runs` for a server runner (the agents service
    /// token), `/v1/runner/runs` for a remote runner (the run's lease).
    prefix: String,
    http: reqwest::Client,
    delays: Vec<Duration>,
}

/// A server runner's routes, with the agents service token.
pub const INTERNAL_RUNS: &str = "/internal/runs";
/// A remote runner's routes for one run, with that run's lease (contracts/remote-runners.md).
pub const REMOTE_RUNS: &str = "/v1/runner/runs";

impl ApiClient {
    pub fn new(base_url: &str, token: &str) -> anyhow::Result<ApiClient> {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .build()?;
        Ok(ApiClient {
            base_url: base_url.trim_end_matches('/').to_string(),
            token: token.to_string(),
            prefix: INTERNAL_RUNS.to_string(),
            http,
            delays: RETRY_DELAYS.to_vec(),
        })
    }

    /// A remote runner's client for one run: its routes under `/v1/runner/runs`, with the run's
    /// lease as the bearer token. It opens that run and no other.
    pub fn for_run(base_url: &str, lease: &str) -> anyhow::Result<ApiClient> {
        let mut client = ApiClient::new(base_url, lease)?;
        client.prefix = REMOTE_RUNS.to_string();
        Ok(client)
    }

    fn path(&self, run_id: &str, rest: &str) -> String {
        format!("{}/{}{rest}", self.prefix, urlencode(run_id))
    }

    /// For tests: shorter waits between tries.
    pub fn with_delays(mut self, delays: Vec<Duration>) -> Self {
        self.delays = delays;
        self
    }

    async fn call(&self, method: reqwest::Method, path: &str) -> Result<bytes::Bytes, ApiError> {
        let url = format!("{}{path}", self.base_url);
        let sent = self
            .http
            .request(method, &url)
            .bearer_auth(&self.token)
            .header("accept", "application/json")
            .send()
            .await;
        let response = match sent {
            Ok(response) => response,
            Err(error) => {
                return Err(ApiError {
                    status: 0,
                    message: format!("The API at {} is not reachable ({error}).", self.base_url),
                });
            }
        };
        let status = response.status().as_u16();
        let body = response.bytes().await.unwrap_or_default();
        if status >= 400 {
            let message = serde_json::from_slice::<serde_json::Value>(&body)
                .ok()
                .and_then(|value| {
                    value
                        .pointer("/error/message")
                        .and_then(|m| m.as_str())
                        .map(str::to_string)
                })
                .unwrap_or_else(|| format!("The API answered {status}."));
            return Err(ApiError { status, message });
        }
        Ok(body)
    }

    /// Tries again while the API is down or answers 5xx, waiting longer each time.
    async fn retrying(
        &self,
        method: reqwest::Method,
        path: &str,
    ) -> Result<bytes::Bytes, ApiError> {
        let mut delays = self.delays.iter();
        loop {
            match self.call(method.clone(), path).await {
                Err(error) if error.transient() => match delays.next() {
                    Some(delay) => tokio::time::sleep(*delay).await,
                    None => return Err(error),
                },
                other => return other,
            }
        }
    }
}

/// A turn's changes are tried again 3 times over 30 seconds (contracts/git-changes.md, "At the
/// turn's end").
pub const TURN_CHANGES_DELAYS: [Duration; 3] = [
    Duration::from_secs(5),
    Duration::from_secs(10),
    Duration::from_secs(15),
];

impl ApiClient {
    /// Sends a JSON body, trying again while the API is down or answers 5xx. An error answer
    /// comes back with its body, for the fields beside its message.
    async fn post_json(
        &self,
        path: &str,
        body: &serde_json::Value,
    ) -> Result<bytes::Bytes, (ApiError, serde_json::Value)> {
        self.post_json_with(path, body, &self.delays).await
    }

    /// `post_json`, waiting `delays` between tries.
    async fn post_json_with(
        &self,
        path: &str,
        body: &serde_json::Value,
        delays: &[Duration],
    ) -> Result<bytes::Bytes, (ApiError, serde_json::Value)> {
        let url = format!("{}{path}", self.base_url);
        let mut delays = delays.iter();
        loop {
            let sent = self
                .http
                .post(&url)
                .bearer_auth(&self.token)
                .header("accept", "application/json")
                .json(body)
                .send()
                .await;
            let failure = match sent {
                Err(error) => (
                    ApiError {
                        status: 0,
                        message: format!(
                            "The API at {} is not reachable ({error}).",
                            self.base_url
                        ),
                    },
                    serde_json::Value::Null,
                ),
                Ok(response) => {
                    let status = response.status().as_u16();
                    let bytes = response.bytes().await.unwrap_or_default();
                    if status < 400 {
                        return Ok(bytes);
                    }
                    let value: serde_json::Value =
                        serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null);
                    let message = value
                        .pointer("/error/message")
                        .and_then(|m| m.as_str())
                        .map(str::to_string)
                        .unwrap_or_else(|| format!("The API answered {status}."));
                    (ApiError { status, message }, value)
                }
            };
            match delays.next() {
                Some(delay) if failure.0.transient() => tokio::time::sleep(*delay).await,
                _ => return Err(failure),
            }
        }
    }
}

pub fn urlencode(value: &str) -> String {
    value
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' {
                c.to_string()
            } else {
                format!("%{:02X}", c as u32)
            }
        })
        .collect()
}

#[async_trait]
impl Api for ApiClient {
    /// A run's context. It holds a model key: never log it.
    async fn context(&self, run_id: &str) -> Result<RunContext, ApiError> {
        let body = self
            .retrying(reqwest::Method::GET, &self.path(run_id, "/context"))
            .await?;
        RunContext::parse(&body).map_err(|error| ApiError {
            status: 502,
            message: format!("The API sent a run context the runner can't read ({error})."),
        })
    }

    /// A storage token for a task run's agent, for the share root of its folder. Tokens live 10 minutes.
    async fn storage_token(&self, run_id: &str) -> Result<StorageToken, ApiError> {
        let body = self
            .retrying(reqwest::Method::POST, &self.path(run_id, "/storage-token"))
            .await?;
        serde_json::from_slice(&body).map_err(|_| ApiError {
            status: 502,
            message: "The API sent a storage token the runner can't read.".into(),
        })
    }

    /// Expires an approval nobody answered in time; the person's decision when it landed first.
    async fn expire_approval(
        &self,
        run_id: &str,
        approval_id: &str,
    ) -> Result<ExpiredApproval, ApiError> {
        let body = self
            .call(
                reqwest::Method::POST,
                &self.path(
                    run_id,
                    &format!("/approvals/{}/expire", urlencode(approval_id)),
                ),
            )
            .await?;
        serde_json::from_slice(&body).map_err(|_| ApiError {
            status: 502,
            message: "The API's answer about an approval can't be read.".into(),
        })
    }

    /// A slice of the run's money. A budget's refusal is `403` `budget_spent`, and the included
    /// allowance's `403` `included_spent` (contracts/spend.md, "Included AI"), each with `summary`.
    async fn borrow_spend(
        &self,
        run_id: &str,
        spent_cents: f64,
        min_cents: f64,
        want_cents: f64,
    ) -> Result<SpendGrant, BorrowError> {
        let body = serde_json::json!({ "spentCents": spent_cents, "minCents": min_cents, "wantCents": want_cents });
        match self
            .post_json(&self.path(run_id, "/spend/borrow"), &body)
            .await
        {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| {
                BorrowError::Failed(ApiError {
                    status: 502,
                    message: "The API sent a slice the runner can't read.".into(),
                })
            }),
            Err((error, value)) => {
                let code = value.pointer("/error/code").and_then(|c| c.as_str());
                let summary = value.pointer("/error/summary").and_then(|s| s.as_str());
                let retryable = value
                    .pointer("/error/retryable")
                    .and_then(|r| r.as_bool())
                    .unwrap_or(false);
                match (error.status, code, summary) {
                    (403, Some("budget_spent" | "included_spent"), Some(summary)) => {
                        Err(BorrowError::Refused {
                            message: error.message,
                            summary: summary.to_string(),
                            retryable,
                        })
                    }
                    _ => Err(BorrowError::Failed(error)),
                }
            }
        }
    }

    /// Gives back what the run borrowed and didn't spend (contracts/spend.md, "Slices"). Tried
    /// as a borrow is: what isn't given back now goes back when the run settles.
    async fn release_spend(
        &self,
        run_id: &str,
        spent_cents: f64,
        keep_cents: f64,
    ) -> Result<SpendRelease, ApiError> {
        let body = serde_json::json!({ "spentCents": spent_cents, "keepCents": keep_cents });
        let bytes = self
            .post_json(&self.path(run_id, "/spend/release"), &body)
            .await
            .map_err(|(error, _)| error)?;
        serde_json::from_slice(&bytes).map_err(|_| ApiError {
            status: 502,
            message: "The API sent an answer about a release the runner can't read.".into(),
        })
    }

    async fn session_storage_token(&self, session_id: &str) -> Result<StorageToken, ApiError> {
        let body = self
            .retrying(
                reqwest::Method::POST,
                &format!("/internal/sessions/{}/storage-token", urlencode(session_id)),
            )
            .await?;
        serde_json::from_slice(&body).map_err(|_| ApiError {
            status: 502,
            message: "The API sent a storage token the runner can't read.".into(),
        })
    }

    async fn session_state(
        &self,
        session_id: &str,
        state: &str,
        sandbox_id: Option<&str>,
        reason: Option<&str>,
    ) -> Result<(), ApiError> {
        let url = format!(
            "{}/internal/sessions/{}/state",
            self.base_url,
            urlencode(session_id)
        );
        let body = serde_json::json!({ "state": state, "sandboxId": sandbox_id, "reason": reason });
        let sent = self
            .http
            .post(&url)
            .bearer_auth(&self.token)
            .header("accept", "application/json")
            .json(&body)
            .send()
            .await
            .map_err(|error| ApiError {
                status: 0,
                message: format!("The API at {} is not reachable ({error}).", self.base_url),
            })?;
        let status = sent.status().as_u16();
        if status >= 400 {
            return Err(ApiError {
                status,
                message: format!("The API answered {status}."),
            });
        }
        Ok(())
    }

    async fn machine_state(
        &self,
        machine_id: &str,
        body: &serde_json::Value,
    ) -> Result<(), ApiError> {
        let url = format!(
            "{}/internal/machines/{}/state",
            self.base_url,
            urlencode(machine_id)
        );
        let sent = self
            .http
            .post(&url)
            .bearer_auth(&self.token)
            .header("accept", "application/json")
            .json(body)
            .send()
            .await
            .map_err(|error| ApiError {
                status: 0,
                message: format!("The API at {} is not reachable ({error}).", self.base_url),
            })?;
        let status = sent.status().as_u16();
        if status >= 400 {
            return Err(ApiError {
                status,
                message: format!("The API answered {status}."),
            });
        }
        Ok(())
    }

    /// The upstream for one of the run's repos, tried again while the API is down.
    async fn git_upstream(&self, run_id: &str, mount_id: &str) -> Result<GitUpstream, ApiError> {
        let body = serde_json::json!({ "mountId": mount_id });
        let bytes = self
            .post_json(&self.path(run_id, "/github/upstream"), &body)
            .await
            .map_err(|(error, _)| error)?;
        serde_json::from_slice(&bytes).map_err(|_| ApiError {
            status: 502,
            message: "The API sent a GitHub upstream the runner can't read.".into(),
        })
    }

    async fn git_pushed(&self, run_id: &str, push: &serde_json::Value) -> Result<(), ApiError> {
        self.post_json(&self.path(run_id, "/github/pushes"), push)
            .await
            .map(|_| ())
            .map_err(|(error, _)| error)
    }

    /// Tried again while the API is down, as a push's report is.
    async fn git_branch_made(
        &self,
        run_id: &str,
        mount_id: &str,
        branch: &str,
    ) -> Result<(), ApiError> {
        let body = serde_json::json!({ "mountId": mount_id, "branch": branch });
        self.post_json(&self.path(run_id, "/github/branches"), &body)
            .await
            .map(|_| ())
            .map_err(|(error, _)| error)
    }

    /// Tried again 3 times over 30 seconds while the API is down; a refusal isn't tried again.
    async fn git_turn_changes(
        &self,
        run_id: &str,
        turn: u64,
        report: &serde_json::Value,
    ) -> Result<(), ApiError> {
        let delays: Vec<Duration> = if self.delays.is_empty() {
            Vec::new()
        } else if self.delays.as_slice() == RETRY_DELAYS.as_slice() {
            TURN_CHANGES_DELAYS.to_vec()
        } else {
            // Tests' short waits.
            self.delays.iter().take(3).copied().collect()
        };
        self.post_json_with(
            &self.path(run_id, &format!("/turns/{turn}/changes")),
            report,
            &delays,
        )
        .await
        .map(|_| ())
        .map_err(|(error, _)| error)
    }

    /// Tried again while the API is down, as a push's report is.
    async fn git_undo_reported(
        &self,
        run_id: &str,
        undo_id: &str,
        result: &serde_json::Value,
    ) -> Result<(), ApiError> {
        self.post_json(
            &self.path(run_id, &format!("/github/undos/{}", urlencode(undo_id))),
            result,
        )
        .await
        .map(|_| ())
        .map_err(|(error, _)| error)
    }

    /// A server's run for the git proxy, tried again while the API is down. `scopes=1`: this
    /// proxy holds a helper's pushes to its scope.
    async fn git_remote_run(&self, run_id: &str) -> Result<RemoteGitRun, ApiError> {
        let bytes = self
            .retrying(
                reqwest::Method::GET,
                &self.path(run_id, "/github/remote?scopes=1"),
            )
            .await?;
        serde_json::from_slice(&bytes).map_err(|_| ApiError {
            status: 502,
            message: "The API sent a server's run the git proxy can't read.".into(),
        })
    }

    /// A push's card, held by the API until the person answers: asked once (asked again, it would
    /// be a second card), with a wait as long as the card's.
    async fn git_push_approval(
        &self,
        run_id: &str,
        request: &crate::harness::ApprovalRequest,
        pushed: Option<&[String]>,
    ) -> Result<PushAnswer, ApiError> {
        #[derive(Deserialize)]
        struct Held {
            decision: Decision,
            #[serde(default)]
            message: Option<String>,
            #[serde(default)]
            expired: bool,
            #[serde(default)]
            refused: Option<String>,
        }
        let url = format!(
            "{}{}",
            self.base_url,
            self.path(run_id, "/github/push-approval")
        );
        let mut body = serde_json::json!({
            "title": request.title,
            "details": request.details,
            "input": request.input,
        });
        // A helper's push: its own files as the proxy checked them, for the API's own check
        // (contracts/github.md, "Agents a run starts"). As many as fit, and how many in all.
        if let Some(files) = pushed {
            body["pushedFiles"] = serde_json::json!(listed_files(files));
            body["pushedFileCount"] = serde_json::json!(files.len());
        }
        let sent = self
            .http
            .post(&url)
            .timeout(PUSH_APPROVAL_WAIT)
            .bearer_auth(&self.token)
            .header("accept", "application/json")
            .json(&body)
            .send()
            .await
            .map_err(|error| ApiError {
                status: 0,
                message: format!("The API at {} is not reachable ({error}).", self.base_url),
            })?;
        let status = sent.status().as_u16();
        let bytes = sent.bytes().await.unwrap_or_default();
        if status >= 400 {
            let message = serde_json::from_slice::<serde_json::Value>(&bytes)
                .ok()
                .and_then(|value| {
                    value
                        .pointer("/error/message")
                        .and_then(|m| m.as_str())
                        .map(str::to_string)
                })
                .unwrap_or_else(|| format!("The API answered {status}."));
            return Err(ApiError { status, message });
        }
        let held: Held = serde_json::from_slice(&bytes).map_err(|_| ApiError {
            status: 502,
            message: "The API's answer about a push can't be read.".into(),
        })?;
        Ok(PushAnswer {
            decision: crate::harness::ApprovalDecision {
                decision: held.decision,
                message: held.message,
                expired: held.expired,
            },
            refused: held.refused.filter(|_| held.decision == Decision::Deny),
        })
    }

    /// The run's secret values, tried again while the API is down. Never log the answer.
    async fn secret_values(
        &self,
        run_id: &str,
        refs: &[String],
    ) -> Result<crate::secrets::SecretValues, ApiError> {
        let body = serde_json::json!({ "refs": refs });
        let bytes = self
            .post_json(&self.path(run_id, "/secrets"), &body)
            .await
            .map_err(|(error, _)| error)?;
        serde_json::from_slice(&bytes).map_err(|_| ApiError {
            status: 502,
            message: "The API sent secrets the runner can't read.".into(),
        })
    }

    /// A turn's end, tried again while the API is down: the same turn answers the same.
    async fn turn_ended(&self, run_id: &str, ended: &TurnEnded) -> Result<TurnAnswer, ApiError> {
        let body = serde_json::to_value(ended).map_err(|error| ApiError {
            status: 500,
            message: format!("The turn's end can't be written ({error})."),
        })?;
        let bytes = self
            .post_json(&self.path(run_id, "/turn-ended"), &body)
            .await
            .map_err(|(error, _)| error)?;
        TurnAnswer::parse(&bytes).ok_or_else(|| ApiError {
            status: 502,
            message: "The API's answer to a turn's end can't be read.".into(),
        })
    }
}

/// What the agent hears when the budgets can't be asked: money is never spent without their say.
pub const LEDGER_UNREACHABLE: &str =
    "Otterflo couldn't check the workspace's budgets, so it stopped the run's model calls.";

/// The model proxy's lender for one run: the API's ledger.
pub struct ApiLender {
    api: Arc<dyn Api>,
    run_id: String,
    /// What the run spent before this runner took it (a woken lead's earlier turns): the ledger
    /// hears the run's spend so far, all its turns together.
    spent_before_cents: f64,
}

impl ApiLender {
    pub fn new(api: Arc<dyn Api>, run_id: &str) -> ApiLender {
        ApiLender {
            api,
            run_id: run_id.to_string(),
            spent_before_cents: 0.0,
        }
    }

    /// A woken lead's lender: it reports its spend on top of what the run spent before.
    pub fn spent_before(mut self, cents: f64) -> ApiLender {
        self.spent_before_cents = cents.max(0.0);
        self
    }
}

#[async_trait]
impl Lender for ApiLender {
    async fn borrow(
        &self,
        spent_cents: f64,
        min_cents: f64,
        want_cents: f64,
    ) -> Result<f64, Refusal> {
        let spent_cents = self.spent_before_cents + spent_cents;
        match self
            .api
            .borrow_spend(&self.run_id, spent_cents, min_cents, want_cents)
            .await
        {
            Ok(grant) => Ok(grant.granted_cents),
            Err(BorrowError::Refused {
                message,
                summary,
                retryable,
            }) => Err(Refusal {
                message,
                summary,
                retryable,
            }),
            Err(BorrowError::Failed(error)) => {
                tracing::warn!(
                    "Run {}: could not borrow from the workspace's budgets: {error}",
                    self.run_id
                );
                Err(Refusal {
                    message: LEDGER_UNREACHABLE.into(),
                    summary: "Otterflo couldn't check the workspace's budgets.".into(),
                    retryable: false,
                })
            }
        }
    }

    async fn release(&self, spent_cents: f64, keep_cents: f64) -> Result<f64, String> {
        let spent_cents = self.spent_before_cents + spent_cents;
        self.api
            .release_spend(&self.run_id, spent_cents, keep_cents)
            .await
            .map(|released| released.borrowed_cents)
            .map_err(|error| error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    /// An API that is down for its first `down` calls, then answers.
    async fn flaky_api(down: usize) -> (String, Arc<AtomicUsize>) {
        let calls = Arc::new(AtomicUsize::new(0));
        let seen = calls.clone();
        let app = axum::Router::new().fallback(move |headers: axum::http::HeaderMap| {
            let seen = seen.clone();
            async move {
                assert_eq!(headers.get("authorization").unwrap(), "Bearer service-token-for-tests");
                let n = seen.fetch_add(1, Ordering::SeqCst);
                if n < down {
                    return (axum::http::StatusCode::BAD_GATEWAY, "{}".to_string());
                }
                (axum::http::StatusCode::OK, serde_json::json!({ "token": "storage-token", "expiresAt": "2026-11-22T00:10:00Z" }).to_string())
            }
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (url, calls)
    }

    #[tokio::test]
    async fn tries_again_while_the_api_is_down() {
        let (url, calls) = flaky_api(3).await;
        let api = ApiClient::new(&url, "service-token-for-tests")
            .unwrap()
            .with_delays(vec![Duration::from_millis(5); 4]);
        let token = api
            .storage_token("3f8e1c2a-0000-4000-8000-000000000001")
            .await
            .unwrap();
        assert_eq!(token.token, "storage-token");
        assert_eq!(calls.load(Ordering::SeqCst), 4);
    }

    /// `sharedWrites` beside the token says the run's writes to places others can read wait for
    /// its person's OK; an API from before it sends none, or null.
    #[test]
    fn reads_a_storage_tokens_shared_writes_and_an_answer_without_them() {
        let read = |body: serde_json::Value| serde_json::from_value::<StorageToken>(body).unwrap();
        let old = read(serde_json::json!({ "token": "t", "expiresAt": "2026-12-09T00:10:00Z" }));
        assert_eq!(
            (old.token.as_str(), old.expires_at.as_str()),
            ("t", "2026-12-09T00:10:00Z")
        );
        assert_eq!(old.shared_writes, None);
        let null = read(
            serde_json::json!({ "token": "t", "expiresAt": "2026-12-09T00:10:00Z", "sharedWrites": null }),
        );
        assert_eq!(null.shared_writes, None);
        let asking = read(serde_json::json!({
            "token": "t",
            "expiresAt": "2026-12-09T00:10:00Z",
            "sharedWrites": {
                "title": "Save Claude Code's changes in Sales?",
                "details": "This run read Sam Taylor's own Gmail (sam@acme.example). Saving its changes in /Sales would show that to everyone who can open it."
            }
        }));
        assert_eq!(
            asking.shared_writes,
            Some(SharedWrites {
                title: "Save Claude Code's changes in Sales?".into(),
                details: "This run read Sam Taylor's own Gmail (sam@acme.example). Saving its changes in /Sales would show that to everyone who can open it.".into(),
            })
        );
    }

    #[tokio::test]
    async fn gives_up_after_its_tries() {
        let (url, calls) = flaky_api(100).await;
        let api = ApiClient::new(&url, "service-token-for-tests")
            .unwrap()
            .with_delays(vec![Duration::from_millis(5); 2]);
        let error = api.storage_token("r").await.err().unwrap();
        assert_eq!(error.status, 502);
        assert_eq!(calls.load(Ordering::SeqCst), 3);
        let unreachable = ApiClient::new("http://127.0.0.1:9", "t")
            .unwrap()
            .with_delays(vec![]);
        assert_eq!(unreachable.context("r").await.err().unwrap().status, 0);
    }

    #[tokio::test]
    async fn borrows_a_slice_and_reads_a_budgets_refusal() {
        let calls = Arc::new(AtomicUsize::new(0));
        let seen = calls.clone();
        let app = axum::Router::new().fallback(move |uri: axum::http::Uri, body: String| {
            let seen = seen.clone();
            async move {
                assert_eq!(uri.path(), "/internal/runs/r-1/spend/borrow");
                let asked: serde_json::Value = serde_json::from_str(&body).unwrap();
                assert_eq!(asked["minCents"], 1.5);
                match seen.fetch_add(1, Ordering::SeqCst) {
                    0 => (axum::http::StatusCode::OK, serde_json::json!({ "grantedCents": 100, "borrowedCents": 100, "heldCents": 100 }).to_string()),
                    1 => (
                        axum::http::StatusCode::FORBIDDEN,
                        serde_json::json!({ "error": { "code": "budget_spent", "message": "Marketing's budget for November is spent. Otterflo stopped the run's model calls.", "summary": "Marketing's budget for November is spent." } }).to_string(),
                    ),
                    2 => (
                        axum::http::StatusCode::FORBIDDEN,
                        serde_json::json!({ "error": { "code": "included_spent", "message": "This month's included AI is used up. Add your own key in Settings.", "summary": "This month's included AI is used up.", "limit": "month", "limitCents": 500 } }).to_string(),
                    ),
                    _ => (axum::http::StatusCode::CONFLICT, serde_json::json!({ "error": { "code": "conflict", "message": "This run has ended." } }).to_string()),
                }
            }
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let api: Arc<dyn Api> = Arc::new(ApiClient::new(&url, "t").unwrap().with_delays(vec![]));
        let lender = ApiLender::new(api, "r-1");
        assert_eq!(lender.borrow(0.0, 1.5, 100.0).await, Ok(100.0));
        assert_eq!(
            lender.borrow(0.5, 1.5, 100.0).await,
            Err(Refusal {
                message: "Marketing's budget for November is spent. Otterflo stopped the run's model calls.".into(),
                summary: "Marketing's budget for November is spent.".into(),
                retryable: false,
            })
        );
        // The included allowance refuses the same way, with its own reason.
        assert_eq!(
            lender.borrow(0.5, 1.5, 100.0).await,
            Err(Refusal {
                message: "This month's included AI is used up. Add your own key in Settings."
                    .into(),
                summary: "This month's included AI is used up.".into(),
                retryable: false,
            })
        );
        // Anything else the ledger answers counts as a refusal too: money is never spent without its say.
        assert_eq!(
            lender.borrow(0.5, 1.5, 100.0).await.unwrap_err().message,
            LEDGER_UNREACHABLE
        );
        assert_eq!(calls.load(Ordering::SeqCst), 4);
    }

    /// contracts/github.md, "Checkouts": a branch the run made goes to the run's own route, with
    /// the repo's mount and the branch's name; a remote runner's, under its lease's routes.
    #[tokio::test]
    async fn tells_the_api_of_a_made_branch_on_the_runs_route() {
        let heard: Arc<std::sync::Mutex<Vec<(String, serde_json::Value)>>> = Arc::default();
        let seen = heard.clone();
        let app = axum::Router::new().fallback(move |uri: axum::http::Uri, body: String| {
            let seen = seen.clone();
            async move {
                seen.lock().unwrap().push((
                    uri.path().to_string(),
                    serde_json::from_str(&body).unwrap(),
                ));
                (
                    axum::http::StatusCode::OK,
                    serde_json::json!({ "mountId": "m-1", "branch": "otterflo/DEV-12-fix-login", "baseBranch": "main" }).to_string(),
                )
            }
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let body = serde_json::json!({ "mountId": "m-1", "branch": "otterflo/DEV-12-fix-login" });
        ApiClient::new(&url, "t")
            .unwrap()
            .git_branch_made("r-1", "m-1", "otterflo/DEV-12-fix-login")
            .await
            .unwrap();
        ApiClient::for_run(&url, "ofrl_lease")
            .unwrap()
            .git_branch_made("r-2", "m-1", "otterflo/DEV-12-fix-login")
            .await
            .unwrap();
        assert_eq!(
            *heard.lock().unwrap(),
            [
                (
                    "/internal/runs/r-1/github/branches".to_string(),
                    body.clone()
                ),
                ("/v1/runner/runs/r-2/github/branches".to_string(), body),
            ]
        );
    }

    /// contracts/git-changes.md, "Internal routes": a turn's changes and a drop's result go to
    /// the run's own routes, a server's runner's under its lease's; a turn's changes are tried
    /// again at most 3 times.
    #[tokio::test]
    async fn sends_a_turns_changes_and_a_drops_result_on_the_runs_routes() {
        let heard: Arc<std::sync::Mutex<Vec<(String, serde_json::Value)>>> = Arc::default();
        let seen = heard.clone();
        let app = axum::Router::new().fallback(move |uri: axum::http::Uri, body: String| {
            let seen = seen.clone();
            async move {
                let mut seen = seen.lock().unwrap();
                seen.push((
                    uri.path().to_string(),
                    serde_json::from_str(&body).unwrap_or_default(),
                ));
                if uri.path().ends_with("/turns/3/changes") {
                    return (axum::http::StatusCode::BAD_GATEWAY, String::new());
                }
                (axum::http::StatusCode::NO_CONTENT, String::new())
            }
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let report = serde_json::json!({ "mountId": "m-1", "files": [] });
        let short = vec![Duration::from_millis(1); 9];
        let server = ApiClient::new(&url, "t")
            .unwrap()
            .with_delays(short.clone());
        server.git_turn_changes("r-1", 2, &report).await.unwrap();
        let result = serde_json::json!({ "state": "done", "sha": "c".repeat(40) });
        server
            .git_undo_reported("r-1", "u-1", &result)
            .await
            .unwrap();
        ApiClient::for_run(&url, "ofrl_lease")
            .unwrap()
            .with_delays(short)
            .git_turn_changes("r-2", 1, &report)
            .await
            .unwrap();
        let before = heard.lock().unwrap().len();
        let error = server
            .git_turn_changes("r-1", 3, &report)
            .await
            .unwrap_err();
        assert_eq!(error.status, 502);
        let heard = heard.lock().unwrap();
        assert_eq!(heard.len() - before, 4, "one try and 3 more");
        assert_eq!(
            heard[..3],
            [
                (
                    "/internal/runs/r-1/turns/2/changes".to_string(),
                    report.clone()
                ),
                ("/internal/runs/r-1/github/undos/u-1".to_string(), result),
                ("/v1/runner/runs/r-2/turns/1/changes".to_string(), report),
            ]
        );
    }

    /// contracts/github.md, "Agents a run starts": the deployment's git proxy asks about a
    /// server's run saying it holds a helper's pushes to its scope (`scopes=1`), and reads the
    /// helper's scope beside its repos.
    #[tokio::test]
    async fn asks_about_a_servers_run_as_a_proxy_that_holds_helpers_to_their_scope() {
        let heard: Arc<std::sync::Mutex<Vec<String>>> = Arc::default();
        let seen = heard.clone();
        let app = axum::Router::new().fallback(move |uri: axum::http::Uri| {
            let seen = seen.clone();
            async move {
                seen.lock().unwrap().push(uri.to_string());
                (
                    axum::http::StatusCode::OK,
                    serde_json::json!({
                        "runId": "r-1", "runnerId": "n-1", "workspaceId": "ws-1",
                        "agent": { "id": "opencode", "name": "OpenCode" },
                        "person": { "userId": "u-1", "name": "Alex Morgan" },
                        "gitPush": null,
                        "helperScope": { "write": ["/Engineering/app/src/pricing"], "shared": [] },
                        "repos": [],
                    })
                    .to_string(),
                )
            }
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let run = ApiClient::new(&url, "t")
            .unwrap()
            .git_remote_run("r-1")
            .await
            .unwrap();
        assert_eq!(
            *heard.lock().unwrap(),
            ["/internal/runs/r-1/github/remote?scopes=1"]
        );
        assert_eq!(
            run.helper_scope.unwrap().write,
            ["/Engineering/app/src/pricing"]
        );
    }

    /// contracts/github.md, "Agents a run starts": a helper's push's card goes with the files the
    /// proxy checked (`pushedFiles`, as many as fit, and `pushedFileCount`, all of them); any other
    /// push's without. The answer says when Otterflo refused it itself (`refused`).
    #[tokio::test]
    async fn holds_a_push_with_a_helpers_own_files_and_reads_who_refused_it() {
        let heard: Arc<std::sync::Mutex<Vec<serde_json::Value>>> = Arc::default();
        let seen = heard.clone();
        let app = axum::Router::new().fallback(move |body: String| {
            let seen = seen.clone();
            async move {
                let body: serde_json::Value = serde_json::from_str(&body).unwrap();
                let refused = body.get("pushedFiles").is_some();
                seen.lock().unwrap().push(body);
                let answer = if refused {
                    serde_json::json!({ "decision": "deny", "message": "it changes files outside this helper's scope: README.md (it may change only src). Say what else needs changing in your summary", "expired": false, "refused": "scope" })
                } else {
                    serde_json::json!({ "decision": "deny", "message": "Not yet.", "expired": false })
                };
                (axum::http::StatusCode::OK, answer.to_string())
            }
        });
        // The API takes bodies up to 10 MB; axum's own default is 2 MB.
        let app = app.layer(axum::extract::DefaultBodyLimit::max(10 * 1024 * 1024));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let api = ApiClient::new(&url, "t").unwrap();
        let request = crate::harness::ApprovalRequest {
            tool: "git_push".into(),
            title: "Push 1 commit to otterflo/DEV-13-pricing".into(),
            details: "OpenCode wants to push 1 commit to acme/app on GitHub.".into(),
            input: serde_json::json!({ "repo": "acme/app", "files": ["README.md", "src/a.ts"] }),
        };

        let files = vec!["src/a.ts".to_string(), "README.md".to_string()];
        let answer = api
            .git_push_approval("r-1", &request, Some(&files))
            .await
            .unwrap();
        assert_eq!(answer.refused.as_deref(), Some("scope"));
        assert_eq!(answer.decision.decision, Decision::Deny);
        let answer = api.git_push_approval("r-1", &request, None).await.unwrap();
        assert_eq!(answer.refused, None);
        assert_eq!(answer.decision.message.as_deref(), Some("Not yet."));

        // More than fit: the first ones listed, all of them counted.
        let many: Vec<String> = (0..PUSHED_FILES_MAX + 5)
            .map(|n| format!("src/{n}.ts"))
            .collect();
        api.git_push_approval("r-1", &request, Some(&many))
            .await
            .unwrap();
        let long: Vec<String> = (0..20)
            .map(|n| format!("src/{n}-{}", "x".repeat(PUSHED_FILES_BYTES / 10)))
            .collect();
        api.git_push_approval("r-1", &request, Some(&long))
            .await
            .unwrap();

        let heard = heard.lock().unwrap().clone();
        assert_eq!(heard[0]["pushedFiles"], serde_json::json!(files));
        assert_eq!(heard[0]["pushedFileCount"], 2);
        assert_eq!(heard[0]["input"], request.input);
        assert!(heard[1].get("pushedFiles").is_none());
        assert!(heard[1].get("pushedFileCount").is_none());
        assert_eq!(
            heard[2]["pushedFiles"].as_array().unwrap().len(),
            PUSHED_FILES_MAX
        );
        assert_eq!(heard[2]["pushedFileCount"], PUSHED_FILES_MAX + 5);
        assert_eq!(heard[3]["pushedFiles"].as_array().unwrap().len(), 9);
        assert_eq!(heard[3]["pushedFileCount"], 20);
    }

    #[test]
    fn waits_about_a_minute_in_all() {
        let total: Duration = RETRY_DELAYS.iter().sum();
        assert!(
            total >= Duration::from_secs(55) && total <= Duration::from_secs(75),
            "{total:?}"
        );
    }

    #[test]
    fn reads_what_turn_ended_answers() {
        assert_eq!(
            TurnAnswer::parse(br#"{"next":"finish"}"#),
            Some(TurnAnswer::Finish)
        );
        assert_eq!(
            TurnAnswer::parse(br#"{"next":"park"}"#),
            Some(TurnAnswer::Park)
        );
        assert_eq!(
            TurnAnswer::parse(br#"{"next":"prompt","text":"Your helpers have news."}"#),
            Some(TurnAnswer::Prompt("Your helpers have news.".into()))
        );
        // A prompt without text, or an answer this runner doesn't know: unreadable.
        assert_eq!(TurnAnswer::parse(br#"{"next":"prompt","text":" "}"#), None);
        assert_eq!(TurnAnswer::parse(br#"{"next":"later"}"#), None);
        assert_eq!(TurnAnswer::parse(b"not json"), None);
    }

    /// A next prompt is a person's message or a card's answer: the logs say its kind and its
    /// length, never its text, and neither does its debug output.
    #[test]
    fn never_logs_a_next_prompts_text() {
        let prompt = TurnAnswer::Prompt("secret words from Alex".into());
        let shown = format!("{prompt:?}");
        assert!(!shown.contains("secret"), "{shown}");
        assert_eq!(shown, "Prompt(<22 characters>)");
        assert_eq!(prompt.logged(), "prompt, 22 characters");
        assert_eq!(
            TurnAnswer::Prompt("é".into()).logged(),
            "prompt, 1 character"
        );
        assert_eq!(
            (TurnAnswer::Finish.logged(), TurnAnswer::Park.logged()),
            ("finish".to_string(), "park".to_string())
        );
        assert_eq!(
            (
                format!("{:?}", TurnAnswer::Finish),
                format!("{:?}", TurnAnswer::Park)
            ),
            ("Finish".to_string(), "Park".to_string())
        );
    }

    /// contracts/agent-swarms.md, "Runner protocol": `POST /internal/runs/:runId/turn-ended` with
    /// the agents service token and the exact body, tried again while the API is down.
    #[tokio::test]
    async fn tells_the_api_a_turn_ended_and_reads_what_comes_next() {
        /// Each call: its path, its authorization and its body.
        type Seen = Arc<std::sync::Mutex<Vec<(String, Option<String>, serde_json::Value)>>>;
        let seen: Seen = Arc::default();
        let calls = Arc::new(AtomicUsize::new(0));
        let (heard, count) = (seen.clone(), calls.clone());
        let app = axum::Router::new().fallback(
            move |uri: axum::http::Uri, headers: axum::http::HeaderMap, body: axum::body::Bytes| {
                let (heard, count) = (heard.clone(), count.clone());
                async move {
                    if count.fetch_add(1, Ordering::SeqCst) == 0 {
                        return (
                            axum::http::StatusCode::SERVICE_UNAVAILABLE,
                            "{}".to_string(),
                        );
                    }
                    let auth = headers
                        .get("authorization")
                        .and_then(|v| v.to_str().ok())
                        .map(str::to_string);
                    heard.lock().unwrap().push((
                        uri.path().to_string(),
                        auth,
                        serde_json::from_slice(&body).unwrap(),
                    ));
                    (
                        axum::http::StatusCode::OK,
                        r#"{"next":"prompt","text":"Use the monthly prices."}"#.to_string(),
                    )
                }
            },
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let client = ApiClient::new(&url, "service-token")
            .unwrap()
            .with_delays(vec![Duration::from_millis(10)]);
        let ended = TurnEnded {
            turn: 2,
            stop_reason: "cancelled".into(),
            usage: TurnUsage {
                input_tokens: 2000,
                output_tokens: 200,
                cost_cents: None,
                working_seconds: 95,
            },
            spent_cents: 0.0,
            summary: None,
        };
        let answer = client.turn_ended("run-1", &ended).await.unwrap();
        assert_eq!(answer, TurnAnswer::Prompt("Use the monthly prices.".into()));
        let seen = seen.lock().unwrap().clone();
        assert_eq!(seen.len(), 1);
        assert_eq!(seen[0].0, "/internal/runs/run-1/turn-ended");
        assert_eq!(seen[0].1.as_deref(), Some("Bearer service-token"));
        assert_eq!(
            seen[0].2,
            serde_json::json!({
                "turn": 2,
                "stopReason": "cancelled",
                "usage": { "inputTokens": 2000, "outputTokens": 200, "costCents": null, "workingSeconds": 95 },
                "spentCents": 0.0,
                "summary": null,
            })
        );
    }

    /// contracts/spend.md, "Slices": a refusal that only waits on other runs' holds says so
    /// (`retryable`), and a release gives back what the run holds, on the run's own route.
    #[tokio::test]
    async fn reads_a_retryable_refusal_and_gives_back_what_the_run_holds() {
        let seen = Arc::new(std::sync::Mutex::new(
            Vec::<(String, serde_json::Value)>::new(),
        ));
        let log = seen.clone();
        let app = axum::Router::new().fallback(move |uri: axum::http::Uri, body: String| {
            let log = log.clone();
            async move {
                let asked: serde_json::Value = serde_json::from_str(&body).unwrap();
                log.lock().unwrap().push((uri.path().to_string(), asked));
                if uri.path().ends_with("/spend/release") {
                    return (axum::http::StatusCode::OK, serde_json::json!({ "releasedCents": 92.5, "borrowedCents": 57.5, "heldCents": 0 }).to_string());
                }
                (
                    axum::http::StatusCode::FORBIDDEN,
                    serde_json::json!({ "error": { "code": "included_spent", "message": "This month's included AI is used up. Add your own key in Settings.", "summary": "This month's included AI is used up.", "retryable": true } }).to_string(),
                )
            }
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let api: Arc<dyn Api> = Arc::new(ApiClient::new(&url, "t").unwrap().with_delays(vec![]));
        let lender = ApiLender::new(api, "r-1").spent_before(50.0);
        assert!(lender.borrow(0.0, 8.0, 128.0).await.unwrap_err().retryable);
        assert_eq!(lender.release(7.5, 0.0).await, Ok(57.5));
        let remote: Arc<dyn Api> = Arc::new(
            ApiClient::for_run(&url, "lease")
                .unwrap()
                .with_delays(vec![]),
        );
        assert_eq!(
            ApiLender::new(remote, "r-2").release(1.0, 2.0).await,
            Ok(57.5)
        );
        assert_eq!(
            *seen.lock().unwrap(),
            vec![
                (
                    "/internal/runs/r-1/spend/borrow".into(),
                    serde_json::json!({ "spentCents": 50.0, "minCents": 8.0, "wantCents": 128.0 })
                ),
                (
                    "/internal/runs/r-1/spend/release".into(),
                    serde_json::json!({ "spentCents": 57.5, "keepCents": 0.0 })
                ),
                (
                    "/v1/runner/runs/r-2/spend/release".into(),
                    serde_json::json!({ "spentCents": 1.0, "keepCents": 2.0 })
                ),
            ]
        );
    }

    /// A woken lead's lender reports the run's spend so far: its earlier turns' and this claim's.
    #[tokio::test]
    async fn a_woken_leads_lender_reports_the_runs_spend_so_far() {
        struct Ledger(std::sync::Mutex<Vec<f64>>);
        #[async_trait]
        impl Api for Ledger {
            async fn context(&self, _: &str) -> Result<RunContext, ApiError> {
                unreachable!()
            }
            async fn storage_token(&self, _: &str) -> Result<StorageToken, ApiError> {
                unreachable!()
            }
            async fn expire_approval(&self, _: &str, _: &str) -> Result<ExpiredApproval, ApiError> {
                unreachable!()
            }
            async fn borrow_spend(
                &self,
                _: &str,
                spent: f64,
                _: f64,
                want: f64,
            ) -> Result<SpendGrant, BorrowError> {
                self.0.lock().unwrap().push(spent);
                Ok(SpendGrant {
                    granted_cents: want,
                    borrowed_cents: want,
                    held_cents: want,
                })
            }
        }
        let ledger = Arc::new(Ledger(std::sync::Mutex::default()));
        let lender = ApiLender::new(ledger.clone(), "run-1").spent_before(42.5);
        assert_eq!(lender.borrow(7.5, 1.0, 100.0).await.unwrap(), 100.0);
        assert_eq!(*ledger.0.lock().unwrap(), [50.0]);
    }
}
