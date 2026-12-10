//! A fake storage service and fake credentials for the unit tests: the parts of
//! `contracts/storage-api.yaml` the view uses, in memory, counting every request. The view
//! runs on a real engine (`otterflo-sync`) against it, so the engine's client, tokens and chunk
//! cache are the ones under test.

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use base64::Engine as _;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use bytes::Bytes;
use otterflo_chunk::{ChunkRef, Content, Hash, INLINE_MAX, Layout, Manifest, ReadChunker};
use otterflo_sync::{
    Credentials, CredentialsError, Engine, EngineConfig, StorageToken, TokenRequest,
};
use serde_json::{Value, json};

use crate::config::ViewConfig;
use crate::view::View;

#[derive(Debug, Clone)]
pub struct FakeNode {
    pub id: String,
    pub parent: Option<String>,
    pub root: String,
    pub folder: bool,
    pub name: String,
    pub versions: Vec<Content>,
    pub live: bool,
}

/// Requests the fake answered.
#[derive(Debug, Default, Clone)]
pub struct Counts {
    pub listings: u64,
    pub nodes: u64,
    pub manifests: u64,
    pub chunks: Vec<String>,
    pub uploads: u64,
    pub puts: u64,
    pub commits: u64,
    pub folders: u64,
    pub renames: u64,
}

#[derive(Debug, Default)]
pub struct Store {
    pub nodes: BTreeMap<String, FakeNode>,
    pub chunks: HashMap<String, Bytes>,
    pub counts: Counts,
    next: u64,
}

fn content_of(bytes: &[u8]) -> (Content, Vec<(String, Bytes)>) {
    if bytes.len() <= INLINE_MAX {
        return (Content::inline(bytes.to_vec()), Vec::new());
    }
    let mut refs = Vec::new();
    let mut chunks = Vec::new();
    for chunk in ReadChunker::new(std::io::Cursor::new(bytes.to_vec())) {
        let chunk = chunk.unwrap();
        refs.push(ChunkRef {
            hash: chunk.hash,
            size: chunk.size(),
        });
        chunks.push((chunk.hash.to_hex(), Bytes::from(chunk.data)));
    }
    (
        Content {
            size: bytes.len() as u64,
            hash: Hash::of(bytes),
            layout: Layout::Chunks(refs),
        },
        chunks,
    )
}

impl Store {
    fn id(&mut self) -> String {
        self.next += 1;
        format!("00000000-0000-4000-8000-{:012}", self.next)
    }

    fn live_children(&self, parent: Option<&str>) -> impl Iterator<Item = &FakeNode> {
        self.nodes
            .values()
            .filter(move |n| n.live && n.parent.as_deref() == parent)
    }

    fn child(&self, parent: Option<&str>, name: &str) -> Option<&FakeNode> {
        // Names compare as the storage service compares them.
        let key = otterflo_names::name_key(name);
        self.live_children(parent)
            .find(|n| otterflo_names::name_key(&n.name) == key)
    }

    pub fn path_of(&self, id: &str) -> String {
        let mut names = Vec::new();
        let mut at = self.nodes.get(id);
        while let Some(node) = at {
            names.push(node.name.clone());
            at = node.parent.as_ref().and_then(|p| self.nodes.get(p));
        }
        names.reverse();
        format!("/{}", names.join("/"))
    }

    pub fn find(&self, path: &str) -> Option<&FakeNode> {
        let mut parent: Option<String> = None;
        let mut found = None;
        for name in path.split('/').filter(|s| !s.is_empty()) {
            let node = self.child(parent.as_deref(), name)?;
            parent = Some(node.id.clone());
            found = Some(node);
        }
        found
    }

    /// A team folder; its id is its root id.
    pub fn team(&mut self, name: &str) -> String {
        let id = self.id();
        self.nodes.insert(
            id.clone(),
            FakeNode {
                id: id.clone(),
                parent: None,
                root: id.clone(),
                folder: true,
                name: name.into(),
                versions: Vec::new(),
                live: true,
            },
        );
        id
    }

    /// A folder at `path`, with the folders above it (the first must be a team folder).
    pub fn folder(&mut self, path: &str) -> String {
        let names: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
        let mut parent = self
            .find(&format!("/{}", names[0]))
            .map(|n| n.id.clone())
            .unwrap_or_else(|| self.team(names[0]));
        for name in &names[1..] {
            parent = match self.child(Some(&parent), name) {
                Some(node) => node.id.clone(),
                None => {
                    let id = self.id();
                    let root = self.nodes[&parent].root.clone();
                    self.nodes.insert(
                        id.clone(),
                        FakeNode {
                            id: id.clone(),
                            parent: Some(parent.clone()),
                            root,
                            folder: true,
                            name: name.to_string(),
                            versions: Vec::new(),
                            live: true,
                        },
                    );
                    id
                }
            };
        }
        parent
    }

    /// A file at `path` (its folders made as needed), or its next version.
    pub fn file(&mut self, path: &str, bytes: &[u8]) -> String {
        let (folder, name) = path.rsplit_once('/').unwrap();
        let parent = self.folder(folder);
        let (content, chunks) = content_of(bytes);
        self.chunks.extend(chunks);
        if let Some(existing) = self.child(Some(&parent), name).map(|n| n.id.clone()) {
            self.nodes
                .get_mut(&existing)
                .unwrap()
                .versions
                .push(content);
            return existing;
        }
        let id = self.id();
        let root = self.nodes[&parent].root.clone();
        self.nodes.insert(
            id.clone(),
            FakeNode {
                id: id.clone(),
                parent: Some(parent),
                root,
                folder: false,
                name: name.into(),
                versions: vec![content],
                live: true,
            },
        );
        id
    }

    pub fn delete(&mut self, path: &str) {
        let id = self.find(path).unwrap().id.clone();
        self.nodes.get_mut(&id).unwrap().live = false;
    }

    /// The latest content at `path`, put back together from its chunks.
    pub fn content(&self, path: &str) -> Option<Vec<u8>> {
        let node = self.find(path)?;
        let content = node.versions.last()?;
        Some(self.bytes(content))
    }

    fn bytes(&self, content: &Content) -> Vec<u8> {
        match &content.layout {
            Layout::Inline(data) => data.clone(),
            Layout::Chunks(chunks) => chunks
                .iter()
                .flat_map(|c| self.chunks[&c.hash.to_hex()].to_vec())
                .collect(),
        }
    }

    pub fn version(&self, path: &str) -> u64 {
        self.find(path).map_or(0, |n| n.versions.len() as u64)
    }

    fn json(&self, node: &FakeNode) -> Value {
        let latest = node.versions.last();
        json!({
            "id": node.id,
            "parentId": node.parent,
            "rootId": node.root,
            "kind": if node.folder { "folder" } else { "file" },
            "name": node.name,
            "path": self.path_of(&node.id),
            "size": latest.map(|c| c.size),
            "version": (!node.folder).then_some(node.versions.len() as u64),
            "mediaType": (!node.folder).then_some("application/octet-stream"),
            "contentHash": latest.map(|c| c.hash.to_hex()),
            "createdAt": "2026-11-27T12:00:00.000Z",
            "updatedAt": "2026-11-27T12:00:00.000Z",
            "updatedBy": null,
        })
    }
}

#[derive(Clone, Default)]
pub struct FakeStorage {
    pub store: Arc<Mutex<Store>>,
}

fn error(status: StatusCode, code: &str) -> Response {
    (
        status,
        Json(json!({ "error": { "code": code, "message": code } })),
    )
        .into_response()
}

/// The roots and actions in the request's token (the fake never checks signatures).
fn allows(headers: &HeaderMap, root: &str, action: &str) -> bool {
    let Some(token) = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
    else {
        return false;
    };
    let Some(claims) = token
        .split('.')
        .nth(1)
        .and_then(|p| URL_SAFE_NO_PAD.decode(p).ok())
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
    else {
        return false;
    };
    [root, "*"].iter().any(|key| {
        claims["roots"][key]
            .as_array()
            .is_some_and(|actions| actions.iter().any(|a| a == action))
    })
}

impl FakeStorage {
    pub async fn serve(&self) -> String {
        let app = axum::Router::new()
            .route("/v1/tree", get(tree))
            .route("/v1/resolve", get(resolve))
            .route("/v1/nodes", post(create_folder))
            .route("/v1/nodes/{id}", get(node).patch(rename))
            .route("/v1/nodes/{id}/manifest", get(manifest))
            .route("/v1/chunks/{hash}", get(chunk).put(put_chunk))
            .route("/v1/uploads", post(uploads))
            .route("/v1/commit", post(commit))
            .with_state(self.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        url
    }

    pub fn with<T>(&self, f: impl FnOnce(&mut Store) -> T) -> T {
        f(&mut self.store.lock().unwrap())
    }

    pub fn counts(&self) -> Counts {
        self.with(|s| s.counts.clone())
    }
}

async fn tree(
    State(fake): State<FakeStorage>,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let mut store = fake.store.lock().unwrap();
    store.counts.listings += 1;
    let under = query.get("under").cloned();
    if let Some(id) = &under {
        match store.nodes.get(id) {
            Some(node) if node.live && allows(&headers, &node.root, "list") => {}
            _ => return error(StatusCode::NOT_FOUND, "not_found"),
        }
    }
    let nodes: Vec<Value> = store
        .live_children(under.as_deref())
        .filter(|n| allows(&headers, &n.root, "list"))
        .map(|n| store.json(n))
        .collect();
    Json(json!({ "cursor": "1", "nodes": nodes })).into_response()
}

async fn resolve(
    State(fake): State<FakeStorage>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let store = fake.store.lock().unwrap();
    match store.find(&query["path"]) {
        Some(node) => Json(store.json(node)).into_response(),
        None => error(StatusCode::NOT_FOUND, "not_found"),
    }
}

async fn node(State(fake): State<FakeStorage>, Path(id): Path<String>) -> Response {
    let mut store = fake.store.lock().unwrap();
    store.counts.nodes += 1;
    match store.nodes.get(&id) {
        Some(node) if node.live => Json(store.json(node)).into_response(),
        _ => error(StatusCode::NOT_FOUND, "not_found"),
    }
}

async fn manifest(
    State(fake): State<FakeStorage>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let mut store = fake.store.lock().unwrap();
    store.counts.manifests += 1;
    let Some(node) = store.nodes.get(&id).filter(|n| !n.folder) else {
        return error(StatusCode::NOT_FOUND, "not_found");
    };
    if !allows(&headers, &node.root, "read") {
        return error(StatusCode::FORBIDDEN, "forbidden");
    }
    let version = query
        .get("version")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(node.versions.len());
    let Some(content) = node.versions.get(version.wrapping_sub(1)) else {
        return error(StatusCode::NOT_FOUND, "not_found");
    };
    let manifest = Manifest::new(id, version as u64, content);
    Json(serde_json::to_value(manifest).unwrap()).into_response()
}

async fn chunk(State(fake): State<FakeStorage>, Path(hash): Path<String>) -> Response {
    let mut store = fake.store.lock().unwrap();
    store.counts.chunks.push(hash.clone());
    match store.chunks.get(&hash) {
        Some(bytes) => bytes.clone().into_response(),
        None => error(StatusCode::NOT_FOUND, "not_found"),
    }
}

async fn put_chunk(
    State(fake): State<FakeStorage>,
    Path(hash): Path<String>,
    body: Bytes,
) -> Response {
    let mut store = fake.store.lock().unwrap();
    store.counts.puts += 1;
    if Hash::of(&body).to_hex() != hash {
        return error(StatusCode::UNPROCESSABLE_ENTITY, "hash_mismatch");
    }
    store.chunks.insert(hash, body);
    StatusCode::CREATED.into_response()
}

async fn uploads(State(fake): State<FakeStorage>, Json(body): Json<Value>) -> Response {
    let mut store = fake.store.lock().unwrap();
    store.counts.uploads += 1;
    let missing: Vec<String> = body["chunks"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|c| c["hash"].as_str())
        .filter(|h| !store.chunks.contains_key(*h))
        .map(str::to_string)
        .collect();
    Json(json!({ "missing": missing })).into_response()
}

async fn commit(State(fake): State<FakeStorage>, Json(body): Json<Value>) -> Response {
    let mut store = fake.store.lock().unwrap();
    store.counts.commits += 1;
    let size = body["size"].as_u64().unwrap();
    let hash = Hash::from_hex(body["contentHash"].as_str().unwrap()).unwrap();
    let content = if let Some(inline) = body["inline"].as_str() {
        Content::inline(STANDARD.decode(inline).unwrap())
    } else {
        let mut refs = Vec::new();
        for chunk in body["chunks"].as_array().unwrap() {
            let hex = chunk["hash"].as_str().unwrap();
            if !store.chunks.contains_key(hex) {
                return error(StatusCode::UNPROCESSABLE_ENTITY, "missing_chunks");
            }
            refs.push(ChunkRef {
                hash: Hash::from_hex(hex).unwrap(),
                size: chunk["size"].as_u64().unwrap(),
            });
        }
        Content {
            size,
            hash,
            layout: Layout::Chunks(refs),
        }
    };
    if content.hash != hash || store.bytes(&content).len() as u64 != size {
        return error(StatusCode::UNPROCESSABLE_ENTITY, "hash_mismatch");
    }
    if let Some(id) = body["nodeId"].as_str() {
        let Some(node) = store.nodes.get(id).filter(|n| n.live && !n.folder) else {
            return error(StatusCode::NOT_FOUND, "not_found");
        };
        let current = node.versions.len() as u64;
        if body["baseVersion"].as_u64() != Some(current) {
            return (
                StatusCode::CONFLICT,
                Json(json!({
                    "error": { "code": "conflict", "message": "Someone saved first" },
                    "current": { "version": current },
                })),
            )
                .into_response();
        }
        store.nodes.get_mut(id).unwrap().versions.push(content);
        let node = store.nodes[id].clone();
        return Json(json!({ "node": store.json(&node) })).into_response();
    }
    let parent = body["parentId"].as_str().unwrap().to_string();
    let name = body["name"].as_str().unwrap().to_string();
    let Some(root) = store
        .nodes
        .get(&parent)
        .filter(|n| n.live && n.folder)
        .map(|n| n.root.clone())
    else {
        return error(StatusCode::NOT_FOUND, "not_found");
    };
    if store.child(Some(&parent), &name).is_some() {
        return error(StatusCode::CONFLICT, "name_taken");
    }
    let id = store.id();
    let node = FakeNode {
        id: id.clone(),
        parent: Some(parent),
        root,
        folder: false,
        name,
        versions: vec![content],
        live: true,
    };
    store.nodes.insert(id, node.clone());
    (
        StatusCode::CREATED,
        Json(json!({ "node": store.json(&node) })),
    )
        .into_response()
}

async fn create_folder(State(fake): State<FakeStorage>, Json(body): Json<Value>) -> Response {
    let mut store = fake.store.lock().unwrap();
    store.counts.folders += 1;
    let parent = body["parentId"].as_str().unwrap().to_string();
    let name = body["name"].as_str().unwrap().to_string();
    let Some(root) = store.nodes.get(&parent).map(|n| n.root.clone()) else {
        return error(StatusCode::NOT_FOUND, "not_found");
    };
    if store.child(Some(&parent), &name).is_some() {
        return error(StatusCode::CONFLICT, "name_taken");
    }
    let id = store.id();
    let node = FakeNode {
        id: id.clone(),
        parent: Some(parent),
        root,
        folder: true,
        name,
        versions: Vec::new(),
        live: true,
    };
    store.nodes.insert(id, node.clone());
    (StatusCode::CREATED, Json(store.json(&node))).into_response()
}

async fn rename(
    State(fake): State<FakeStorage>,
    Path(id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    let mut store = fake.store.lock().unwrap();
    store.counts.renames += 1;
    let name = body["name"].as_str().unwrap().to_string();
    let Some(parent) = store.nodes.get(&id).map(|n| n.parent.clone()) else {
        return error(StatusCode::NOT_FOUND, "not_found");
    };
    if store
        .child(parent.as_deref(), &name)
        .is_some_and(|n| n.id != id)
    {
        return error(StatusCode::CONFLICT, "name_taken");
    }
    store.nodes.get_mut(&id).unwrap().name = name;
    let node = store.nodes[&id].clone();
    Json(store.json(&node)).into_response()
}

/// Mints JWT-shaped tokens (unsigned: the engine and the fake don't check signatures) with
/// whatever roots the test sets; `None` means signed out.
pub struct FakeCredentials {
    pub workspace: String,
    pub storage_url: Mutex<String>,
    pub roots: Mutex<Option<Value>>,
    pub mints: AtomicU64,
}

impl FakeCredentials {
    pub fn set_roots(&self, roots: Option<Value>) {
        *self.roots.lock().unwrap() = roots;
    }

    pub fn mints(&self) -> u64 {
        self.mints.load(Ordering::Relaxed)
    }
}

#[async_trait::async_trait]
impl Credentials for FakeCredentials {
    async fn storage_token(&self, _: TokenRequest) -> Result<StorageToken, CredentialsError> {
        self.mints.fetch_add(1, Ordering::Relaxed);
        let Some(roots) = self.roots.lock().unwrap().clone() else {
            return Err(CredentialsError::NotSignedIn {
                message: "signed out".into(),
            });
        };
        let exp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs()
            + 600;
        let claims = json!({ "ws": self.workspace, "exp": exp, "roots": roots, "jti": uuid::Uuid::new_v4() });
        Ok(StorageToken {
            token: format!(
                "eyJhbGciOiJFZERTQSJ9.{}.c2ln",
                URL_SAFE_NO_PAD.encode(claims.to_string())
            ),
            storage_url: self.storage_url.lock().unwrap().clone(),
        })
    }

    async fn move_ticket(&self, _: String, _: String) -> Result<String, CredentialsError> {
        Err(CredentialsError::Failed {
            message: "the view never moves across team folders".into(),
        })
    }
}

/// A test's storage, credentials, engine and view, in a scratch folder of its own.
pub struct Harness {
    pub storage: FakeStorage,
    pub credentials: Arc<FakeCredentials>,
    pub view: Arc<View>,
    pub dir: PathBuf,
}

pub fn scratch() -> PathBuf {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../target/tmp/otterflo-fuse-unit")
        .join(uuid::Uuid::new_v4().simple().to_string());
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

pub fn engine_in(dir: &std::path::Path, credentials: Arc<FakeCredentials>) -> Arc<Engine> {
    Engine::open(
        EngineConfig {
            workspace_id: credentials.workspace.clone(),
            state_dir: dir.join("cache").to_string_lossy().into_owned(),
            temp_dir: None,
            device_name: None,
            cache_max_bytes: None,
            display_name: None,
        },
        credentials,
    )
    .unwrap()
}

impl Harness {
    /// Storage set up by `setup`, every root open to list, read and write.
    pub async fn new(setup: impl FnOnce(&mut Store)) -> Self {
        Self::with(setup, |_| {}).await
    }

    pub async fn with(
        setup: impl FnOnce(&mut Store),
        config: impl FnOnce(&mut ViewConfig),
    ) -> Self {
        let storage = FakeStorage::default();
        storage.with(setup);
        let url = storage.serve().await;
        let credentials = Arc::new(FakeCredentials {
            workspace: "ws-1".into(),
            storage_url: Mutex::new(url),
            roots: Mutex::new(Some(json!({ "*": ["list", "read", "write"] }))),
            mints: AtomicU64::new(0),
        });
        let dir = scratch();
        let engine = engine_in(&dir, credentials.clone());
        let mut view_config = ViewConfig::new(dir.join("draft"));
        config(&mut view_config);
        let view = View::open(engine.clone(), view_config).await.unwrap();
        Self {
            storage,
            credentials,
            view,
            dir,
        }
    }

    /// The same storage and cache folder, through a new engine and view (a remount).
    pub async fn remount(&self) -> Arc<View> {
        let engine = engine_in(&self.dir, self.credentials.clone());
        View::open(engine, ViewConfig::new(self.dir.join("draft2")))
            .await
            .unwrap()
    }
}

impl Drop for Harness {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// `n` bytes that don't repeat, so they cut into many chunks.
pub fn noise(n: usize, seed: u64) -> Vec<u8> {
    let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    (0..n)
        .map(|_| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state >> 24) as u8
        })
        .collect()
}
