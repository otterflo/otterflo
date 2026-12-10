//! The MCP relay of a remote runner (contracts/remote-runners.md, "The MCP relay"). Its sandboxes
//! reach its model proxy and nothing else, so the proxy also answers `/mcp`: a call with a run's
//! MCP token (`Bearer ofr_…`, the one this runner got in that run's context) goes on to the
//! API's `/v1/runner/mcp` with the run's lease beside it. Any other token answers 401, and the
//! sandbox never sees the lease.

use super::client::RemoteRuns;
use crate::proxy::{MAX_MCP_CALL_BYTES, McpRelay, mcp_call_too_large};
use async_trait::async_trait;
use axum::body::Body;
use axum::extract::Request;
use axum::http::{HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use std::sync::Arc;
use std::time::Duration;

/// The header that carries the run's lease to the API.
pub const LEASE_HEADER: &str = "otterflo-run-lease";
/// The API's path for relayed MCP calls.
pub const API_MCP_PATH: &str = "/v1/runner/mcp";
/// Request headers passed on, besides the authorization.
const PASSED: [&str; 5] = [
    "content-type",
    "accept",
    "mcp-session-id",
    "mcp-protocol-version",
    "last-event-id",
];
/// Answer headers passed back.
const RETURNED: [&str; 3] = ["content-type", "mcp-session-id", "cache-control"];
/// A call held for an approval waits up to 9 minutes at the API: the relay waits longer.
const CALL_TIMEOUT: Duration = Duration::from_secs(11 * 60);

pub struct LeaseRelay {
    runs: Arc<RemoteRuns>,
    url: String,
    http: reqwest::Client,
}

impl LeaseRelay {
    pub fn new(runs: Arc<RemoteRuns>) -> anyhow::Result<LeaseRelay> {
        let url = format!("{}{API_MCP_PATH}", runs.base());
        Ok(LeaseRelay {
            runs,
            url,
            http: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(15))
                .timeout(CALL_TIMEOUT)
                .build()?,
        })
    }
}

fn refused(status: StatusCode, message: &str) -> Response {
    let body = serde_json::json!({ "error": { "code": if status == StatusCode::UNAUTHORIZED { "unauthorized" } else { "unavailable" }, "message": message } });
    (
        status,
        [("content-type", "application/json")],
        body.to_string(),
    )
        .into_response()
}

fn run_token(request: &Request) -> Option<String> {
    let header = request.headers().get("authorization")?.to_str().ok()?;
    let (scheme, token) = header.split_once(char::is_whitespace)?;
    let token = token.trim();
    (scheme.eq_ignore_ascii_case("bearer") && token.starts_with("ofr_")).then(|| token.to_string())
}

#[async_trait]
impl McpRelay for LeaseRelay {
    async fn relay(&self, request: Request) -> Response {
        let Some(token) = run_token(&request) else {
            return refused(
                StatusCode::UNAUTHORIZED,
                "Send the run's token: Authorization: Bearer ofr_…",
            );
        };
        let Some((run_id, lease)) = self.runs.by_mcp_token(&token) else {
            return refused(
                StatusCode::UNAUTHORIZED,
                "This run token is not one of this runner's runs, or its run has ended.",
            );
        };
        let method = request.method().clone();
        let query = request
            .uri()
            .query()
            .map(|q| format!("?{q}"))
            .unwrap_or_default();
        let mut upstream = self
            .http
            .request(method, format!("{}{query}", self.url))
            .header("authorization", format!("Bearer {token}"))
            .header(LEASE_HEADER, lease);
        for name in PASSED {
            if let Some(value) = request.headers().get(name) {
                upstream = upstream.header(name, value.clone());
            }
        }
        // write_file sends whole files as JSON, a binary one as base64: as large as a server's
        // relay takes (`MAX_MCP_CALL_BYTES`).
        let body = match axum::body::to_bytes(request.into_body(), MAX_MCP_CALL_BYTES).await {
            Ok(body) => body,
            Err(_) => {
                return refused(StatusCode::PAYLOAD_TOO_LARGE, &mcp_call_too_large());
            }
        };
        let answer = match upstream.body(body).send().await {
            Ok(answer) => answer,
            Err(error) => {
                tracing::warn!("Run {run_id}: the MCP relay could not reach the API: {error}");
                return refused(
                    StatusCode::BAD_GATEWAY,
                    "The runner could not reach Otterflo's MCP server. Try again shortly.",
                );
            }
        };
        let status =
            StatusCode::from_u16(answer.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
        let mut response = Response::builder().status(status);
        for name in RETURNED {
            if let Some(value) = answer.headers().get(name)
                && let Ok(value) = HeaderValue::from_bytes(value.as_bytes())
            {
                response = response.header(name, value);
            }
        }
        response
            .body(Body::from_stream(answer.bytes_stream()))
            .unwrap_or_else(|_| {
                refused(
                    StatusCode::BAD_GATEWAY,
                    "The MCP server's answer could not be passed on.",
                )
            })
    }
}
