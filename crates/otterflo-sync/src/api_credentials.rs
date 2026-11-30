//! [`Credentials`] for Rust callers (the demo, the CLI, tests): mints storage tokens and move
//! tickets from the product API with a bearer secret, either a workspace API key (`ofk_…`) or a
//! desktop session token (`ofd_…`, `contracts/desktop.md`, "Signing in").
//!
//! Only a desktop session may label its tokens (`{ agent, device }`); the API refuses labels
//! from anything else (`400`). So with an API key the labels the engine asks for are left out,
//! and changes are recorded as the person's, without a device.

use std::time::Duration;

use serde::Deserialize;
use serde_json::{Value, json};

use crate::token::{Credentials, CredentialsError, StorageToken, TokenRequest};

pub struct ApiCredentials {
    http: reqwest::Client,
    api_url: String,
    workspace_id: String,
    bearer: String,
    /// Whether the API takes labels from this secret (a desktop session).
    labels: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TokenAnswer {
    token: String,
    storage_url: String,
}

#[derive(Deserialize)]
struct TicketAnswer {
    ticket: String,
}

impl ApiCredentials {
    /// `api_url` is the product API's address, such as `http://api.otterflo.localhost:4300`.
    pub fn new(api_url: &str, workspace_id: &str, bearer: &str) -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .user_agent(concat!("otterflo-sync/", env!("CARGO_PKG_VERSION")))
            .build()
            .expect("an HTTP client");
        Self {
            http,
            api_url: api_url.trim_end_matches('/').to_string(),
            workspace_id: workspace_id.to_string(),
            bearer: bearer.to_string(),
            labels: bearer.starts_with("ofd_"),
        }
    }

    async fn post(&self, path: &str, body: Value) -> Result<Value, CredentialsError> {
        let response = self
            .http
            .post(format!("{}{path}", self.api_url))
            .bearer_auth(&self.bearer)
            .json(&body)
            .send()
            .await
            .map_err(|err| CredentialsError::Failed {
                message: format!("the API can't be reached ({})", err.without_url()),
            })?;
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        if status.as_u16() == 401 {
            return Err(CredentialsError::NotSignedIn {
                message: "the API key or session is no longer valid".into(),
            });
        }
        if !status.is_success() {
            return Err(CredentialsError::Failed {
                message: format!(
                    "the API answered {status}: {}",
                    text.chars().take(200).collect::<String>()
                ),
            });
        }
        serde_json::from_str(&text).map_err(|err| CredentialsError::Failed {
            message: format!("unexpected answer from the API: {err}"),
        })
    }
}

#[async_trait::async_trait]
impl Credentials for ApiCredentials {
    async fn storage_token(&self, request: TokenRequest) -> Result<StorageToken, CredentialsError> {
        let mut body = json!({});
        if self.labels {
            if let Some(agent) = request.agent {
                body["agent"] = json!(agent);
            }
            if let Some(device) = request.device {
                body["device"] = json!(device);
            }
        }
        let answer = self
            .post(
                &format!("/v1/workspaces/{}/storage-token", self.workspace_id),
                body,
            )
            .await?;
        let answer: TokenAnswer =
            serde_json::from_value(answer).map_err(|err| CredentialsError::Failed {
                message: format!("unexpected storage token answer: {err}"),
            })?;
        Ok(StorageToken {
            token: answer.token,
            storage_url: answer.storage_url,
        })
    }

    async fn move_ticket(
        &self,
        node_id: String,
        parent_id: String,
    ) -> Result<String, CredentialsError> {
        let answer = self
            .post(
                &format!("/v1/workspaces/{}/move-tickets", self.workspace_id),
                json!({ "nodeId": node_id, "parentId": parent_id }),
            )
            .await?;
        let answer: TicketAnswer =
            serde_json::from_value(answer).map_err(|err| CredentialsError::Failed {
                message: format!("unexpected move ticket answer: {err}"),
            })?;
        Ok(answer.ticket)
    }
}
