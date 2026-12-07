//! Test harness: a fresh Postgres database per test (never the dev database), an in-memory
//! object store (or the one a test picks), and tokens signed with a throwaway key.
//!
//! Postgres comes from `DATABASE_URL`, or the `make infra` default below. Each test creates its
//! own database on that server and drops it afterwards, even when the test fails.

#![allow(dead_code)]

pub mod fake_api;
pub mod fake_s3;

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE};
use axum::http::{HeaderMap, Method, Request, StatusCode};
use bytes::Bytes;
use futures::stream::BoxStream;
use http_body_util::BodyExt;
use object_store::memory::InMemory;
use object_store::path::Path;
use object_store::{
    CopyOptions, GetOptions, GetResult, ListResult, MultipartUpload, ObjectMeta, ObjectStore,
    PutMultipartOptions, PutOptions, PutPayload, PutResult,
};
use otterflo_storage::auth::TokenVerifier;
use otterflo_storage::dev::{DevSigner, TokenSpec, all_actions};
use otterflo_storage::gates::{CommitGates, CommitLimits};
use otterflo_storage::live::{Live, LiveConfig};
use otterflo_storage::objects::Objects;
use otterflo_storage::{AppState, Timeouts, db, feed, router};
use serde_json::{Value, json};
use sqlx::{AssertSqlSafe, Connection, Executor, PgConnection, PgPool};
use tokio::sync::{Semaphore, SemaphorePermit};
use tower::ServiceExt;
use uuid::Uuid;

pub const DEFAULT_DATABASE_URL: &str = "postgres://otterflo:otterflo@localhost:4332/otterflo";
pub const SERVICE_TOKEN: &str = "test-service-token";
pub const ISSUER: &str = "otterflo-api";
pub const AUDIENCE: &str = "otterflo-storage";
pub const MOVE_AUDIENCE: &str = "otterflo-storage:move";

/// Test databases alive at once, to stay well inside Postgres' connection limit.
static SLOTS: Semaphore = Semaphore::const_new(6);

pub struct TestDb {
    pub pool: PgPool,
    name: String,
    admin_url: String,
    _slot: SemaphorePermit<'static>,
}

impl TestDb {
    pub async fn new() -> Self {
        let db = Self::empty().await;
        db::migrate(&db.pool)
            .await
            .expect("migrate the test database");
        db
    }

    /// The test database's URL, for commands run as their own process.
    pub fn url(&self) -> String {
        let (server, _) = self
            .admin_url
            .rsplit_once('/')
            .expect("DATABASE_URL names a database");
        format!("{server}/{}", self.name)
    }

    /// A database without the schema.
    pub async fn empty() -> Self {
        let slot = SLOTS.acquire().await.expect("semaphore closed");
        let admin_url =
            std::env::var("DATABASE_URL").unwrap_or_else(|_| DEFAULT_DATABASE_URL.into());
        let mut admin = PgConnection::connect(&admin_url)
            .await
            .unwrap_or_else(|err| {
                panic!("these tests need Postgres: run `make infra` or set DATABASE_URL ({err})")
            });
        let name = format!("otterflo_storage_test_{}", Uuid::new_v4().simple());
        admin
            .execute(AssertSqlSafe(format!("CREATE DATABASE \"{name}\"")))
            .await
            .expect("create the test database");
        let _ = admin.close().await;
        let options = db::connect_options(&admin_url).unwrap().database(&name);
        let pool = db::connect(options, 5)
            .await
            .expect("connect to the test database");
        Self {
            pool,
            name,
            admin_url,
            _slot: slot,
        }
    }
}

impl Drop for TestDb {
    fn drop(&mut self) {
        let name = self.name.clone();
        let url = self.admin_url.clone();
        // Drop runs inside the test's runtime, so use a thread with its own.
        let _ = std::thread::spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            runtime.block_on(async move {
                if let Ok(mut admin) = PgConnection::connect(&url).await {
                    let _ = admin
                        .execute(AssertSqlSafe(format!(
                            "DROP DATABASE IF EXISTS \"{name}\" WITH (FORCE)"
                        )))
                        .await;
                }
            });
        })
        .join();
    }
}

pub struct TestApp {
    pub state: AppState,
    pub router: Router,
    pub signer: DevSigner,
    pub workspace_id: Uuid,
    /// In memory, unless [`Options::objects`] picked another store.
    pub objects: Objects,
    /// The object store the service uses: `objects`, with its reads counted.
    pub watched: Arc<Watched>,
    pub db: TestDb,
}

pub struct Options {
    pub relay: bool,
    pub leeway: u64,
    pub ping: Duration,
    pub timeouts: Timeouts,
    pub commit_limits: CommitLimits,
    /// `WORKSPACE_STORAGE_LIMIT_BYTES`.
    pub storage_limit: Option<u64>,
    /// The object store, in place of a new in-memory one.
    pub objects: Option<Objects>,
    /// The live view's settings (`GET /v1/live`).
    pub live: LiveConfig,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            relay: false,
            leeway: 30,
            ping: Duration::from_secs(25),
            timeouts: Timeouts::default(),
            commit_limits: CommitLimits::default(),
            storage_limit: None,
            objects: None,
            live: LiveConfig::default(),
        }
    }
}

/// An object store that counts reads and can slow them down.
#[derive(Debug)]
pub struct Watched {
    inner: Objects,
    reads: AtomicUsize,
    writes: AtomicUsize,
    read_delay: Mutex<Duration>,
}

impl Watched {
    pub fn new(inner: Objects) -> Self {
        Self {
            inner,
            reads: AtomicUsize::new(0),
            writes: AtomicUsize::new(0),
            read_delay: Mutex::new(Duration::ZERO),
        }
    }

    /// Object reads (whole or ranges) since the last call.
    pub fn take_reads(&self) -> usize {
        self.reads.swap(0, Ordering::SeqCst)
    }

    /// Object writes since the last call.
    pub fn take_writes(&self) -> usize {
        self.writes.swap(0, Ordering::SeqCst)
    }

    pub fn slow_reads(&self, delay: Duration) {
        *self.read_delay.lock().unwrap() = delay;
    }
}

impl std::fmt::Display for Watched {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Watched({})", self.inner)
    }
}

#[async_trait::async_trait]
impl ObjectStore for Watched {
    async fn put_opts(
        &self,
        location: &Path,
        payload: PutPayload,
        opts: PutOptions,
    ) -> object_store::Result<PutResult> {
        self.writes.fetch_add(1, Ordering::SeqCst);
        self.inner.put_opts(location, payload, opts).await
    }

    async fn put_multipart_opts(
        &self,
        location: &Path,
        opts: PutMultipartOptions,
    ) -> object_store::Result<Box<dyn MultipartUpload>> {
        self.inner.put_multipart_opts(location, opts).await
    }

    async fn get_opts(
        &self,
        location: &Path,
        options: GetOptions,
    ) -> object_store::Result<GetResult> {
        self.reads.fetch_add(1, Ordering::SeqCst);
        let delay = *self.read_delay.lock().unwrap();
        if !delay.is_zero() {
            tokio::time::sleep(delay).await;
        }
        self.inner.get_opts(location, options).await
    }

    fn delete_stream(
        &self,
        locations: BoxStream<'static, object_store::Result<Path>>,
    ) -> BoxStream<'static, object_store::Result<Path>> {
        self.inner.delete_stream(locations)
    }

    fn list(&self, prefix: Option<&Path>) -> BoxStream<'static, object_store::Result<ObjectMeta>> {
        self.inner.list(prefix)
    }

    async fn list_with_delimiter(&self, prefix: Option<&Path>) -> object_store::Result<ListResult> {
        self.inner.list_with_delimiter(prefix).await
    }

    async fn copy_opts(
        &self,
        from: &Path,
        to: &Path,
        options: CopyOptions,
    ) -> object_store::Result<()> {
        self.inner.copy_opts(from, to, options).await
    }
}

impl TestApp {
    pub async fn new() -> Self {
        Self::with(Options::default()).await
    }

    /// A service with a workspace created through the internal API.
    pub async fn with(options: Options) -> Self {
        let db = TestDb::new().await;
        let signer = DevSigner::generate().unwrap();
        let tokens =
            TokenVerifier::fixed_with_leeway(&signer.jwks_json(), ISSUER, AUDIENCE, options.leeway)
                .unwrap();
        let objects: Objects = options
            .objects
            .clone()
            .unwrap_or_else(|| Arc::new(InMemory::new()));
        let watched = Arc::new(Watched::new(objects.clone()));
        let mut state = AppState::new(
            db.pool.clone(),
            watched.clone(),
            tokens,
            SERVICE_TOKEN,
            options.relay,
        );
        state.feed_ping = options.ping;
        state.timeouts = options.timeouts;
        state.commits = Arc::new(CommitGates::new(options.commit_limits));
        state.quotas = Arc::new(otterflo_storage::quota::Quotas::new(options.storage_limit));
        state.live = Arc::new(Live::new(options.live.clone()));
        tokio::spawn(feed::listen(
            db.pool.clone(),
            state.hub.clone(),
            None,
            state.shutdown.clone(),
        ));
        wait_for_listeners(&db.pool, 1).await;
        let app = Self {
            router: router(state.clone()),
            state,
            signer,
            workspace_id: Uuid::new_v4(),
            objects,
            watched,
            db,
        };
        let created = app
            .internal(
                Method::POST,
                "/internal/v1/workspaces",
                json!({ "workspaceId": app.workspace_id, "name": "Acme" }),
            )
            .await;
        assert_eq!(created.status, StatusCode::CREATED, "{}", created.text());
        app
    }

    pub fn spec(&self) -> TokenSpec {
        TokenSpec::new(self.workspace_id)
    }

    /// A token with every action in every root.
    pub fn token(&self) -> String {
        self.signer.mint(&self.spec()).unwrap()
    }

    /// A token with `actions` in `root` only.
    pub fn token_for(&self, root: Uuid, actions: &[&str]) -> String {
        let mut spec = self.spec();
        spec.roots = [(
            root.to_string(),
            actions.iter().map(|a| a.to_string()).collect(),
        )]
        .into();
        self.signer.mint(&spec).unwrap()
    }

    pub fn agent_token(&self) -> String {
        let mut spec = self.spec();
        spec.agent = Some(otterflo_storage::model::Agent {
            id: "claude-code".into(),
            name: "Claude Code".into(),
        });
        spec.roots = [("*".to_string(), all_actions())].into();
        self.signer.mint(&spec).unwrap()
    }

    /// The claims of a move ticket as the product API issues it to the person of
    /// [`TestApp::spec`]: move `node` (in `from_root`) into the folder `to` (in `to_root`).
    /// Change a claim and sign with `app.signer.sign(&claims)`.
    pub fn ticket_claims(&self, node: Uuid, from_root: Uuid, to: Uuid, to_root: Uuid) -> Value {
        let spec = self.spec();
        let now = jsonwebtoken::get_current_timestamp();
        json!({
            "iss": spec.issuer,
            "aud": MOVE_AUDIENCE,
            "sub": spec.user_id,
            "ws": self.workspace_id,
            "node": node,
            "fromRoot": from_root,
            "to": to,
            "toRoot": to_root,
            "iat": now,
            "exp": now + 120,
            "jti": Uuid::new_v4(),
        })
    }

    /// A signed move ticket (see [`TestApp::ticket_claims`]).
    pub fn ticket(&self, node: Uuid, from_root: Uuid, to: Uuid, to_root: Uuid) -> String {
        self.signer
            .sign(&self.ticket_claims(node, from_root, to, to_root))
            .unwrap()
    }

    /// `PATCH /v1/nodes/{node}` moving it into `parent`, with a move ticket when given.
    pub async fn move_node(
        &self,
        token: &str,
        node: Uuid,
        parent: Uuid,
        ticket: Option<&str>,
    ) -> TestResponse {
        let mut body = json!({ "parentId": parent });
        if let Some(ticket) = ticket {
            body["moveTicket"] = json!(ticket);
        }
        self.json(Method::PATCH, &format!("/v1/nodes/{node}"), token, body)
            .await
    }

    pub async fn send(
        &self,
        method: Method,
        uri: &str,
        auth: Option<&str>,
        content_type: Option<&str>,
        body: impl Into<Body>,
    ) -> TestResponse {
        let mut request = Request::builder().method(method).uri(uri);
        if let Some(token) = auth {
            request = request.header(AUTHORIZATION, format!("Bearer {token}"));
        }
        if let Some(content_type) = content_type {
            request = request.header(CONTENT_TYPE, content_type);
        }
        self.request(request.body(body.into()).unwrap()).await
    }

    pub async fn request(&self, request: Request<Body>) -> TestResponse {
        let response = self.router.clone().oneshot(request).await.unwrap();
        let status = response.status();
        let headers = response.headers().clone();
        let body = response.into_body().collect().await.unwrap().to_bytes();
        TestResponse {
            status,
            headers,
            body,
        }
    }

    pub async fn get(&self, uri: &str, token: &str) -> TestResponse {
        self.send(Method::GET, uri, Some(token), None, Body::empty())
            .await
    }

    pub async fn json(&self, method: Method, uri: &str, token: &str, body: Value) -> TestResponse {
        self.send(
            method,
            uri,
            Some(token),
            Some("application/json"),
            body.to_string(),
        )
        .await
    }

    pub async fn internal(&self, method: Method, uri: &str, body: Value) -> TestResponse {
        let body = if body.is_null() {
            String::new()
        } else {
            body.to_string()
        };
        self.send(
            method,
            uri,
            Some(SERVICE_TOKEN),
            Some("application/json"),
            body,
        )
        .await
    }

    /// Creates a share root through the internal API and returns its id.
    pub async fn root(&self, name: &str) -> Uuid {
        let response = self
            .internal(
                Method::POST,
                &format!("/internal/v1/workspaces/{}/roots", self.workspace_id),
                json!({ "name": name, "by": { "userId": "u_admin", "name": "Sage Admin" } }),
            )
            .await;
        assert_eq!(response.status, StatusCode::CREATED, "{}", response.text());
        id(&response.json()["id"])
    }

    pub async fn folder(&self, token: &str, parent: Uuid, name: &str) -> Value {
        let response = self
            .json(
                Method::POST,
                "/v1/nodes",
                token,
                json!({ "parentId": parent, "name": name, "kind": "folder" }),
            )
            .await;
        assert_eq!(response.status, StatusCode::CREATED, "{}", response.text());
        response.json()
    }

    /// `POST /v1/files`; returns the CommitResult.
    pub async fn upload(
        &self,
        token: &str,
        parent: Uuid,
        name: &str,
        content_type: Option<&str>,
        data: &[u8],
    ) -> Value {
        let response = self
            .upload_raw(token, parent, name, content_type, data)
            .await;
        assert_eq!(response.status, StatusCode::CREATED, "{}", response.text());
        response.json()
    }

    pub async fn upload_raw(
        &self,
        token: &str,
        parent: Uuid,
        name: &str,
        content_type: Option<&str>,
        data: &[u8],
    ) -> TestResponse {
        let uri = format!("/v1/files?parentId={parent}&name={}", encode(name));
        self.send(Method::POST, &uri, Some(token), content_type, data.to_vec())
            .await
    }

    /// The journal, oldest first: `(seq, kind)`.
    pub async fn journal(&self) -> Vec<(i64, String)> {
        sqlx::query_as("SELECT seq, kind FROM storage.changes WHERE workspace_id = $1 ORDER BY seq")
            .bind(self.workspace_id)
            .fetch_all(&self.db.pool)
            .await
            .unwrap()
    }
}

impl Drop for TestApp {
    fn drop(&mut self) {
        self.state.shutdown.cancel();
    }
}

pub struct TestResponse {
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub body: Bytes,
}

impl TestResponse {
    pub fn json(&self) -> Value {
        serde_json::from_slice(&self.body)
            .unwrap_or_else(|err| panic!("not JSON ({err}): {}", self.text()))
    }

    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }

    pub fn header(&self, name: &str) -> &str {
        self.headers
            .get(name)
            .map(|v| v.to_str().unwrap())
            .unwrap_or_else(|| panic!("no {name} header"))
    }

    pub fn error_code(&self) -> String {
        self.json()["error"]["code"]
            .as_str()
            .unwrap_or_default()
            .to_string()
    }
}

/// Waits until `count` change listeners are subscribed to `otterflo_changes` in this database.
pub async fn wait_for_listeners(pool: &PgPool, count: i64) {
    for _ in 0..500 {
        let listening: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND query ILIKE 'LISTEN%'",
        )
        .fetch_one(pool)
        .await
        .unwrap();
        if listening >= count {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("the change listener did not start");
}

pub fn id(value: &Value) -> Uuid {
    value
        .as_str()
        .unwrap_or_else(|| panic!("not an id: {value}"))
        .parse()
        .unwrap()
}

/// Percent-encodes a query value.
pub fn encode(text: &str) -> String {
    let mut out = String::new();
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.~".contains(&byte) {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// Deterministic pseudo-random bytes (SplitMix64).
pub fn random_bytes(seed: u64, len: usize) -> Vec<u8> {
    let mut state = seed;
    let mut out = Vec::with_capacity(len + 8);
    while out.len() < len {
        state = state.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = state;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        out.extend_from_slice(&(z ^ (z >> 31)).to_le_bytes());
    }
    out.truncate(len);
    out
}
