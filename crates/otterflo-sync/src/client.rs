//! The storage API over HTTP (`contracts/storage-api.yaml`), with a fresh token on every
//! request, one retry after a `401`, and retries while the service says `503`.

use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use otterflo_chunk::{ChunkRef, Manifest};
use reqwest::header::{CONTENT_TYPE, RETRY_AFTER};
use reqwest::{Method, StatusCode};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use crate::error::SyncError;
use crate::model::{CommitResult, Node, TreeListing, TreeResponse};
use crate::token::Tokens;

/// A request the storage service refused, or one that never got an answer.
#[derive(Debug, Clone)]
pub(crate) enum Failure {
    Api {
        status: u16,
        code: String,
        message: String,
        /// On `409 conflict`: the version someone else saved.
        current: Option<u64>,
    },
    Sync(SyncError),
}

impl Failure {
    pub fn is(&self, status: u16, code: &str) -> bool {
        matches!(self, Failure::Api { status: s, code: c, .. } if *s == status && c == code)
    }

    pub fn status(&self) -> Option<u16> {
        match self {
            Failure::Api { status, .. } => Some(*status),
            Failure::Sync(_) => None,
        }
    }

    /// The version someone else saved, on a `409 conflict`.
    pub fn conflict_version(&self) -> Option<u64> {
        match self {
            Failure::Api {
                status: 409,
                code,
                current,
                ..
            } if code == "conflict" => Some(current.unwrap_or(0)),
            _ => None,
        }
    }
}

impl From<SyncError> for Failure {
    fn from(err: SyncError) -> Self {
        Failure::Sync(err)
    }
}

impl From<Failure> for SyncError {
    fn from(failure: Failure) -> Self {
        match failure {
            Failure::Sync(err) => err,
            Failure::Api {
                status,
                code,
                message,
                ..
            } => match (status, code.as_str()) {
                (401, _) => SyncError::NotSignedIn { message },
                (403, _) => SyncError::NotPermitted { message },
                (404, _) => SyncError::NotFound { message },
                (409, "name_taken") => SyncError::NameTaken { message },
                (413, _) => SyncError::TooLarge { message },
                (400, _) => SyncError::Invalid { message },
                (502..=504, _) => SyncError::Offline { message },
                _ => SyncError::Server {
                    status,
                    code,
                    message,
                },
            },
        }
    }
}

#[derive(Clone)]
enum Body {
    Empty,
    Json(Value),
    Bytes(Bytes),
}

struct Request<'a> {
    method: Method,
    path: String,
    body: Body,
    agent: Option<&'a str>,
    timeout: Duration,
    /// Safe to send again after a network error.
    idempotent: bool,
}

impl<'a> Request<'a> {
    fn get(path: String) -> Self {
        Self {
            method: Method::GET,
            path,
            body: Body::Empty,
            agent: None,
            timeout: Duration::from_secs(60),
            idempotent: true,
        }
    }

    fn write(method: Method, path: String, body: Body, agent: Option<&'a str>) -> Self {
        let idempotent = method == Method::PUT || method == Method::DELETE;
        Self {
            method,
            path,
            body,
            agent,
            timeout: Duration::from_secs(60),
            idempotent,
        }
    }

    fn timeout(mut self, timeout: Duration) -> Self {
        self.timeout = timeout;
        self
    }
}

#[derive(Deserialize)]
struct ErrorBody {
    error: Option<ErrorDetail>,
    current: Option<CurrentVersion>,
}

#[derive(Deserialize)]
struct ErrorDetail {
    code: Option<String>,
    message: Option<String>,
}

#[derive(Deserialize)]
struct CurrentVersion {
    version: u64,
}

#[derive(Deserialize)]
struct Missing {
    missing: Vec<String>,
}

/// A commit (`Commit` in the contract).
#[derive(Debug, Clone)]
pub(crate) struct CommitRequest {
    pub target: CommitTarget,
    pub size: u64,
    pub content_hash: String,
    pub media_type: Option<String>,
    pub inline: Option<Vec<u8>>,
    pub chunks: Vec<ChunkRef>,
}

#[derive(Debug, Clone)]
pub(crate) enum CommitTarget {
    Existing { node_id: String, base_version: u64 },
    New { parent_id: String, name: String },
}

impl CommitRequest {
    fn to_json(&self) -> Value {
        use base64::Engine as _;
        let mut body = json!({
            "size": self.size,
            "contentHash": self.content_hash,
        });
        match &self.target {
            CommitTarget::Existing {
                node_id,
                base_version,
            } => {
                body["nodeId"] = json!(node_id);
                body["baseVersion"] = json!(base_version);
            }
            CommitTarget::New { parent_id, name } => {
                body["parentId"] = json!(parent_id);
                body["name"] = json!(name);
                body["baseVersion"] = Value::Null;
            }
        }
        if let Some(media_type) = &self.media_type {
            body["mediaType"] = json!(media_type);
        }
        match &self.inline {
            Some(data) => {
                body["inline"] = json!(base64::engine::general_purpose::STANDARD.encode(data));
            }
            None => {
                body["chunks"] = json!(
                    self.chunks
                        .iter()
                        .map(|c| json!({ "hash": c.hash.to_hex(), "size": c.size }))
                        .collect::<Vec<_>>()
                );
            }
        }
        body
    }
}

pub(crate) struct Client {
    http: reqwest::Client,
    tokens: Arc<Tokens>,
}

impl Client {
    pub fn new(tokens: Arc<Tokens>) -> Result<Self, SyncError> {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .user_agent(concat!("otterflo-sync/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|err| SyncError::local(format!("HTTP client: {err}")))?;
        Ok(Self { http, tokens })
    }

    pub fn tokens(&self) -> &Arc<Tokens> {
        &self.tokens
    }

    async fn send(&self, request: Request<'_>) -> Result<reqwest::Response, Failure> {
        let mut refreshed = false;
        let mut attempt: u32 = 0;
        loop {
            attempt += 1;
            let token = self.tokens.get(request.agent).await?;
            let url = format!("{}{}", token.storage_url, request.path);
            let mut builder = self
                .http
                .request(request.method.clone(), &url)
                .bearer_auth(&token.token)
                .timeout(request.timeout);
            builder = match &request.body {
                Body::Empty => builder,
                Body::Json(value) => builder.json(value),
                Body::Bytes(bytes) => builder
                    .header(CONTENT_TYPE, "application/octet-stream")
                    .body(bytes.clone()),
            };
            let response = match builder.send().await {
                Ok(response) => response,
                Err(err) => {
                    if request.idempotent && attempt < 3 {
                        tokio::time::sleep(backoff(attempt)).await;
                        continue;
                    }
                    return Err(SyncError::offline(format!(
                        "the storage service can't be reached ({})",
                        err.without_url()
                    ))
                    .into());
                }
            };
            let status = response.status();
            if status.is_success() {
                return Ok(response);
            }
            if status == StatusCode::UNAUTHORIZED && !refreshed {
                refreshed = true;
                self.tokens.invalidate(request.agent, &token.token).await;
                continue;
            }
            if status == StatusCode::SERVICE_UNAVAILABLE && attempt < 4 {
                let wait = response
                    .headers()
                    .get(RETRY_AFTER)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|v| v.parse::<u64>().ok())
                    .map(Duration::from_secs)
                    .unwrap_or_else(|| backoff(attempt));
                tokio::time::sleep(wait.min(Duration::from_secs(5))).await;
                continue;
            }
            return Err(failure_from(response).await);
        }
    }

    async fn json<T: DeserializeOwned>(&self, request: Request<'_>) -> Result<T, Failure> {
        let path = request.path.clone();
        let response = self.send(request).await?;
        let bytes = response
            .bytes()
            .await
            .map_err(|err| SyncError::offline(format!("the storage service broke off ({err})")))?;
        serde_json::from_slice(&bytes).map_err(|err| {
            SyncError::local(format!("unexpected answer from storage for {path}: {err}")).into()
        })
    }

    /// Every node the token can list, and the cursor they were read at.
    pub async fn tree(&self) -> Result<TreeResponse, Failure> {
        let mut tree: TreeResponse = self
            .json(Request::get("/v1/tree".into()).timeout(Duration::from_secs(300)))
            .await?;
        self.place(&mut tree.nodes);
        Ok(tree)
    }

    /// Items shared with the person go into the "Shared with you" folder (`shared.rs`), under
    /// their names for this person: every node the engine gets passes through here.
    fn place(&self, nodes: &mut [Node]) {
        if let Some(items) = self.tokens.items() {
            items.place_all(nodes);
        }
    }

    fn placed(&self, mut node: Node) -> Node {
        self.place(std::slice::from_mut(&mut node));
        node
    }

    /// Nodes created or changed after `cursor`, and the ids removed.
    pub async fn tree_since(&self, cursor: &str) -> Result<TreeResponse, Failure> {
        let mut tree: TreeResponse = self
            .json(
                Request::get(format!("/v1/tree?since={}", encode(cursor)))
                    .timeout(Duration::from_secs(300)),
            )
            .await?;
        self.place(&mut tree.nodes);
        Ok(tree)
    }

    /// What is directly in a folder, or the team folders with `under = None`.
    pub async fn listing(&self, under: Option<&str>) -> Result<TreeListing, Failure> {
        let path = match under {
            Some(id) => format!("/v1/tree?under={}&depth=1", encode(id)),
            None => "/v1/tree?depth=1".to_string(),
        };
        let mut listing: TreeListing = self
            .json(Request::get(path).timeout(Duration::from_secs(120)))
            .await?;
        self.place(&mut listing.nodes);
        Ok(listing)
    }

    /// The journal position now, cheaply.
    pub async fn cursor_now(&self) -> Result<String, Failure> {
        let listing: TreeListing = self
            .json(Request::get("/v1/tree?depth=1&limit=1".into()))
            .await?;
        Ok(listing.cursor)
    }

    pub async fn node(&self, id: &str) -> Result<Node, Failure> {
        let node = self
            .json(Request::get(format!("/v1/nodes/{}", encode(id))))
            .await?;
        Ok(self.placed(node))
    }

    /// The node at a storage path, if there is one.
    pub async fn resolve(&self, path: &str) -> Result<Option<Node>, Failure> {
        match self
            .json(Request::get(format!("/v1/resolve?path={}", encode(path))))
            .await
        {
            Ok(node) => Ok(Some(self.placed(node))),
            Err(failure) if failure.status() == Some(404) => Ok(None),
            Err(failure) => Err(failure),
        }
    }

    pub async fn create_folder(
        &self,
        parent_id: &str,
        name: &str,
        agent: Option<&str>,
    ) -> Result<Node, Failure> {
        let body = json!({ "parentId": parent_id, "name": name, "kind": "folder" });
        self.json(Request::write(
            Method::POST,
            "/v1/nodes".into(),
            Body::Json(body),
            agent,
        ))
        .await
    }

    /// Renames and/or moves a node. `move_ticket` is needed only into another team folder.
    pub async fn patch(
        &self,
        id: &str,
        name: Option<&str>,
        parent_id: Option<&str>,
        move_ticket: Option<&str>,
        agent: Option<&str>,
    ) -> Result<Node, Failure> {
        let mut body = json!({});
        if let Some(name) = name {
            body["name"] = json!(name);
        }
        if let Some(parent_id) = parent_id {
            body["parentId"] = json!(parent_id);
        }
        if let Some(ticket) = move_ticket {
            body["moveTicket"] = json!(ticket);
        }
        let node = self
            .json(Request::write(
                Method::PATCH,
                format!("/v1/nodes/{}", encode(id)),
                Body::Json(body),
                agent,
            ))
            .await?;
        Ok(self.placed(node))
    }

    /// Soft-deletes a node and everything in it.
    pub async fn delete(&self, id: &str, agent: Option<&str>) -> Result<(), Failure> {
        self.send(Request::write(
            Method::DELETE,
            format!("/v1/nodes/{}", encode(id)),
            Body::Empty,
            agent,
        ))
        .await
        .map(|_| ())
    }

    pub async fn manifest(&self, id: &str, version: Option<u64>) -> Result<Manifest, Failure> {
        let mut path = format!("/v1/nodes/{}/manifest", encode(id));
        if let Some(version) = version {
            path.push_str(&format!("?version={version}"));
        }
        self.json(Request::get(path)).await
    }

    pub async fn chunk(&self, hash: &str) -> Result<Bytes, Failure> {
        let response = self
            .send(
                Request::get(format!("/v1/chunks/{}", encode(hash)))
                    .timeout(Duration::from_secs(300)),
            )
            .await?;
        response
            .bytes()
            .await
            .map_err(|err| SyncError::offline(format!("a chunk download broke off ({err})")).into())
    }

    /// The hashes of `chunks` the server wants uploaded.
    pub async fn missing(
        &self,
        chunks: &[ChunkRef],
        agent: Option<&str>,
    ) -> Result<Vec<String>, Failure> {
        let body = json!({
            "chunks": chunks
                .iter()
                .map(|c| json!({ "hash": c.hash.to_hex(), "size": c.size }))
                .collect::<Vec<_>>()
        });
        let mut request =
            Request::write(Method::POST, "/v1/uploads".into(), Body::Json(body), agent);
        request.idempotent = true;
        let missing: Missing = self.json(request).await?;
        Ok(missing.missing)
    }

    pub async fn put_chunk(
        &self,
        hash: &str,
        data: Bytes,
        agent: Option<&str>,
    ) -> Result<(), Failure> {
        self.send(
            Request::write(
                Method::PUT,
                format!("/v1/chunks/{}", encode(hash)),
                Body::Bytes(data),
                agent,
            )
            .timeout(Duration::from_secs(300)),
        )
        .await
        .map(|_| ())
    }

    /// A new version from uploaded chunks or inline content. The server reads chunks back,
    /// which may take minutes for a big file.
    pub async fn commit(
        &self,
        commit: &CommitRequest,
        agent: Option<&str>,
    ) -> Result<CommitResult, Failure> {
        let mut result: CommitResult = self
            .json(
                Request::write(
                    Method::POST,
                    "/v1/commit".into(),
                    Body::Json(commit.to_json()),
                    agent,
                )
                .timeout(Duration::from_secs(11 * 60)),
            )
            .await?;
        self.place(std::slice::from_mut(&mut result.node));
        Ok(result)
    }
}

async fn failure_from(response: reqwest::Response) -> Failure {
    let status = response.status().as_u16();
    let body = response.bytes().await.unwrap_or_default();
    let parsed: Option<ErrorBody> = serde_json::from_slice(&body).ok();
    let (code, message, current) = match parsed {
        Some(ErrorBody { error, current }) => {
            let (code, message) = error.map(|e| (e.code, e.message)).unwrap_or((None, None));
            (code, message, current.map(|c| c.version))
        }
        None => (None, None, None),
    };
    Failure::Api {
        status,
        code: code.unwrap_or_else(|| "unknown".into()),
        message: message.unwrap_or_else(|| format!("storage answered {status}")),
        current,
    }
}

fn backoff(attempt: u32) -> Duration {
    Duration::from_millis(250 * 2u64.pow(attempt.min(6)))
}

/// Percent-encodes a query value or a path segment.
pub(crate) fn encode(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use otterflo_chunk::Hash;

    #[test]
    fn encoding() {
        assert_eq!(
            encode("/Marketing/plan v2.md"),
            "%2FMarketing%2Fplan%20v2.md"
        );
        assert_eq!(encode("é"), "%C3%A9");
    }

    #[test]
    fn commit_bodies() {
        let new = CommitRequest {
            target: CommitTarget::New {
                parent_id: "p".into(),
                name: "a.md".into(),
            },
            size: 2,
            content_hash: "h".into(),
            media_type: Some("text/markdown".into()),
            inline: Some(b"hi".to_vec()),
            chunks: Vec::new(),
        };
        let body = new.to_json();
        assert_eq!(body["baseVersion"], Value::Null);
        assert_eq!(body["inline"], "aGk=");
        assert!(body.get("chunks").is_none());
        assert!(body.get("nodeId").is_none());

        let hash = Hash::of(b"x");
        let existing = CommitRequest {
            target: CommitTarget::Existing {
                node_id: "n".into(),
                base_version: 3,
            },
            size: 70_000,
            content_hash: "h".into(),
            media_type: None,
            inline: None,
            chunks: vec![ChunkRef { hash, size: 70_000 }],
        };
        let body = existing.to_json();
        assert_eq!(body["baseVersion"], 3);
        assert_eq!(body["chunks"][0]["hash"], hash.to_hex());
        assert!(body.get("inline").is_none());
        assert!(body.get("mediaType").is_none());
    }

    #[test]
    fn failures_map_to_file_provider_errors() {
        let api = |status, code: &str| Failure::Api {
            status,
            code: code.into(),
            message: "m".into(),
            current: Some(4),
        };
        assert!(matches!(
            SyncError::from(api(404, "not_found")),
            SyncError::NotFound { .. }
        ));
        assert!(matches!(
            SyncError::from(api(409, "name_taken")),
            SyncError::NameTaken { .. }
        ));
        assert!(matches!(
            SyncError::from(api(403, "forbidden")),
            SyncError::NotPermitted { .. }
        ));
        assert!(matches!(
            SyncError::from(api(413, "too_large")),
            SyncError::TooLarge { .. }
        ));
        assert!(matches!(
            SyncError::from(api(503, "unavailable")),
            SyncError::Offline { .. }
        ));
        assert!(matches!(
            SyncError::from(api(422, "missing_chunks")),
            SyncError::Server { status: 422, .. }
        ));
        assert_eq!(api(409, "conflict").conflict_version(), Some(4));
        assert_eq!(api(409, "name_taken").conflict_version(), None);
        assert!(api(403, "cross_root_move").is(403, "cross_root_move"));
    }
}
