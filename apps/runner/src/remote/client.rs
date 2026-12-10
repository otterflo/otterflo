//! A remote runner's calls to the API (contracts/remote-runners.md), all over HTTPS to the API's
//! public address under `/v1/runner`:
//!
//! - [`Channel`]: the runner token's calls (heartbeats, the work poll, claims, source replies).
//!   It opens no run.
//! - [`RemoteRuns`]: each claimed run's lease and its calls, the same as a server runner's
//!   `/internal/runs` calls ([`Api`]). A lease opens its own run and no other.
//! - [`RemoteEvents`]: a run's events, posted with its lease.

use crate::api::{
    Api, ApiClient, ApiError, BorrowError, ExpiredApproval, REMOTE_RUNS, SpendGrant, StorageToken,
    urlencode,
};
use crate::events::EventWriter;
use crate::protocol::{Control, RunContext};
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// The runner as the API knows it, from the first heartbeat.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunnerInfo {
    pub id: String,
    pub name: String,
    pub workspace_id: String,
}

/// `POST /v1/runner/heartbeat`'s answer.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Hello {
    pub runner: RunnerInfo,
    #[serde(default)]
    pub heartbeat_seconds: Option<u64>,
}

/// What a heartbeat reports (contracts/remote-runners.md, "The channel").
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Heartbeat {
    pub version: String,
    /// Harness ids whose image is on this machine, `otterflo` for the built-in agent.
    pub agents: Vec<String>,
    /// Model providers this runner has a key or an address for.
    pub models: Vec<String>,
    /// Docker answers, so it can start sandboxes.
    pub sandbox: bool,
    /// Source ids in its sources file.
    pub sources: Vec<String>,
    /// Runs it holds: working on them, or on its record.
    pub runs: Vec<String>,
    /// It keeps a conversation's sandbox between runs (contracts/run-locations.md, "Sessions on
    /// a server"), so the API sends its runs a `session`.
    pub sessions: bool,
    /// It mounts the workspace view on its host ("The workspace's files there").
    pub view: bool,
}

/// `GET /v1/runner/work`'s answer.
#[derive(Clone, Debug, Deserialize)]
pub struct Work {
    pub cursor: String,
    #[serde(default)]
    pub items: Vec<Value>,
}

/// One item of the work poll.
#[derive(Clone, Debug, PartialEq)]
pub enum WorkItem {
    /// A queued run sent to this runner.
    Run(String),
    /// A source request, without its connection: the runner fills it in.
    Source(Value),
    Control(Control),
    /// The API ended a session of this runner's: its sandbox goes.
    EndSession {
        id: String,
        reason: Option<String>,
    },
    /// A kind this runner doesn't know: newer APIs may send more.
    Unknown,
}

impl WorkItem {
    pub fn parse(item: &Value) -> WorkItem {
        match item.get("type").and_then(Value::as_str) {
            Some("run") => match item.get("runId").and_then(Value::as_str) {
                Some(id) if crate::protocol::is_uuid(id) => WorkItem::Run(id.to_string()),
                _ => WorkItem::Unknown,
            },
            Some("source") => match item.get("request") {
                Some(request) if request.is_object() => WorkItem::Source(request.clone()),
                _ => WorkItem::Unknown,
            },
            Some("session") => match (
                item.pointer("/session/id").and_then(Value::as_str),
                item.pointer("/session/action").and_then(Value::as_str),
            ) {
                (Some(id), Some("end")) if !id.is_empty() && id.len() <= 64 => {
                    WorkItem::EndSession {
                        id: id.to_string(),
                        reason: item
                            .pointer("/session/reason")
                            .and_then(Value::as_str)
                            .map(str::to_string),
                    }
                }
                _ => WorkItem::Unknown,
            },
            Some("control") => item
                .get("control")
                .and_then(|control| serde_json::from_value::<Control>(control.clone()).ok())
                .filter(|control| crate::protocol::is_uuid(control.run_id()))
                .map(WorkItem::Control)
                .unwrap_or(WorkItem::Unknown),
            _ => WorkItem::Unknown,
        }
    }
}

/// The error an answer carries, read like the internal client's.
async fn answer(response: reqwest::Response, base: &str) -> Result<bytes::Bytes, ApiError> {
    let status = response.status().as_u16();
    let body = response.bytes().await.map_err(|error| ApiError {
        status: 0,
        message: format!("The API at {base} stopped answering ({error})."),
    })?;
    if status >= 400 {
        let message = serde_json::from_slice::<Value>(&body)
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

fn unreachable(base: &str, error: &reqwest::Error) -> ApiError {
    ApiError {
        status: 0,
        message: format!("The API at {base} is not reachable ({error})."),
    }
}

fn unreadable(what: &str) -> ApiError {
    ApiError {
        status: 502,
        message: format!("The API sent {what} the runner can't read."),
    }
}

/// The runner token's calls. They open no run.
pub struct Channel {
    base: String,
    token: String,
    http: reqwest::Client,
}

/// How long the work poll waits for work, at most.
pub const WORK_WAIT_SECONDS: u64 = 25;

impl Channel {
    pub fn new(base: &str, token: &str) -> anyhow::Result<Channel> {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .build()?;
        Ok(Channel {
            base: base.trim_end_matches('/').to_string(),
            token: token.to_string(),
            http,
        })
    }

    async fn send(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<&Value>,
        timeout: Duration,
    ) -> Result<bytes::Bytes, ApiError> {
        let mut request = self
            .http
            .request(method, format!("{}{path}", self.base))
            .bearer_auth(&self.token)
            .header("accept", "application/json")
            .timeout(timeout);
        if let Some(body) = body {
            request = request.json(body);
        }
        let response = request
            .send()
            .await
            .map_err(|error| unreachable(&self.base, &error))?;
        answer(response, &self.base).await
    }

    /// Says the runner is alive and what it can do. The first one tells it who it is.
    pub async fn heartbeat(&self, heartbeat: &Heartbeat) -> Result<Hello, ApiError> {
        let body = serde_json::to_value(heartbeat).unwrap_or_default();
        let bytes = self
            .send(
                reqwest::Method::POST,
                "/v1/runner/heartbeat",
                Some(&body),
                Duration::from_secs(15),
            )
            .await?;
        serde_json::from_slice(&bytes).map_err(|_| unreadable("a heartbeat answer"))
    }

    /// Waits up to `wait` seconds for work. `runs`: false leaves queued runs out, for a runner
    /// with no room for one.
    pub async fn work(&self, wait: u64, after: Option<&str>, runs: bool) -> Result<Work, ApiError> {
        let mut path = format!(
            "/v1/runner/work?wait={wait}&runs={}",
            if runs { 1 } else { 0 }
        );
        if let Some(after) = after {
            path.push_str(&format!("&after={}", urlencode(after)));
        }
        let bytes = self
            .send(
                reqwest::Method::GET,
                &path,
                None,
                Duration::from_secs(wait + 15),
            )
            .await?;
        serde_json::from_slice(&bytes).map_err(|_| unreadable("work"))
    }

    /// Claims a run sent to this runner: its lease, shown this once.
    pub async fn claim(&self, run_id: &str) -> Result<String, ApiError> {
        let bytes = self
            .send(
                reqwest::Method::POST,
                &format!("/v1/runner/runs/{}/claim", urlencode(run_id)),
                None,
                Duration::from_secs(15),
            )
            .await?;
        let claimed: Value = serde_json::from_slice(&bytes).map_err(|_| unreadable("a claim"))?;
        claimed
            .get("lease")
            .and_then(Value::as_str)
            .filter(|lease| lease.starts_with("ofrl_"))
            .map(str::to_string)
            .ok_or_else(|| unreadable("a claim"))
    }

    /// Says what became of a session's sandbox (`POST /v1/runner/sessions/:sessionId/state`,
    /// the body of `/internal/sessions/:sessionId/state`). Tried once: the next report says it
    /// again.
    pub async fn session_state(
        &self,
        session_id: &str,
        state: &str,
        sandbox_id: Option<&str>,
        reason: Option<&str>,
    ) -> Result<(), ApiError> {
        let body = serde_json::json!({ "state": state, "sandboxId": sandbox_id, "reason": reason });
        self.send(
            reqwest::Method::POST,
            &format!("/v1/runner/sessions/{}/state", urlencode(session_id)),
            Some(&body),
            Duration::from_secs(15),
        )
        .await
        .map(|_| ())
    }

    /// A storage token for a session's folder, to save an evicted sandbox
    /// (`POST /v1/runner/sessions/:sessionId/storage-token`).
    pub async fn session_storage_token(&self, session_id: &str) -> Result<StorageToken, ApiError> {
        let bytes = self
            .send(
                reqwest::Method::POST,
                &format!(
                    "/v1/runner/sessions/{}/storage-token",
                    urlencode(session_id)
                ),
                None,
                Duration::from_secs(15),
            )
            .await?;
        serde_json::from_slice(&bytes).map_err(|_| unreadable("a storage token"))
    }

    /// Answers a source request.
    pub async fn reply(&self, request_id: &str, reply: &Value) -> Result<(), ApiError> {
        self.send(
            reqwest::Method::POST,
            &format!("/v1/runner/source-requests/{}/reply", urlencode(request_id)),
            Some(reply),
            Duration::from_secs(30),
        )
        .await
        .map(|_| ())
    }
}

/// One run this runner claimed: its lease, a client for its calls, and its MCP token once its
/// context arrived. No Debug: it holds both.
struct Lease {
    lease: String,
    client: Arc<ApiClient>,
    mcp_token: Option<String>,
    /// The last event number this runner gave the run (contracts/remote-runners.md, "Events").
    seq: u64,
    /// Events sent and not yet answered: their first number, and what they were. The same events
    /// sent again (the last event's retries) keep their numbers, so the API stores them once.
    pending: Option<(u64, String)>,
}

/// A 409 for event numbers the API already has with other events (after a restart): its last one.
fn seq_conflict(body: &[u8]) -> Option<u64> {
    let value: Value = serde_json::from_slice(body).ok()?;
    (value.pointer("/error/reason").and_then(Value::as_str) == Some("seq"))
        .then(|| value.pointer("/error/lastSeq").and_then(Value::as_u64))
        .flatten()
}

/// Waits between tries of an event while the API is down or answers 5xx.
const EVENT_RETRY_DELAYS: [Duration; 5] = [
    Duration::from_millis(250),
    Duration::from_millis(500),
    Duration::from_secs(1),
    Duration::from_secs(2),
    Duration::from_secs(4),
];

/// The runs this runner holds, by run id, with their leases.
pub struct RemoteRuns {
    base: String,
    runs: Mutex<HashMap<String, Lease>>,
    http: reqwest::Client,
    event_delays: Vec<Duration>,
}

/// Compares secrets without stopping at the first difference.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0u8, |diff, (x, y)| diff | (x ^ y))
            == 0
}

impl RemoteRuns {
    pub fn new(base: &str) -> anyhow::Result<Arc<RemoteRuns>> {
        Ok(Arc::new(RemoteRuns {
            base: base.trim_end_matches('/').to_string(),
            runs: Mutex::new(HashMap::new()),
            http: reqwest::Client::builder()
                .timeout(Duration::from_secs(30))
                .build()?,
            event_delays: EVENT_RETRY_DELAYS.to_vec(),
        }))
    }

    pub fn base(&self) -> &str {
        &self.base
    }

    /// Holds a run's lease, for its calls.
    pub fn open(&self, run_id: &str, lease: &str) -> anyhow::Result<()> {
        let client = Arc::new(ApiClient::for_run(&self.base, lease)?);
        self.runs.lock().unwrap().insert(
            run_id.to_string(),
            Lease {
                lease: lease.to_string(),
                client,
                mcp_token: None,
                seq: 0,
                pending: None,
            },
        );
        Ok(())
    }

    /// Lets a run's lease go: its calls and its MCP relay stop working here.
    pub fn close(&self, run_id: &str) {
        self.runs.lock().unwrap().remove(run_id);
    }

    pub fn lease(&self, run_id: &str) -> Option<String> {
        self.runs
            .lock()
            .unwrap()
            .get(run_id)
            .map(|lease| lease.lease.clone())
    }

    /// The run and lease whose MCP token this is, for the relay.
    pub fn by_mcp_token(&self, token: &str) -> Option<(String, String)> {
        self.runs
            .lock()
            .unwrap()
            .iter()
            .find_map(|(run_id, lease)| {
                lease
                    .mcp_token
                    .as_deref()
                    .filter(|known| same(known, token))
                    .map(|_| (run_id.clone(), lease.lease.clone()))
            })
    }

    pub fn held(&self) -> Vec<String> {
        self.runs.lock().unwrap().keys().cloned().collect()
    }

    fn client(&self, run_id: &str) -> Result<Arc<ApiClient>, ApiError> {
        self.runs
            .lock()
            .unwrap()
            .get(run_id)
            .map(|lease| lease.client.clone())
            .ok_or_else(|| ApiError {
                status: 404,
                message: "This runner holds no lease for that run.".into(),
            })
    }

    /// Numbers a run's events: the next numbers, or the same ones for the events it sent last
    /// and hasn't had an answer for. None: no lease for the run.
    fn number(&self, run_id: &str, what: &str, count: u64) -> Option<(String, u64)> {
        let mut runs = self.runs.lock().unwrap();
        let held = runs.get_mut(run_id)?;
        let first = match &held.pending {
            Some((first, sent)) if sent == what => *first,
            _ => {
                let first = held.seq + 1;
                held.seq += count;
                held.pending = Some((first, what.to_string()));
                first
            }
        };
        Some((held.lease.clone(), first))
    }

    /// The API has events up to `last` already: these get the numbers after it.
    fn renumber(&self, run_id: &str, last: u64, what: &str, count: u64) -> u64 {
        let mut runs = self.runs.lock().unwrap();
        let Some(held) = runs.get_mut(run_id) else {
            return last + 1;
        };
        held.seq = last + count;
        held.pending = Some((last + 1, what.to_string()));
        last + 1
    }

    fn answered(&self, run_id: &str) {
        if let Some(held) = self.runs.lock().unwrap().get_mut(run_id) {
            held.pending = None;
        }
    }

    /// Posts events of a run with its lease, each with its number in the run (`seq`), so the API
    /// stores each once however often it is sent. Tries again while the API is down, answers
    /// 5xx or asks to slow down (429); takes the numbers after the API's last one when the API
    /// has these numbers with other events (a restart started counting again).
    pub async fn post_events(
        &self,
        run_id: &str,
        events: &[(&str, &Value)],
    ) -> Result<(), ApiError> {
        let what = serde_json::to_string(&events).unwrap_or_default();
        let count = events.len() as u64;
        let (lease, mut first) = self.number(run_id, &what, count).ok_or_else(|| ApiError {
            status: 404,
            message: "This runner holds no lease for that run.".into(),
        })?;
        let url = format!("{}{REMOTE_RUNS}/{}/events", self.base, urlencode(run_id));
        let mut delays = self.event_delays.iter();
        let mut renumbered = false;
        loop {
            let body = json!({
                "events": events.iter().enumerate().map(|(i, (kind, data))| json!({ "seq": first + i as u64, "type": kind, "data": data })).collect::<Vec<_>>()
            });
            let sent = self
                .http
                .post(&url)
                .bearer_auth(&lease)
                .header("accept", "application/json")
                .json(&body)
                .send()
                .await;
            let result = match sent {
                Ok(response) if response.status().as_u16() == 409 && !renumbered => {
                    let bytes = response.bytes().await.unwrap_or_default();
                    match seq_conflict(&bytes) {
                        Some(last) => {
                            renumbered = true;
                            first = self.renumber(run_id, last, &what, count);
                            continue;
                        }
                        None => Err(ApiError {
                            status: 409,
                            message: serde_json::from_slice::<Value>(&bytes)
                                .ok()
                                .and_then(|v| {
                                    v.pointer("/error/message")
                                        .and_then(Value::as_str)
                                        .map(str::to_string)
                                })
                                .unwrap_or_else(|| "The API answered 409.".into()),
                        }),
                    }
                }
                Ok(response) => answer(response, &self.base).await.map(|_| ()),
                Err(error) => Err(unreachable(&self.base, &error)),
            };
            match result {
                Err(error) if error.transient() => match delays.next() {
                    Some(delay) => tokio::time::sleep(*delay).await,
                    None => return Err(error),
                },
                Ok(()) => {
                    self.answered(run_id);
                    return Ok(());
                }
                other => return other,
            }
        }
    }
}

#[async_trait]
impl Api for RemoteRuns {
    /// The run's context, with its lease. It carries no model key: the API sends none to a
    /// remote runner. Its MCP token is kept for the relay.
    async fn context(&self, run_id: &str) -> Result<RunContext, ApiError> {
        let ctx = self.client(run_id)?.context(run_id).await?;
        if let Some(lease) = self.runs.lock().unwrap().get_mut(run_id) {
            lease.mcp_token = Some(ctx.mcp.token.clone());
        }
        Ok(ctx)
    }

    async fn storage_token(&self, run_id: &str) -> Result<StorageToken, ApiError> {
        self.client(run_id)?.storage_token(run_id).await
    }

    async fn expire_approval(
        &self,
        run_id: &str,
        approval_id: &str,
    ) -> Result<ExpiredApproval, ApiError> {
        self.client(run_id)?
            .expire_approval(run_id, approval_id)
            .await
    }

    async fn borrow_spend(
        &self,
        run_id: &str,
        spent_cents: f64,
        min_cents: f64,
        want_cents: f64,
    ) -> Result<SpendGrant, BorrowError> {
        self.client(run_id)
            .map_err(BorrowError::Failed)?
            .borrow_spend(run_id, spent_cents, min_cents, want_cents)
            .await
    }

    /// A server's run's secrets, with its lease (`POST /v1/runner/runs/:runId/secrets`,
    /// contracts/run-locations.md, "Secrets on a server"): those the workspace keeps from
    /// servers come back refused, with the API's words. Never log the answer.
    async fn secret_values(
        &self,
        run_id: &str,
        refs: &[String],
    ) -> Result<crate::secrets::SecretValues, ApiError> {
        self.client(run_id)?.secret_values(run_id, refs).await
    }

    /// A branch this server's run made (`POST /v1/runner/runs/:runId/github/branches`, with its
    /// lease): the deployment's git proxy reports its pushes, but only the run sees a branch it
    /// made and didn't push.
    async fn git_branch_made(
        &self,
        run_id: &str,
        mount_id: &str,
        branch: &str,
    ) -> Result<(), ApiError> {
        self.client(run_id)?
            .git_branch_made(run_id, mount_id, branch)
            .await
    }

    /// A lead's or a helper's turn ended (`POST /v1/runner/runs/:runId/turn-ended`, with its
    /// lease; contracts/remote-runners.md).
    async fn turn_ended(
        &self,
        run_id: &str,
        ended: &crate::api::TurnEnded,
    ) -> Result<crate::api::TurnAnswer, ApiError> {
        self.client(run_id)?.turn_ended(run_id, ended).await
    }
}

/// A remote runner's events: each run's, posted with its lease, in the order its sink writes them.
pub struct RemoteEvents {
    runs: Arc<RemoteRuns>,
}

impl RemoteEvents {
    pub fn new(runs: Arc<RemoteRuns>) -> RemoteEvents {
        RemoteEvents { runs }
    }
}

#[async_trait]
impl EventWriter for RemoteEvents {
    async fn write(&self, run_id: &str, kind: &str, data: &Value) -> anyhow::Result<()> {
        self.runs
            .post_events(run_id, &[(kind, data)])
            .await
            .map_err(|error| anyhow::anyhow!("{} ({})", error.message, error.status))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RUN: &str = "3f8e1c2a-0000-4000-8000-0000000000ee";

    #[test]
    fn reads_the_work_polls_items() {
        assert_eq!(
            WorkItem::parse(&json!({ "type": "run", "runId": RUN })),
            WorkItem::Run(RUN.into())
        );
        // A session the API ended (contracts/run-locations.md, "Sessions on a server").
        assert_eq!(
            WorkItem::parse(
                &json!({ "type": "session", "session": { "id": RUN, "action": "end", "reason": "expired" } })
            ),
            WorkItem::EndSession {
                id: RUN.into(),
                reason: Some("expired".into())
            }
        );
        assert_eq!(
            WorkItem::parse(
                &json!({ "type": "session", "session": { "id": RUN, "action": "pause" } })
            ),
            WorkItem::Unknown
        );
        assert_eq!(
            WorkItem::parse(
                &json!({ "type": "session", "session": { "id": "x".repeat(65), "action": "end" } })
            ),
            WorkItem::Unknown
        );
        assert_eq!(
            WorkItem::parse(&json!({ "type": "run", "runId": "../other" })),
            WorkItem::Unknown
        );
        assert_eq!(
            WorkItem::parse(
                &json!({ "type": "control", "control": { "runId": RUN, "type": "resume", "approvalId": RUN, "decision": "deny", "message": "Not now", "by": { "userId": "u", "name": "Alex Morgan" } } })
            ),
            WorkItem::Control(Control::Resume {
                run_id: RUN.into(),
                approval_id: RUN.into(),
                decision: crate::protocol::Decision::Deny,
                message: Some("Not now".into()),
                by: Some(crate::protocol::PersonRef {
                    user_id: "u".into(),
                    name: "Alex Morgan".into()
                }),
            })
        );
        assert_eq!(
            WorkItem::parse(
                &json!({ "type": "control", "control": { "runId": RUN, "type": "hold", "approvalId": RUN } })
            ),
            WorkItem::Control(Control::Hold {
                run_id: RUN.into(),
                approval_id: RUN.into()
            })
        );
        // A lead's turn told to end, and a helper's interrupted (contracts/agent-swarms.md).
        for kind in ["yield", "steer"] {
            let expected = if kind == "yield" {
                Control::Yield { run_id: RUN.into() }
            } else {
                Control::Steer { run_id: RUN.into() }
            };
            assert_eq!(
                WorkItem::parse(
                    &json!({ "type": "control", "control": { "runId": RUN, "type": kind } })
                ),
                WorkItem::Control(expected)
            );
        }
        // A person's message while the run works, and its removal (contracts/agent-runs.md,
        // "Messages while a run works"), as the API's work poll passes them on.
        assert_eq!(
            WorkItem::parse(
                &json!({ "type": "control", "control": { "runId": RUN, "type": "message", "messageId": RUN, "text": "Use the blue logo.", "name": "Alex Morgan", "delivery": "follow_up" } })
            ),
            WorkItem::Control(Control::Message {
                run_id: RUN.into(),
                message: crate::inbox::RunMessage {
                    message_id: RUN.into(),
                    text: "Use the blue logo.".into(),
                    name: "Alex Morgan".into(),
                    delivery: crate::inbox::Delivery::FollowUp,
                },
            })
        );
        assert_eq!(
            WorkItem::parse(
                &json!({ "type": "control", "control": { "runId": RUN, "type": "drop_message", "messageId": RUN } })
            ),
            WorkItem::Control(Control::DropMessage {
                run_id: RUN.into(),
                message_id: RUN.into()
            })
        );
        // A plan's approved rules (contracts/agent-runs.md, "Plan first"), as an object; rules
        // that can't be read are no control at all.
        assert_eq!(
            WorkItem::parse(
                &json!({ "type": "control", "control": { "runId": RUN, "type": "rules", "rules": { "*": "ask", "shell": "allowed" } } })
            ),
            WorkItem::Control(Control::Rules {
                run_id: RUN.into(),
                rules: crate::rules::rules(&[
                    ("*", crate::rules::Rule::Ask),
                    ("shell", crate::rules::Rule::Allowed)
                ]),
            })
        );
        for bad in [json!(null), json!({}), json!("{\"shell\":\"allowed\"}")] {
            assert_eq!(
                WorkItem::parse(
                    &json!({ "type": "control", "control": { "runId": RUN, "type": "rules", "rules": bad } })
                ),
                WorkItem::Unknown
            );
        }
        assert!(matches!(
            WorkItem::parse(&json!({ "type": "source", "request": { "id": "q1" } })),
            WorkItem::Source(_)
        ));
        assert_eq!(
            WorkItem::parse(&json!({ "type": "later" })),
            WorkItem::Unknown
        );
    }

    /// A fake API that stores events by their number once, as the API does: the same number with
    /// the same event is taken and ignored, with another event refused with its last number.
    #[tokio::test]
    async fn numbers_a_runs_events_so_the_api_stores_each_once() {
        #[derive(Default)]
        struct Store {
            stored: Vec<(u64, Value)>,
            sent: Vec<u64>,
            lose_first_answer: bool,
        }
        let store: Arc<Mutex<Store>> = Arc::new(Mutex::new(Store {
            lose_first_answer: true,
            ..Default::default()
        }));
        let api = store.clone();
        let app = axum::Router::new().fallback(move |body: String| {
            let api = api.clone();
            async move {
                let body: Value = serde_json::from_str(&body).unwrap();
                let event = &body["events"][0];
                let (seq, data) = (event["seq"].as_u64().unwrap(), event["data"].clone());
                let mut store = api.lock().unwrap();
                store.sent.push(seq);
                let last = store.stored.last().map(|(n, _)| *n).unwrap_or(0);
                match store.stored.iter().find(|(n, _)| *n == seq) {
                    Some((_, same)) if *same == data => {}
                    Some(_) => {
                        let refused = json!({ "error": { "code": "conflict", "message": "taken", "reason": "seq", "seq": seq, "lastSeq": last } });
                        return (axum::http::StatusCode::CONFLICT, refused.to_string());
                    }
                    None => store.stored.push((seq, data)),
                }
                if std::mem::take(&mut store.lose_first_answer) {
                    // Stored, but the answer is lost: the runner sends it again.
                    return (axum::http::StatusCode::BAD_GATEWAY, "{}".into());
                }
                (axum::http::StatusCode::ACCEPTED, json!({ "accepted": 1 }).to_string())
            }
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        let runs = RemoteRuns::new(&url).unwrap();
        runs.open(RUN, "ofrl_the_runs_lease").unwrap();
        let (a, b, c) = (
            json!({ "text": "a" }),
            json!({ "text": "b" }),
            json!({ "error": "The runner restarted." }),
        );
        runs.post_events(RUN, &[("message.delta", &a)])
            .await
            .unwrap();
        runs.post_events(RUN, &[("message.delta", &b)])
            .await
            .unwrap();
        // A restarted runner counts from 1 again: the API's 409 gives it the number to go on from.
        let restarted = RemoteRuns::new(&url).unwrap();
        restarted.open(RUN, "ofrl_the_runs_lease").unwrap();
        restarted
            .post_events(RUN, &[("run.failed", &c)])
            .await
            .unwrap();

        let store = store.lock().unwrap();
        assert_eq!(store.sent, vec![1, 1, 2, 1, 3]);
        assert_eq!(store.stored, vec![(1, a), (2, b), (3, c)]);
    }

    #[tokio::test]
    async fn calls_for_a_run_with_its_lease_at_the_remote_paths() {
        let seen: Arc<Mutex<Vec<(String, String)>>> = Arc::default();
        let log = seen.clone();
        let app = axum::Router::new().fallback(
            move |uri: axum::http::Uri, headers: axum::http::HeaderMap| {
                let log = log.clone();
                async move {
                    let auth = headers
                        .get("authorization")
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or_default()
                        .to_string();
                    log.lock().unwrap().push((uri.path().to_string(), auth));
                    let body = if uri.path().ends_with("/storage-token") {
                        json!({ "token": "st", "expiresAt": "2026-11-24T10:10:00Z" })
                    } else if uri.path().ends_with("/secrets") {
                        json!({
                            "secrets": [{ "name": "ORDERS_DB_URL", "valueRef": "ref-1", "value": "postgres://orders.acme.example/db" }],
                            "refused": [{ "name": "STRIPE_SECRET_KEY", "valueRef": "ref-2", "reason": "not_on_servers", "message": "Acme doesn't send secrets to personal servers" }],
                        })
                    } else if uri.path().ends_with("/expire") {
                        json!({ "status": "expired", "decision": null, "message": null, "expired": 1 })
                    } else if uri.path().ends_with("/turn-ended") {
                        json!({ "next": "park" })
                    } else {
                        json!({ "grantedCents": 100, "borrowedCents": 100, "heldCents": 100 })
                    };
                    (axum::http::StatusCode::OK, body.to_string())
                }
            },
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let runs = RemoteRuns::new(&url).unwrap();
        // A run it holds no lease for: nothing is sent.
        assert_eq!(runs.storage_token(RUN).await.err().unwrap().status, 404);
        runs.open(RUN, "ofrl_the_runs_lease").unwrap();
        assert_eq!(runs.storage_token(RUN).await.unwrap().token, "st");
        assert_eq!(runs.expire_approval(RUN, RUN).await.unwrap().expired, 1);
        assert_eq!(
            runs.borrow_spend(RUN, 0.0, 1.0, 100.0)
                .await
                .unwrap()
                .granted_cents,
            100.0
        );
        let values = runs
            .secret_values(RUN, &["ref-1".into(), "ref-2".into()])
            .await
            .unwrap();
        assert_eq!(values.secrets[0].name, "ORDERS_DB_URL");
        assert_eq!(values.refused[0].reason, "not_on_servers");
        assert_eq!(
            values.refused[0].message.as_deref(),
            Some("Acme doesn't send secrets to personal servers")
        );
        // A lead's turn on a person's own server (contracts/remote-runners.md).
        let ended = crate::api::TurnEnded {
            turn: 1,
            stop_reason: "end_turn".into(),
            usage: crate::api::TurnUsage {
                input_tokens: 10,
                output_tokens: 2,
                cost_cents: Some(0.1),
                working_seconds: 3,
            },
            spent_cents: 0.1,
            summary: Some("Started 2 helpers.".into()),
        };
        assert_eq!(
            runs.turn_ended(RUN, &ended).await.unwrap(),
            crate::api::TurnAnswer::Park
        );
        assert_eq!(
            *seen.lock().unwrap(),
            vec![
                (
                    format!("/v1/runner/runs/{RUN}/storage-token"),
                    "Bearer ofrl_the_runs_lease".to_string()
                ),
                (
                    format!("/v1/runner/runs/{RUN}/approvals/{RUN}/expire"),
                    "Bearer ofrl_the_runs_lease".to_string()
                ),
                (
                    format!("/v1/runner/runs/{RUN}/spend/borrow"),
                    "Bearer ofrl_the_runs_lease".to_string()
                ),
                (
                    format!("/v1/runner/runs/{RUN}/secrets"),
                    "Bearer ofrl_the_runs_lease".to_string()
                ),
                (
                    format!("/v1/runner/runs/{RUN}/turn-ended"),
                    "Bearer ofrl_the_runs_lease".to_string()
                ),
            ]
        );
        runs.close(RUN);
        assert!(runs.lease(RUN).is_none());
        assert!(runs.post_events(RUN, &[]).await.is_err());
    }
}
