//! The calls this Mac makes to the API for "Run my tasks on this Mac" (contracts/remote-runners.md,
//! "A person's Mac"; contracts/desktop.md, "The channel"):
//!
//! - with the account's desktop session: making, renaming and turning off this Mac's runner;
//! - with the Mac's runner token (`ofrn_…`): heartbeats, the work poll and claims;
//! - with a run's lease (`ofrl_…`): that run's context, events and approval expiry.
//!
//! The tokens go in `Authorization` headers only, never in a URL or a log line.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use url::Url;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClientError {
    /// The HTTP status, or 0 when the API couldn't be reached.
    pub status: u16,
    pub message: String,
    /// `error.reason`, such as `seq` on a 409 for event numbers.
    pub reason: Option<String>,
    /// `error.lastSeq` with `reason: "seq"`.
    pub last_seq: Option<u64>,
}

impl ClientError {
    fn network(error: reqwest::Error) -> Self {
        Self { status: 0, message: format!("Otterflo isn't reachable ({}).", error.without_url()), reason: None, last_seq: None }
    }

    /// Worth trying again: no answer, the API is down or busy, or asks to slow down.
    pub fn transient(&self) -> bool {
        self.status == 0 || self.status == 429 || self.status >= 500
    }
}

impl std::fmt::Display for ClientError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

/// `{ "error": { "code", "message", "reason", "lastSeq" } }`.
pub fn error_from(status: u16, body: &[u8]) -> ClientError {
    let value: Value = serde_json::from_slice(body).unwrap_or_default();
    let detail = value.get("error").filter(|error| error.is_object()).unwrap_or(&value);
    ClientError {
        status,
        message: detail
            .get("message")
            .and_then(Value::as_str)
            .filter(|message| !message.trim().is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| format!("Otterflo answered {status}.")),
        reason: detail.get("reason").and_then(Value::as_str).map(str::to_string),
        last_seq: detail.get("lastSeq").and_then(Value::as_u64),
    }
}

/// This Mac as the API lists it (`GET/POST /v1/workspaces/:id/runners/mine`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MacRunner {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub when_away: Option<String>,
    /// "Keep this Mac awake for runs", from an API that keeps it on the row.
    #[serde(default)]
    pub keep_awake: Option<String>,
}

/// The answer that makes a Mac: the runner and its token, shown this once.
#[derive(Debug, Clone, Deserialize)]
pub struct CreatedMac {
    #[serde(flatten)]
    pub runner: MacRunner,
    pub token: String,
}

/// `GET /v1/runner/work`'s answer.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Work {
    pub cursor: String,
    #[serde(default)]
    pub items: Vec<Value>,
}

/// What a heartbeat reports (contracts/desktop.md, "The channel").
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Heartbeat {
    pub version: String,
    /// The agents ready here: their CLI and adapter both found (`claude-code`, `codex`).
    pub agents: Vec<String>,
    pub models: Vec<String>,
    pub sandbox: bool,
    pub sources: Vec<String>,
    pub runs: Vec<String>,
    /// Each ready agent's account, as its own CLI reports it, by harness. Never a credential.
    pub accounts: std::collections::BTreeMap<String, AccountReport>,
    /// Claude Code's alone, for an API from before 2026-11-28 (deprecated).
    pub claude_code: ClaudeCodeReport,
    /// `{ source, batteryPercent, keepingAwake }` (contracts/run-locations.md, "Fields and events").
    #[serde(skip_serializing_if = "Option::is_none")]
    pub power: Option<crate::power::PowerReport>,
}

/// One agent's account in the heartbeat.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct AccountReport {
    pub version: Option<String>,
    pub plan: Option<String>,
    pub email: Option<String>,
    /// How its CLI says it is signed in: Codex's `chatgpt` or `apiKey`, Claude Code's `authMethod`.
    pub method: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct ClaudeCodeReport {
    pub version: Option<String>,
    pub plan: Option<String>,
    pub email: Option<String>,
}

#[derive(Clone)]
pub struct Client {
    base: Url,
    http: reqwest::Client,
}

impl Client {
    pub fn new(base: Url, user_agent: &str) -> anyhow::Result<Self> {
        let http =
            reqwest::Client::builder().user_agent(user_agent).timeout(Duration::from_secs(30)).connect_timeout(Duration::from_secs(10)).build()?;
        Ok(Self { base, http })
    }

    /// The API's address joined with these path parts, each percent-encoded.
    fn url(&self, parts: &[&str]) -> Url {
        let mut url = self.base.clone();
        url.path_segments_mut().expect("an http(s) base").clear().extend(parts);
        url
    }

    async fn send(&self, request: reqwest::RequestBuilder) -> Result<Value, ClientError> {
        let response = request.header("accept", "application/json").send().await.map_err(ClientError::network)?;
        let status = response.status().as_u16();
        let body = response.bytes().await.map_err(ClientError::network)?;
        if status >= 400 {
            return Err(error_from(status, &body));
        }
        if body.is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_slice(&body).map_err(|_| ClientError {
            status: 502,
            message: "Otterflo answered something this app can't read.".into(),
            reason: None,
            last_seq: None,
        })
    }

    fn read<T: for<'de> Deserialize<'de>>(value: Value) -> Result<T, ClientError> {
        serde_json::from_value(value).map_err(|_| ClientError {
            status: 502,
            message: "Otterflo answered something this app can't read.".into(),
            reason: None,
            last_seq: None,
        })
    }

    // With the account's desktop session -----------------------------------------------------

    /// `POST /v1/workspaces/:id/runners/mine`: this Mac, with its token shown this once.
    pub async fn create_mac(&self, session: &str, workspace_id: &str, name: &str) -> Result<CreatedMac, ClientError> {
        let url = self.url(&["v1", "workspaces", workspace_id, "runners", "mine"]);
        Self::read(self.send(self.http.post(url).bearer_auth(session).json(&json!({ "name": name }))).await?)
    }

    /// `PATCH /v1/runners/:id`.
    pub async fn update_mac(&self, session: &str, runner_id: &str, body: Value) -> Result<MacRunner, ClientError> {
        let url = self.url(&["v1", "runners", runner_id]);
        Self::read(self.send(self.http.patch(url).bearer_auth(session).json(&body)).await?)
    }

    /// `DELETE /v1/runners/:id`. One already gone counts as turned off.
    pub async fn delete_mac(&self, session: &str, runner_id: &str) -> Result<(), ClientError> {
        let url = self.url(&["v1", "runners", runner_id]);
        match self.send(self.http.delete(url).bearer_auth(session)).await {
            Ok(_) => Ok(()),
            Err(error) if error.status == 404 => Ok(()),
            Err(error) => Err(error),
        }
    }

    // With the Mac's runner token --------------------------------------------------------------

    pub async fn heartbeat(&self, token: &str, body: &Heartbeat) -> Result<Value, ClientError> {
        let url = self.url(&["v1", "runner", "heartbeat"]);
        self.send(self.http.post(url).bearer_auth(token).json(body)).await
    }

    /// Waits for work up to `wait` seconds. `runs: false` leaves queued runs out (this app is full).
    pub async fn work(&self, token: &str, wait: u64, after: Option<&str>, runs: bool) -> Result<Work, ClientError> {
        let mut url = self.url(&["v1", "runner", "work"]);
        {
            let mut query = url.query_pairs_mut();
            query.append_pair("wait", &wait.to_string());
            if let Some(after) = after {
                query.append_pair("after", after);
            }
            if !runs {
                query.append_pair("runs", "0");
            }
        }
        let request = self.http.get(url).bearer_auth(token).timeout(Duration::from_secs(wait + 20));
        Self::read(self.send(request).await?)
    }

    /// Claims a queued run sent to this Mac: its lease, shown this once.
    pub async fn claim(&self, token: &str, run_id: &str) -> Result<String, ClientError> {
        let url = self.url(&["v1", "runner", "runs", run_id, "claim"]);
        let answer = self.send(self.http.post(url).bearer_auth(token)).await?;
        answer.get("lease").and_then(Value::as_str).map(str::to_string).ok_or_else(|| ClientError {
            status: 502,
            message: "Otterflo's claim answer had no lease.".into(),
            reason: None,
            last_seq: None,
        })
    }

    // With a run's lease -----------------------------------------------------------------------

    pub async fn context(&self, lease: &str, run_id: &str) -> Result<Value, ClientError> {
        let url = self.url(&["v1", "runner", "runs", run_id, "context"]);
        self.send(self.http.get(url).bearer_auth(lease)).await
    }

    /// `POST /v1/runner/runs/:id/events` with `[{ seq, type, data }]`.
    pub async fn events(&self, lease: &str, run_id: &str, events: &[Value]) -> Result<(), ClientError> {
        let url = self.url(&["v1", "runner", "runs", run_id, "events"]);
        self.send(self.http.post(url).bearer_auth(lease).json(&json!({ "events": events }))).await.map(|_| ())
    }

    /// An approval card nobody answered in time: `{ status, decision, message, expired }`.
    pub async fn expire(&self, lease: &str, run_id: &str, approval_id: &str) -> Result<Value, ClientError> {
        let url = self.url(&["v1", "runner", "runs", run_id, "approvals", approval_id, "expire"]);
        self.send(self.http.post(url).bearer_auth(lease)).await
    }

    /// `GET /v1/tasks/:taskId/pull-requests?workspaceId=`, with the account's session: the task's
    /// branches, each with its pull request (`[{ mountId, branch, pullRequest: { state } | null }]`).
    pub async fn task_branches(&self, session: &str, workspace_id: &str, task_id: &str) -> Result<Value, ClientError> {
        let mut url = self.url(&["v1", "tasks", task_id, "pull-requests"]);
        url.query_pairs_mut().append_pair("workspaceId", workspace_id);
        self.send(self.http.get(url).bearer_auth(session)).await
    }

    /// `GET /v1/chats/:chatId/branches`, with the account's session: the chat's branches, each with
    /// its pull request.
    pub async fn chat_branches(&self, session: &str, chat_id: &str) -> Result<Value, ClientError> {
        let url = self.url(&["v1", "chats", chat_id, "branches"]);
        self.send(self.http.get(url).bearer_auth(session)).await
    }

    /// `POST /v1/runner/runs/:id/github/pushes` with `{ mountId, branch, before, after, commits,
    /// forced }`: the run's branch moved on GitHub, pushed from this Mac's worktree.
    pub async fn pushed(&self, lease: &str, run_id: &str, push: &Value) -> Result<(), ClientError> {
        let url = self.url(&["v1", "runner", "runs", run_id, "github", "pushes"]);
        self.send(self.http.post(url).bearer_auth(lease).json(push)).await.map(|_| ())
    }

    /// `POST /v1/runner/runs/:id/github/branches` with `{ mountId, branch }`: the conversation's
    /// branch was made in this Mac's worktree, the first time the agent changed the repo. The
    /// answer: `{ mountId, branch, baseBranch }`.
    pub async fn branch_made(&self, lease: &str, run_id: &str, branch: &Value) -> Result<Value, ClientError> {
        let url = self.url(&["v1", "runner", "runs", run_id, "github", "branches"]);
        self.send(self.http.post(url).bearer_auth(lease).json(branch)).await
    }

    /// `POST /v1/runner/runs/:id/turn-ended` with `{ turn, stopReason, usage, spentCents, summary }`:
    /// a lead's or a helper's turn ended (contracts/agent-swarms.md, "Runner protocol"). The
    /// answer: `{ next: "finish" | "prompt" | "park" }`, with `text` for a prompt.
    pub async fn turn_ended(&self, lease: &str, run_id: &str, turn: &Value) -> Result<Value, ClientError> {
        let url = self.url(&["v1", "runner", "runs", run_id, "turn-ended"]);
        self.send(self.http.post(url).bearer_auth(lease).json(turn)).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_apis_errors_with_the_event_number_it_has() {
        let error = error_from(409, br#"{"error":{"code":"conflict","message":"taken","reason":"seq","seq":3,"lastSeq":7}}"#);
        assert_eq!((error.status, error.reason.as_deref(), error.last_seq), (409, Some("seq"), Some(7)));
        assert!(!error.transient());
        assert_eq!(error_from(500, b"<html>").message, "Otterflo answered 500.");
        assert!(error_from(503, b"").transient());
        assert!(error_from(429, b"").transient());
        assert!(!error_from(401, b"").transient());
    }

    #[test]
    fn puts_ids_in_the_path_encoded_and_tokens_nowhere_in_it() {
        let client = Client::new(Url::parse("http://api.otterflo.localhost:4300").unwrap(), "test").unwrap();
        assert_eq!(client.url(&["v1", "runner", "runs", "a/b", "claim"]).as_str(), "http://api.otterflo.localhost:4300/v1/runner/runs/a%2Fb/claim");
    }

    #[test]
    fn sends_the_heartbeat_the_contract_lists() {
        let codex = AccountReport { version: Some("0.171.0".into()), plan: Some("Plus".into()), email: None, method: Some("chatgpt".into()) };
        let body = serde_json::to_value(Heartbeat {
            version: "0.0.1".into(),
            agents: vec!["claude-code".into(), "codex".into()],
            accounts: [("codex".to_string(), codex)].into_iter().collect(),
            claude_code: ClaudeCodeReport { version: Some("2.1.323".into()), plan: Some("Max".into()), email: None },
            ..Heartbeat::default()
        })
        .unwrap();
        assert_eq!(
            body,
            json!({
                "version": "0.0.1",
                "agents": ["claude-code", "codex"],
                "models": [],
                "sandbox": false,
                "sources": [],
                "runs": [],
                "accounts": { "codex": { "version": "0.171.0", "plan": "Plus", "email": null, "method": "chatgpt" } },
                "claudeCode": { "version": "2.1.323", "plan": "Max", "email": null }
            })
        );
    }

    #[test]
    fn reads_a_created_mac_with_its_token() {
        let created: CreatedMac =
            serde_json::from_value(json!({ "id": "r1", "name": "Alex’s Mac", "whenAway": "ask", "status": "offline", "token": "ofrn_x" })).unwrap();
        assert_eq!((created.runner.id.as_str(), created.token.as_str(), created.runner.when_away.as_deref()), ("r1", "ofrn_x", Some("ask")));
    }
}
