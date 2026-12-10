//! The storage service's routes a run uses (contracts/storage-api.yaml), as the run's person and
//! agent with the run's storage token.

use crate::api::SharedWrites;
use async_trait::async_trait;
use serde::Deserialize;
use std::sync::Arc;
use std::time::Duration;

/// A current storage token for the run. Tokens live 10 minutes, so each request asks for one.
#[async_trait]
pub trait Tokens: Send + Sync {
    async fn token(&self) -> Result<String, String>;
    /// Forgets the token kept for reuse: the next request asks for one minted then, which knows
    /// what the run did until now (such as using its person's own account).
    async fn forget(&self) {}
    /// What the API said with the token in use about the run's writes to places others can read:
    /// present while they wait for its person's OK, and the token can't write there.
    async fn shared_writes(&self) -> Option<SharedWrites> {
        None
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageNode {
    pub id: String,
    pub kind: String,
    pub path: String,
    #[serde(default)]
    pub size: Option<u64>,
    #[serde(default)]
    pub version: Option<u64>,
    #[serde(default)]
    pub media_type: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct StorageVersion {
    pub version: u64,
}

/// A storage request that failed. `code` comes from the error body, such as `conflict`.
#[derive(Clone, Debug, thiserror::Error)]
#[error("{message}")]
pub struct StorageError {
    pub status: u16,
    pub code: String,
    pub message: String,
    /// For `409 conflict` on a save: the version someone else saved.
    pub current: Option<u64>,
}

/// Bodies the storage service sends back are at most this large: listings and file contents
/// both, so a run can't be made to hold more.
const MAX_BODY_BYTES: usize = 128 * 1024 * 1024;

pub struct StorageClient {
    base_url: String,
    tokens: Arc<dyn Tokens>,
    http: reqwest::Client,
}

#[derive(Deserialize)]
struct Tree {
    nodes: Vec<StorageNode>,
}

#[derive(Deserialize)]
struct ErrorBody {
    error: Option<ErrorDetail>,
    current: Option<StorageVersion>,
}

#[derive(Deserialize)]
struct ErrorDetail {
    code: Option<String>,
    message: Option<String>,
}

pub struct Content {
    pub bytes: Vec<u8>,
    pub version: Option<u64>,
    pub media_type: Option<String>,
}

/// What a save or a new file became (the storage service's `CommitResult`). Either is None when
/// the answer didn't say.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Committed {
    pub node_id: Option<String>,
    pub version: Option<u64>,
}

#[derive(Deserialize)]
struct CommitBody {
    node: Option<CommitNode>,
    version: Option<StorageVersion>,
}

#[derive(Deserialize)]
struct CommitNode {
    id: String,
}

fn committed(body: &[u8]) -> Committed {
    match serde_json::from_slice::<CommitBody>(body) {
        Ok(body) => Committed {
            node_id: body.node.map(|node| node.id),
            version: body.version.map(|version| version.version),
        },
        Err(_) => Committed::default(),
    }
}

fn encode(value: &str) -> String {
    let mut out = String::new();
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

async fn read_limited(response: reqwest::Response) -> Result<Vec<u8>, StorageError> {
    let mut response = response;
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| StorageError {
        status: 503,
        code: "storage_unavailable".into(),
        message: "The storage service broke off.".into(),
        current: None,
    })? {
        if body.len() + chunk.len() > MAX_BODY_BYTES {
            return Err(StorageError {
                status: 413,
                code: "too_large".into(),
                message: format!(
                    "The storage service sent more than {} MiB.",
                    MAX_BODY_BYTES / 1024 / 1024
                ),
                current: None,
            });
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

impl StorageClient {
    pub fn new(base_url: &str, tokens: Arc<dyn Tokens>) -> StorageClient {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(60))
            .build()
            .expect("an HTTP client");
        StorageClient {
            base_url: base_url.trim_end_matches('/').to_string(),
            tokens,
            http,
        }
    }

    /// Forgets the token kept for reuse: the next request goes with one minted then.
    pub async fn forget_token(&self) {
        self.tokens.forget().await
    }

    /// What the API said with the token in use about the run's writes to places others can read.
    pub async fn shared_writes(&self) -> Option<SharedWrites> {
        self.tokens.shared_writes().await
    }

    pub async fn tree(&self) -> Result<Vec<StorageNode>, StorageError> {
        let body = self
            .send(reqwest::Method::GET, "/v1/tree", None, None)
            .await?
            .1;
        serde_json::from_slice::<Tree>(&body)
            .map(|tree| tree.nodes)
            .map_err(|_| invalid())
    }

    /// The node at a path, or None when there is none.
    pub async fn resolve(&self, path: &str) -> Result<Option<StorageNode>, StorageError> {
        match self
            .send(
                reqwest::Method::GET,
                &format!("/v1/resolve?path={}", encode(path)),
                None,
                None,
            )
            .await
        {
            Ok((_, body)) => serde_json::from_slice(&body)
                .map(Some)
                .map_err(|_| invalid()),
            Err(error) if error.status == 404 => Ok(None),
            Err(error) => Err(error),
        }
    }

    /// A file's latest content and the version it is.
    pub async fn read(&self, node_id: &str) -> Result<Content, StorageError> {
        let (headers, bytes) = self
            .send(
                reqwest::Method::GET,
                &format!("/v1/nodes/{}/content", encode(node_id)),
                None,
                None,
            )
            .await?;
        let version = headers
            .get("x-otterflo-version")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse().ok())
            .filter(|v| *v > 0);
        let media_type = headers
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        Ok(Content {
            bytes,
            version,
            media_type,
        })
    }

    /// Saves new content. A save after someone else's fails with 409 and `current`.
    pub async fn save(
        &self,
        node_id: &str,
        bytes: Vec<u8>,
        base_version: u64,
        media_type: Option<&str>,
    ) -> Result<Committed, StorageError> {
        let path = format!(
            "/v1/nodes/{}/content?baseVersion={base_version}",
            encode(node_id)
        );
        self.send(
            reqwest::Method::PUT,
            &path,
            Some(bytes),
            Some(media_type.unwrap_or("application/octet-stream")),
        )
        .await
        .map(|(_, body)| committed(&body))
    }

    /// Creates a file. A taken name fails with 409 (`name_taken`).
    pub async fn create_file(
        &self,
        parent_id: &str,
        name: &str,
        bytes: Vec<u8>,
        media_type: &str,
    ) -> Result<Committed, StorageError> {
        let path = format!(
            "/v1/files?parentId={}&name={}",
            encode(parent_id),
            encode(name)
        );
        self.send(reqwest::Method::POST, &path, Some(bytes), Some(media_type))
            .await
            .map(|(_, body)| committed(&body))
    }

    /// Renames a node in its folder, such as `Brief.md` to `brief.md`.
    pub async fn rename(&self, node_id: &str, name: &str) -> Result<(), StorageError> {
        let body = serde_json::json!({ "name": name }).to_string().into_bytes();
        self.send(
            reqwest::Method::PATCH,
            &format!("/v1/nodes/{}", encode(node_id)),
            Some(body),
            Some("application/json"),
        )
        .await
        .map(|_| ())
    }

    pub async fn create_folder(
        &self,
        parent_id: &str,
        name: &str,
    ) -> Result<StorageNode, StorageError> {
        let body = serde_json::json!({ "parentId": parent_id, "name": name, "kind": "folder" })
            .to_string()
            .into_bytes();
        let (_, answer) = self
            .send(
                reqwest::Method::POST,
                "/v1/nodes",
                Some(body),
                Some("application/json"),
            )
            .await?;
        serde_json::from_slice(&answer).map_err(|_| invalid())
    }

    async fn send(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<Vec<u8>>,
        content_type: Option<&str>,
    ) -> Result<(reqwest::header::HeaderMap, Vec<u8>), StorageError> {
        let mut retried = false;
        loop {
            // Without a token storage can't be reached at all, like a service that is down: the
            // caller tries again, then stops instead of skipping every file.
            let token = self.tokens.token().await.map_err(|message| StorageError {
                status: 503,
                code: "no_token".into(),
                message,
                current: None,
            })?;
            let mut request = self
                .http
                .request(method.clone(), format!("{}{path}", self.base_url))
                .bearer_auth(token);
            if let (Some(body), Some(content_type)) = (&body, content_type) {
                request = request
                    .header("content-type", content_type)
                    .body(body.clone());
            }
            let response = match request.send().await {
                Ok(response) => response,
                Err(error) => {
                    let reason = if error.is_timeout() {
                        "did not answer in time"
                    } else {
                        "is not reachable"
                    };
                    return Err(StorageError {
                        status: 503,
                        code: "storage_unavailable".into(),
                        message: format!("The storage service {reason}."),
                        current: None,
                    });
                }
            };
            let status = response.status().as_u16();
            // A token can expire between requests: ask for a current one and try once more.
            if status == 401 && !retried {
                retried = true;
                continue;
            }
            let headers = response.headers().clone();
            let bytes = read_limited(response).await?;
            if status < 400 {
                return Ok((headers, bytes));
            }
            let parsed: Option<ErrorBody> = serde_json::from_slice(&bytes).ok();
            let detail = parsed.as_ref().and_then(|p| p.error.as_ref());
            return Err(StorageError {
                status,
                code: detail.and_then(|d| d.code.clone()).unwrap_or_else(|| {
                    if status >= 500 {
                        "storage_unavailable".into()
                    } else {
                        format!("http_{status}")
                    }
                }),
                message: detail
                    .and_then(|d| d.message.clone())
                    .unwrap_or_else(|| format!("The storage service answered {status}.")),
                current: parsed.and_then(|p| p.current).map(|c| c.version),
            });
        }
    }
}

fn invalid() -> StorageError {
    StorageError {
        status: 502,
        code: "invalid".into(),
        message: "The storage service sent something the runner can't read.".into(),
        current: None,
    }
}

#[cfg(test)]
pub mod testing {
    //! An in-memory storage service for tests, over HTTP, for the routes the runner uses.
    use super::*;
    use axum::body::Bytes;
    use axum::extract::{Path, Query, State};
    use axum::http::{HeaderMap, StatusCode};
    use axum::response::{IntoResponse, Response};
    use axum::routing::{get, post};
    use std::collections::HashMap;
    use std::sync::Mutex;

    pub struct Node {
        pub id: String,
        pub parent: Option<String>,
        pub kind: &'static str,
        pub name: String,
        pub deleted: bool,
        /// (version, bytes, media type)
        pub versions: Vec<(u64, Vec<u8>, String)>,
    }

    #[derive(Default)]
    pub struct Store {
        pub nodes: Vec<Node>,
        pub requests: Vec<(String, String, Option<String>)>,
        /// Tokens it accepts. Empty means any.
        pub valid_tokens: Vec<String>,
        /// (token, folder): that token reads, but its writes at or under the folder are refused
        /// (`403 forbidden`), as for a token without `write` there.
        pub read_only: Vec<(String, String)>,
        /// Answers this many more requests with 503, as a service that is down.
        pub down_for: usize,
        /// Goes down for good after answering this many more requests.
        pub down_after: Option<usize>,
        next: usize,
    }

    #[derive(Clone, Default)]
    pub struct FakeStorage {
        pub store: Arc<Mutex<Store>>,
    }

    impl Store {
        fn new_id(&mut self) -> String {
            self.next += 1;
            format!("00000000-0000-4000-8000-{:012}", self.next)
        }

        fn child(&self, parent: Option<&str>, name: &str) -> Option<usize> {
            self.nodes.iter().position(|n| {
                // Names compare as the storage service compares them.
                n.parent.as_deref() == parent
                    && !n.deleted
                    && otterflo_names::same_name(&n.name, name)
            })
        }

        pub fn resolve(&self, path: &str) -> Option<usize> {
            let mut current: Option<usize> = None;
            for name in path.split('/').filter(|s| !s.is_empty()) {
                let parent = current.map(|i| self.nodes[i].id.clone());
                current = Some(self.child(parent.as_deref(), name)?);
            }
            current
        }

        pub fn path(&self, index: usize) -> String {
            let mut names = Vec::new();
            let mut current = Some(index);
            while let Some(i) = current {
                names.push(self.nodes[i].name.clone());
                current = self.nodes[i]
                    .parent
                    .as_ref()
                    .and_then(|p| self.nodes.iter().position(|n| &n.id == p));
            }
            names.reverse();
            format!("/{}", names.join("/"))
        }

        fn alive(&self, index: usize) -> bool {
            let mut current = Some(index);
            while let Some(i) = current {
                if self.nodes[i].deleted {
                    return false;
                }
                current = self.nodes[i]
                    .parent
                    .as_ref()
                    .and_then(|p| self.nodes.iter().position(|n| &n.id == p));
            }
            true
        }

        fn json(&self, index: usize) -> serde_json::Value {
            let node = &self.nodes[index];
            let last = node.versions.last();
            serde_json::json!({
                "id": node.id, "parentId": node.parent, "kind": node.kind, "name": node.name, "path": self.path(index),
                "size": last.map(|v| v.1.len()), "version": last.map(|v| v.0), "mediaType": last.map(|v| v.2.clone()),
            })
        }

        pub fn add_folder(&mut self, path: &str) -> String {
            let mut parent: Option<String> = None;
            for name in path.split('/').filter(|s| !s.is_empty()) {
                let found = self.child(parent.as_deref(), name);
                let id = match found {
                    Some(i) => self.nodes[i].id.clone(),
                    None => {
                        let id = self.new_id();
                        self.nodes.push(Node {
                            id: id.clone(),
                            parent: parent.clone(),
                            kind: "folder",
                            name: name.into(),
                            deleted: false,
                            versions: vec![],
                        });
                        id
                    }
                };
                parent = Some(id);
            }
            parent.unwrap_or_default()
        }

        pub fn add_file(&mut self, path: &str, content: &str) -> String {
            let (folder, name) = path.rsplit_once('/').unwrap();
            let parent = self.add_folder(folder);
            let id = self.new_id();
            self.nodes.push(Node {
                id: id.clone(),
                parent: Some(parent),
                kind: "file",
                name: name.into(),
                deleted: false,
                versions: vec![(
                    1,
                    content.as_bytes().to_vec(),
                    "text/markdown; charset=utf-8".into(),
                )],
            });
            id
        }

        /// A file of any bytes, with its media type.
        pub fn add_bytes(&mut self, path: &str, content: &[u8], media_type: &str) -> String {
            let id = self.add_file(path, "");
            let index = self.nodes.iter().position(|n| n.id == id).unwrap();
            self.nodes[index].versions = vec![(1, content.to_vec(), media_type.into())];
            id
        }

        /// Saves a new version as someone else, as if they edited the file during the run.
        pub fn save_as_someone_else(&mut self, path: &str, content: &str) {
            let index = self.resolve(path).unwrap();
            let node = &mut self.nodes[index];
            let (version, _, media) = node.versions.last().cloned().unwrap();
            node.versions
                .push((version + 1, content.as_bytes().to_vec(), media));
        }

        pub fn text(&self, path: &str) -> Option<String> {
            let index = self.resolve(path)?;
            self.nodes[index]
                .versions
                .last()
                .map(|v| String::from_utf8_lossy(&v.1).into_owned())
        }

        pub fn version(&self, path: &str) -> Option<u64> {
            let index = self.resolve(path)?;
            self.nodes[index].versions.last().map(|v| v.0)
        }

        pub fn exists(&self, path: &str) -> bool {
            self.resolve(path).is_some()
        }
    }

    fn error(status: StatusCode, code: &str, message: &str) -> Response {
        (
            status,
            axum::Json(serde_json::json!({ "error": { "code": code, "message": message } })),
        )
            .into_response()
    }

    fn bearer(headers: &HeaderMap) -> Option<String> {
        headers
            .get("authorization")
            .and_then(|v| v.to_str().ok())
            .map(|v| v.trim_start_matches("Bearer ").to_string())
    }

    /// Storage's refusal of a write at `path` (a workspace path) with a token that can't write
    /// there.
    fn refuse_write(store: &Store, headers: &HeaderMap, path: &str) -> Option<Response> {
        let token = bearer(headers)?;
        store
            .read_only
            .iter()
            .any(|(read_only, folder)| {
                *read_only == token
                    && (folder == "/" || path == folder || path.starts_with(&format!("{folder}/")))
            })
            .then(|| {
                error(
                    StatusCode::FORBIDDEN,
                    "forbidden",
                    "You can't change this team folder",
                )
            })
    }

    fn record(
        storage: &FakeStorage,
        method: &str,
        path: String,
        headers: &HeaderMap,
    ) -> Option<Response> {
        let token = bearer(headers);
        let mut store = storage.store.lock().unwrap();
        store.requests.push((method.into(), path, token.clone()));
        match store.down_after {
            Some(0) => {
                store.down_after = None;
                store.down_for = usize::MAX;
            }
            Some(n) => store.down_after = Some(n - 1),
            None => {}
        }
        if store.down_for > 0 {
            store.down_for -= 1;
            return Some(error(
                StatusCode::SERVICE_UNAVAILABLE,
                "unavailable",
                "The storage service is restarting.",
            ));
        }
        if !store.valid_tokens.is_empty() && !token.is_some_and(|t| store.valid_tokens.contains(&t))
        {
            return Some(error(
                StatusCode::UNAUTHORIZED,
                "unauthorized",
                "The token expired.",
            ));
        }
        None
    }

    async fn tree(State(storage): State<FakeStorage>, headers: HeaderMap) -> Response {
        if let Some(refused) = record(&storage, "GET", "/v1/tree".into(), &headers) {
            return refused;
        }
        let store = storage.store.lock().unwrap();
        let nodes: Vec<_> = (0..store.nodes.len())
            .filter(|i| store.alive(*i))
            .map(|i| store.json(i))
            .collect();
        axum::Json(
            serde_json::json!({ "cursor": "1", "full": true, "nodes": nodes, "removed": [] }),
        )
        .into_response()
    }

    async fn resolve(
        State(storage): State<FakeStorage>,
        Query(query): Query<HashMap<String, String>>,
        headers: HeaderMap,
    ) -> Response {
        let path = query.get("path").cloned().unwrap_or_default();
        if let Some(refused) = record(
            &storage,
            "GET",
            format!("/v1/resolve?path={path}"),
            &headers,
        ) {
            return refused;
        }
        let store = storage.store.lock().unwrap();
        match store.resolve(&path) {
            Some(i) => axum::Json(store.json(i)).into_response(),
            None => error(StatusCode::NOT_FOUND, "not_found", "Nothing there."),
        }
    }

    async fn content(
        State(storage): State<FakeStorage>,
        Path(id): Path<String>,
        headers: HeaderMap,
    ) -> Response {
        if let Some(refused) = record(&storage, "GET", format!("/v1/nodes/{id}/content"), &headers)
        {
            return refused;
        }
        let store = storage.store.lock().unwrap();
        let Some(i) = store
            .nodes
            .iter()
            .position(|n| n.id == id)
            .filter(|i| store.alive(*i))
        else {
            return error(StatusCode::NOT_FOUND, "not_found", "Nothing there.");
        };
        let (version, bytes, media) = store.nodes[i].versions.last().cloned().unwrap();
        (
            StatusCode::OK,
            [
                ("content-type", media),
                ("x-otterflo-version", version.to_string()),
            ],
            bytes,
        )
            .into_response()
    }

    async fn save(
        State(storage): State<FakeStorage>,
        Path(id): Path<String>,
        Query(query): Query<HashMap<String, String>>,
        headers: HeaderMap,
        body: Bytes,
    ) -> Response {
        let base: u64 = query
            .get("baseVersion")
            .and_then(|v| v.parse().ok())
            .unwrap_or(0);
        if let Some(refused) = record(
            &storage,
            "PUT",
            format!("/v1/nodes/{id}/content?baseVersion={base}"),
            &headers,
        ) {
            return refused;
        }
        let mut store = storage.store.lock().unwrap();
        let Some(i) = store
            .nodes
            .iter()
            .position(|n| n.id == id)
            .filter(|i| store.alive(*i))
        else {
            return error(StatusCode::NOT_FOUND, "not_found", "Nothing there.");
        };
        if let Some(refused) = refuse_write(&store, &headers, &store.path(i)) {
            return refused;
        }
        let (version, _, media) = store.nodes[i].versions.last().cloned().unwrap();
        if base != version {
            let body = serde_json::json!({ "error": { "code": "conflict", "message": "Someone saved first." }, "current": { "version": version } });
            return (StatusCode::CONFLICT, axum::Json(body)).into_response();
        }
        let media = headers
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .map(str::to_string)
            .unwrap_or(media);
        store.nodes[i]
            .versions
            .push((version + 1, body.to_vec(), media));
        let node = store.json(i);
        axum::Json(serde_json::json!({ "node": node, "version": { "version": version + 1 } }))
            .into_response()
    }

    async fn create_file(
        State(storage): State<FakeStorage>,
        Query(query): Query<HashMap<String, String>>,
        headers: HeaderMap,
        body: Bytes,
    ) -> Response {
        let parent = query.get("parentId").cloned().unwrap_or_default();
        let name = query.get("name").cloned().unwrap_or_default();
        if let Some(refused) = record(
            &storage,
            "POST",
            format!("/v1/files?parentId={parent}&name={name}"),
            &headers,
        ) {
            return refused;
        }
        let mut store = storage.store.lock().unwrap();
        let Some(folder) = store
            .nodes
            .iter()
            .position(|n| n.id == parent && !n.deleted)
        else {
            return error(StatusCode::NOT_FOUND, "not_found", "No such folder.");
        };
        let path = format!("{}/{name}", store.path(folder));
        if let Some(refused) = refuse_write(&store, &headers, &path) {
            return refused;
        }
        if store.child(Some(&parent), &name).is_some() {
            return error(StatusCode::CONFLICT, "name_taken", "That name is taken.");
        }
        let id = store.new_id();
        let media = headers
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("application/octet-stream")
            .to_string();
        store.nodes.push(Node {
            id,
            parent: Some(parent),
            kind: "file",
            name,
            deleted: false,
            versions: vec![(1, body.to_vec(), media)],
        });
        let node = store.json(store.nodes.len() - 1);
        (
            StatusCode::CREATED,
            axum::Json(serde_json::json!({ "node": node, "version": { "version": 1 } })),
        )
            .into_response()
    }

    async fn create_node(
        State(storage): State<FakeStorage>,
        headers: HeaderMap,
        body: Bytes,
    ) -> Response {
        if let Some(refused) = record(&storage, "POST", "/v1/nodes".into(), &headers) {
            return refused;
        }
        let input: serde_json::Value = serde_json::from_slice(&body).unwrap_or_default();
        let parent = input["parentId"].as_str().unwrap_or("").to_string();
        let name = input["name"].as_str().unwrap_or("").to_string();
        let mut store = storage.store.lock().unwrap();
        if let Some(folder) = store.nodes.iter().position(|n| n.id == parent) {
            let path = format!("{}/{name}", store.path(folder));
            if let Some(refused) = refuse_write(&store, &headers, &path) {
                return refused;
            }
        }
        if store.child(Some(&parent), &name).is_some() {
            return error(StatusCode::CONFLICT, "name_taken", "That name is taken.");
        }
        let id = store.new_id();
        store.nodes.push(Node {
            id,
            parent: Some(parent),
            kind: "folder",
            name,
            deleted: false,
            versions: vec![],
        });
        let index = store.nodes.len() - 1;
        (StatusCode::CREATED, axum::Json(store.json(index))).into_response()
    }

    async fn rename(
        State(storage): State<FakeStorage>,
        Path(id): Path<String>,
        headers: HeaderMap,
        body: Bytes,
    ) -> Response {
        if let Some(refused) = record(&storage, "PATCH", format!("/v1/nodes/{id}"), &headers) {
            return refused;
        }
        let input: serde_json::Value = serde_json::from_slice(&body).unwrap_or_default();
        let name = input["name"].as_str().unwrap_or("").to_string();
        let mut store = storage.store.lock().unwrap();
        let Some(i) = store.nodes.iter().position(|n| n.id == id && !n.deleted) else {
            return error(StatusCode::NOT_FOUND, "not_found", "Nothing there.");
        };
        if let Some(refused) = refuse_write(&store, &headers, &store.path(i)) {
            return refused;
        }
        let parent = store.nodes[i].parent.clone();
        if store
            .child(parent.as_deref(), &name)
            .is_some_and(|other| other != i)
        {
            return error(StatusCode::CONFLICT, "name_taken", "That name is taken.");
        }
        store.nodes[i].name = name;
        axum::Json(store.json(i)).into_response()
    }

    impl FakeStorage {
        /// Serves the fake on a free port; returns its base URL.
        pub async fn serve(&self) -> String {
            let app = axum::Router::new()
                .route("/v1/tree", get(tree))
                .route("/v1/resolve", get(resolve))
                .route("/v1/nodes/{id}/content", get(content).put(save))
                .route("/v1/nodes/{id}", axum::routing::patch(rename))
                .route("/v1/files", post(create_file))
                .route("/v1/nodes", post(create_node))
                .with_state(self.clone());
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            url
        }

        pub fn with<T>(&self, f: impl FnOnce(&mut Store) -> T) -> T {
            f(&mut self.store.lock().unwrap())
        }
    }

    /// Hands out the tokens in order, then the last one again.
    pub struct ListTokens(pub Mutex<Vec<String>>);

    #[async_trait]
    impl Tokens for ListTokens {
        async fn token(&self) -> Result<String, String> {
            let mut tokens = self.0.lock().unwrap();
            Ok(if tokens.len() > 1 {
                tokens.remove(0)
            } else {
                tokens.first().cloned().unwrap_or_default()
            })
        }
    }

    pub fn tokens(list: &[&str]) -> Arc<dyn Tokens> {
        Arc::new(ListTokens(Mutex::new(
            list.iter().map(|t| t.to_string()).collect(),
        )))
    }
}

#[cfg(test)]
mod tests {
    use super::testing::{FakeStorage, tokens};
    use super::*;

    #[tokio::test]
    async fn asks_for_a_fresh_token_and_retries_once_after_a_401() {
        let storage = FakeStorage::default();
        storage.with(|s| {
            s.add_file("/Marketing/plan.md", "# Plan");
            s.valid_tokens.push("token-2".into());
        });
        let client = StorageClient::new(
            &format!("{}/", storage.serve().await),
            tokens(&["token-1", "token-2"]),
        );
        let nodes = client.tree().await.unwrap();
        let paths: Vec<&str> = nodes.iter().map(|n| n.path.as_str()).collect();
        assert_eq!(paths, ["/Marketing", "/Marketing/plan.md"]);
        let used: Vec<Option<String>> =
            storage.with(|s| s.requests.iter().map(|r| r.2.clone()).collect());
        assert_eq!(
            used,
            [Some("token-1".to_string()), Some("token-2".to_string())]
        );
    }

    #[tokio::test]
    async fn reads_content_with_its_version_and_turns_a_stale_save_into_a_conflict() {
        let storage = FakeStorage::default();
        let id = storage.with(|s| {
            let id = s.add_file("/Marketing/plan.md", "# Plan");
            s.save_as_someone_else("/Marketing/plan.md", "# Plan v2");
            id
        });
        let client = StorageClient::new(&storage.serve().await, tokens(&["t"]));
        let content = client.read(&id).await.unwrap();
        assert_eq!(
            (content.bytes.as_slice(), content.version),
            (b"# Plan v2".as_slice(), Some(2))
        );
        let error = client
            .save(&id, b"# Mine".to_vec(), 1, None)
            .await
            .unwrap_err();
        assert_eq!(
            (error.status, error.code.as_str(), error.current),
            (409, "conflict", Some(2))
        );
        assert_eq!(
            storage.with(|s| s.text("/Marketing/plan.md")).as_deref(),
            Some("# Plan v2")
        );
        assert!(client.resolve("/Nope/file.md").await.unwrap().is_none());
    }

    #[tokio::test]
    async fn reports_an_unreachable_service_plainly() {
        let client = StorageClient::new("http://127.0.0.1:9", tokens(&["t"]));
        let error = client.tree().await.unwrap_err();
        assert_eq!(
            (error.status, error.code.as_str(), error.message.as_str()),
            (
                503,
                "storage_unavailable",
                "The storage service is not reachable."
            )
        );
    }
}
