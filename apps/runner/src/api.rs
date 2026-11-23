//! The product API's internal routes for runners (`Authorization: Bearer <AGENTS_SERVICE_TOKEN>`),
//! as contracts/agent-runs.md has them under "Worker protocol".

use crate::protocol::{Decision, RunContext};
use async_trait::async_trait;
use serde::Deserialize;
use std::time::Duration;

/// The API answered with an error. `status` 0: it could not be reached.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
#[error("{message}")]
pub struct ApiError {
    pub status: u16,
    pub message: String,
}

impl ApiError {
    /// Worth trying again: the API was down or answered 5xx.
    pub fn transient(&self) -> bool {
        self.status == 0 || self.status >= 500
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

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageToken {
    pub token: String,
    pub expires_at: String,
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
}

pub struct ApiClient {
    base_url: String,
    token: String,
    http: reqwest::Client,
    delays: Vec<Duration>,
}

impl ApiClient {
    pub fn new(base_url: &str, token: &str) -> anyhow::Result<ApiClient> {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .build()?;
        Ok(ApiClient {
            base_url: base_url.trim_end_matches('/').to_string(),
            token: token.to_string(),
            http,
            delays: RETRY_DELAYS.to_vec(),
        })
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

fn path(run_id: &str, rest: &str) -> String {
    format!("/internal/runs/{}{rest}", urlencode(run_id))
}

fn urlencode(value: &str) -> String {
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
            .retrying(reqwest::Method::GET, &path(run_id, "/context"))
            .await?;
        RunContext::parse(&body).map_err(|error| ApiError {
            status: 502,
            message: format!("The API sent a run context the runner can't read ({error})."),
        })
    }

    /// A storage token for a task run's agent, for the share root of its folder. Tokens live 10 minutes.
    async fn storage_token(&self, run_id: &str) -> Result<StorageToken, ApiError> {
        let body = self
            .retrying(reqwest::Method::POST, &path(run_id, "/storage-token"))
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
                &path(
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

    #[test]
    fn waits_about_a_minute_in_all() {
        let total: Duration = RETRY_DELAYS.iter().sum();
        assert!(
            total >= Duration::from_secs(55) && total <= Duration::from_secs(75),
            "{total:?}"
        );
    }
}
