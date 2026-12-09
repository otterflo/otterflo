//! The storage proxy (contracts/agent-runs.md, "Storage proxy"): the workspace view in a run's
//! sandbox (contracts/workspace-view.md, "Runs") reads and saves files through it, as the agent
//! calls its model through the model proxy. No storage token enters the sandbox:
//!
//! - the sandbox holds **view tokens**, JWTs the runner signs (HMAC-SHA256, a key made when the
//!   proxy starts and kept in memory), with the run's storage token's `sub`, `ws`, `roots`, `run`
//!   and `exp`, so the view reads them as it reads a storage token, and storage refuses them;
//! - the proxy checks a view token, puts the run's storage token from the API in its place, and
//!   forwards only the routes the view uses, to the storage service as the runner reaches it.
//!
//! The runner renews a run's storage token every 20 seconds (`refresh`), so revoked access
//! leaves the proxy, the token file and the view together.

use crate::api::{Api, StorageToken};
use aws_lc_rs::hmac;
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use futures::StreamExt;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

/// The default port, beside the model proxy's 4310 and the git proxy's 4311.
pub const DEFAULT_PORT: u16 = 4312;
/// A view token's `iss`.
pub const ISSUER: &str = "otterflo-runner";
/// A view token's `aud`: not storage's, so neither kind of token works as the other.
pub const AUDIENCE: &str = "otterflo-storage-proxy";
/// Clock skew a view token's `exp` is given.
const LEEWAY_SECONDS: i64 = 5;
/// The most a request's body holds: a chunk, or a commit.
pub const MAX_BODY_BYTES: usize = 64 * 1024 * 1024;
/// Request headers passed on to storage.
const REQUEST_HEADERS: [&str; 3] = ["content-type", "accept", "content-length"];
/// Answer headers passed back.
const ANSWER_HEADERS: [&str; 4] = ["content-type", "content-length", "retry-after", "etag"];

// --- Settings ----------------------------------------------------------------------------------

/// How sandboxes reach the storage proxy.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reach<'a> {
    /// Docker networks: the runner's container, as the model proxy's host (`MODEL_PROXY_URL`).
    Docker { model_proxy_url: &'a str },
    /// E2B: sandboxes reach allowed hosts by name on port 443 only, so the proxy is at
    /// `STORAGE_PROXY_PUBLIC_URL`, which joins the hosts an internal E2B sandbox may reach.
    E2b { public_url: Option<&'a str> },
}

/// Where the proxy listens, and where sandboxes reach it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StorageProxyOptions {
    pub host: String,
    /// 0 picks a free port (tests).
    pub port: u16,
    /// The proxy as sandboxes reach it.
    pub public_url: String,
}

impl StorageProxyOptions {
    /// From the environment: `STORAGE_PROXY_PORT` (default 4312; `0` turns it off),
    /// `STORAGE_PROXY_HOST` (default: the model proxy's), `STORAGE_PROXY_URL` (default: the model
    /// proxy's URL with this port; on E2B, `STORAGE_PROXY_PUBLIC_URL` instead). Err: settings
    /// that can't work, said plainly; None: the proxy is off.
    pub fn from_vars(
        var: &dyn Fn(&str) -> Option<String>,
        model_proxy_host: &str,
        reach: Reach<'_>,
    ) -> Result<Option<StorageProxyOptions>, String> {
        let var = |name: &str| var(name).filter(|value| !value.trim().is_empty());
        let port = match var("STORAGE_PROXY_PORT") {
            None => DEFAULT_PORT,
            Some(value) => value.trim().parse::<u16>().map_err(|_| {
                "STORAGE_PROXY_PORT: must be a port number, or 0 to turn the storage proxy off"
                    .to_string()
            })?,
        };
        if port == 0 {
            return Ok(None);
        }
        let public_url = match reach {
            Reach::E2b { public_url: None } => {
                return Err(
                    "STORAGE_PROXY_PUBLIC_URL: E2B sandboxes reach the storage proxy only there, over HTTPS on port 443, such as https://storage-proxy.otterflo.example".into(),
                );
            }
            Reach::E2b {
                public_url: Some(url),
            } => url.trim().trim_end_matches('/').to_string(),
            Reach::Docker { model_proxy_url } => match var("STORAGE_PROXY_URL") {
                Some(url) => url.trim().trim_end_matches('/').to_string(),
                None => with_port(model_proxy_url, port).ok_or_else(|| {
                    "STORAGE_PROXY_URL: set it to where sandboxes reach the storage proxy"
                        .to_string()
                })?,
            },
        };
        Ok(Some(StorageProxyOptions {
            host: var("STORAGE_PROXY_HOST").unwrap_or_else(|| model_proxy_host.to_string()),
            port,
            public_url,
        }))
    }
}

/// `http://models.otterflo.internal:4310` with another port.
fn with_port(url: &str, port: u16) -> Option<String> {
    let (scheme, rest) = url.trim().split_once("://")?;
    let authority = rest.split(['/', '?']).next()?;
    let host = if authority.starts_with('[') {
        format!("{}]", authority.split_once(']')?.0)
    } else {
        authority.split(':').next()?.to_string()
    };
    (!host.is_empty()).then(|| format!("{scheme}://{host}:{port}"))
}

// --- View tokens -------------------------------------------------------------------------------

/// Signs and checks view tokens. The key never leaves the runner's memory.
pub struct Signer {
    key: hmac::Key,
}

/// What a checked view token says.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ViewClaims {
    pub run: String,
    pub ws: String,
    pub exp: i64,
}

impl Signer {
    /// A signer with a new random key.
    pub fn new() -> Signer {
        let rng = aws_lc_rs::rand::SystemRandom::new();
        Signer {
            key: hmac::Key::generate(hmac::HMAC_SHA256, &rng).expect("a random HMAC key"),
        }
    }

    fn signature(&self, input: &str) -> String {
        URL_SAFE_NO_PAD.encode(hmac::sign(&self.key, input.as_bytes()).as_ref())
    }

    /// A view token for a run's storage token: its `sub`, `ws`, `roots`, `run` and `exp`.
    /// Err when the storage token can't be read.
    pub fn view_token(&self, run_id: &str, storage_token: &str) -> Result<String, String> {
        let claims =
            payload(storage_token).ok_or("The API sent a storage token the runner can't read.")?;
        let now = chrono::Utc::now().timestamp();
        let body = json!({
            "iss": ISSUER,
            "aud": AUDIENCE,
            "sub": claims.get("sub").cloned().unwrap_or(Value::Null),
            "ws": claims.get("ws").cloned().unwrap_or(Value::Null),
            "roots": claims.get("roots").cloned().unwrap_or_else(|| json!({})),
            "run": run_id,
            "iat": now,
            "exp": claims.get("exp").and_then(Value::as_i64).unwrap_or(now + 300),
            "jti": uuid::Uuid::new_v4().to_string(),
        });
        let header = URL_SAFE_NO_PAD.encode(br#"{"alg":"HS256","typ":"JWT"}"#);
        let input = format!("{header}.{}", URL_SAFE_NO_PAD.encode(body.to_string()));
        let signature = self.signature(&input);
        Ok(format!("{input}.{signature}"))
    }

    /// The claims of a view token this signer made, if it is still good at `now` (seconds).
    pub fn check(&self, token: &str, now: i64) -> Option<ViewClaims> {
        let mut parts = token.split('.');
        let (header, body, signature) = (parts.next()?, parts.next()?, parts.next()?);
        if parts.next().is_some() {
            return None;
        }
        let input = format!("{header}.{body}");
        let given = URL_SAFE_NO_PAD.decode(signature).ok()?;
        hmac::verify(&self.key, input.as_bytes(), &given).ok()?;
        let header: Value = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(header).ok()?).ok()?;
        if header.get("alg").and_then(Value::as_str) != Some("HS256") {
            return None;
        }
        let claims: Value = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(body).ok()?).ok()?;
        if claims.get("aud").and_then(Value::as_str) != Some(AUDIENCE)
            || claims.get("iss").and_then(Value::as_str) != Some(ISSUER)
        {
            return None;
        }
        let exp = claims.get("exp").and_then(Value::as_i64)?;
        if exp + LEEWAY_SECONDS < now {
            return None;
        }
        Some(ViewClaims {
            run: claims.get("run").and_then(Value::as_str)?.to_string(),
            ws: claims.get("ws").and_then(Value::as_str)?.to_string(),
            exp,
        })
    }
}

impl Default for Signer {
    fn default() -> Self {
        Self::new()
    }
}

/// A JWT's claims, unchecked: the API signed the storage token, and storage checks it.
fn payload(token: &str) -> Option<serde_json::Map<String, Value>> {
    let body = token.split('.').nth(1)?;
    let bytes = URL_SAFE_NO_PAD.decode(body.trim_end_matches('=')).ok()?;
    match serde_json::from_slice(&bytes).ok()? {
        Value::Object(map) => Some(map),
        _ => None,
    }
}

// --- Routes ------------------------------------------------------------------------------------

fn is_uuid(text: &str) -> bool {
    uuid::Uuid::parse_str(text).is_ok() && text.len() == 36
}

fn is_hash(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Whether the view uses this route (contracts/agent-runs.md, "Storage proxy"). Everything else
/// is `404`, before the token is looked at.
pub fn allowed(method: &Method, path: &str) -> bool {
    let segments: Vec<&str> = match path.strip_prefix("/v1/") {
        Some(rest) => rest.split('/').collect(),
        None => return false,
    };
    match (method, segments.as_slice()) {
        (&Method::GET, ["tree"]) | (&Method::GET, ["resolve"]) => true,
        (&Method::GET, ["nodes", id]) | (&Method::PATCH, ["nodes", id]) => is_uuid(id),
        (&Method::GET, ["nodes", id, "manifest"]) => is_uuid(id),
        (&Method::GET, ["chunks", hash]) | (&Method::PUT, ["chunks", hash]) => is_hash(hash),
        (&Method::POST, ["uploads"]) | (&Method::POST, ["commit"]) | (&Method::POST, ["nodes"]) => {
            true
        }
        _ => false,
    }
}

// --- The proxy ---------------------------------------------------------------------------------

/// One run's access through the proxy.
struct Open {
    workspace_id: String,
    /// The storage service as the runner reaches it.
    storage_url: String,
    /// The run's storage token from the API, and its `exp`; None once the API refused.
    storage: Option<(String, i64)>,
}

struct Inner {
    runs: Mutex<HashMap<String, Open>>,
    signer: Signer,
    http: reqwest::Client,
    /// With run host names on (run_hosts.rs): a view token works only on its sandbox's own name.
    host_check: std::sync::OnceLock<crate::run_hosts::HostCheck>,
}

/// What renewing a run's storage token came to.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Renewed {
    /// A view token for the sandbox's token file.
    Token(String),
    /// The API refused (the person left the workspace, lost the task's folder, the run ended):
    /// the run's access ends. The reason, in plain words.
    Refused(String),
    /// The API is out of reach: the last storage token stands until it expires.
    Unreachable(String),
}

pub struct StorageProxy {
    inner: Arc<Inner>,
    addr: SocketAddr,
    public_url: String,
    shutdown: CancellationToken,
}

impl StorageProxy {
    /// With run host names on: each view token works only on its run's sandbox's own name
    /// (run_hosts.rs). Once only.
    pub fn check_hosts(&self, check: crate::run_hosts::HostCheck) {
        let _ = self.inner.host_check.set(check);
    }

    pub async fn start(options: StorageProxyOptions) -> anyhow::Result<StorageProxy> {
        let listener = tokio::net::TcpListener::bind((options.host.as_str(), options.port)).await?;
        let addr = listener.local_addr()?;
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        let inner = Arc::new(Inner {
            runs: Mutex::new(HashMap::new()),
            signer: Signer::new(),
            http,
            host_check: std::sync::OnceLock::new(),
        });
        let shutdown = CancellationToken::new();
        let app = axum::Router::new()
            .fallback(handle)
            .with_state(inner.clone());
        let stop = shutdown.clone();
        tokio::spawn(async move {
            let served = axum::serve(listener, app)
                .with_graceful_shutdown(async move { stop.cancelled().await })
                .await;
            if let Err(error) = served {
                tracing::warn!("Storage proxy: {error}");
            }
        });
        tracing::info!("Storage proxy listening on {addr}");
        Ok(StorageProxy {
            inner,
            addr,
            public_url: options.public_url,
            shutdown,
        })
    }

    /// Where sandboxes reach it.
    pub fn url(&self) -> &str {
        &self.public_url
    }

    /// Where it listens, for tests.
    pub fn local_url(&self) -> String {
        format!("http://127.0.0.1:{}", self.addr.port())
    }

    /// Lets a run in: its view tokens work once `renew` gave it a storage token.
    pub fn open(&self, run_id: &str, workspace_id: &str, storage_url: &str) {
        self.inner.runs.lock().unwrap().insert(
            run_id.to_string(),
            Open {
                workspace_id: workspace_id.to_string(),
                storage_url: storage_url.trim_end_matches('/').to_string(),
                storage: None,
            },
        );
    }

    /// Whether the run is open on the proxy.
    pub fn is_open(&self, run_id: &str) -> bool {
        self.inner.runs.lock().unwrap().contains_key(run_id)
    }

    /// Takes the run's new storage token and makes a view token from it.
    pub fn renewed(&self, run_id: &str, fresh: &StorageToken) -> Renewed {
        let view = match self.inner.signer.view_token(run_id, &fresh.token) {
            Ok(view) => view,
            Err(message) => return Renewed::Unreachable(message),
        };
        let exp = payload(&fresh.token)
            .and_then(|claims| claims.get("exp").and_then(Value::as_i64))
            .unwrap_or_else(|| chrono::Utc::now().timestamp() + 300);
        let mut runs = self.inner.runs.lock().unwrap();
        match runs.get_mut(run_id) {
            Some(open) => {
                open.storage = Some((fresh.token.clone(), exp));
                Renewed::Token(view)
            }
            None => Renewed::Refused("The run has ended.".into()),
        }
    }

    /// The API refused the run more access: its requests get `401` from now on.
    pub fn refused(&self, run_id: &str) {
        if let Some(open) = self.inner.runs.lock().unwrap().get_mut(run_id) {
            open.storage = None;
        }
    }

    /// Asks the API for a new storage token for the run (no cache) and keeps it for the proxy:
    /// the view token to write into the sandbox, or why there is none.
    pub async fn renew(&self, api: &dyn Api, run_id: &str) -> Renewed {
        match api.storage_token(run_id).await {
            Ok(fresh) => self.renewed(run_id, &fresh),
            Err(error) if error.transient() => Renewed::Unreachable(error.message),
            Err(error) => {
                self.refused(run_id);
                Renewed::Refused(error.message)
            }
        }
    }

    /// The run's view tokens stop working.
    pub fn close(&self, run_id: &str) {
        self.inner.runs.lock().unwrap().remove(run_id);
    }

    pub fn stop(&self) {
        self.inner.runs.lock().unwrap().clear();
        self.shutdown.cancel();
    }
}

fn refusal(status: StatusCode, code: &str, message: &str) -> Response {
    let mut response = (
        status,
        json!({ "error": { "code": code, "message": message } }).to_string(),
    )
        .into_response();
    response
        .headers_mut()
        .insert("content-type", HeaderValue::from_static("application/json"));
    response
}

fn bearer(headers: &HeaderMap) -> Option<String> {
    let value = headers.get("authorization")?.to_str().ok()?;
    let (scheme, token) = value.split_once(' ')?;
    scheme
        .eq_ignore_ascii_case("bearer")
        .then(|| token.trim().to_string())
}

async fn handle(State(inner): State<Arc<Inner>>, request: Request) -> Response {
    let method = request.method().clone();
    let path = request.uri().path().to_string();
    if !allowed(&method, &path) {
        return refusal(StatusCode::NOT_FOUND, "not_found", "Not found.");
    }
    let now = chrono::Utc::now().timestamp();
    let claims = bearer(request.headers()).and_then(|token| inner.signer.check(&token, now));
    if let Some(claims) = &claims
        && let Err(message) =
            crate::run_hosts::allowed(inner.host_check.get(), &claims.run, request.headers())
    {
        return refusal(StatusCode::FORBIDDEN, "forbidden", &message);
    }
    let target = claims.and_then(|claims| {
        let runs = inner.runs.lock().unwrap();
        let open = runs.get(&claims.run)?;
        if open.workspace_id != claims.ws {
            return None;
        }
        let (token, exp) = open.storage.clone()?;
        (exp + LEEWAY_SECONDS >= now).then(|| (token, open.storage_url.clone()))
    });
    let Some((storage_token, storage_url)) = target else {
        return refusal(
            StatusCode::UNAUTHORIZED,
            "unauthorized",
            "This run's view token is missing, or no longer works.",
        );
    };
    let url = match request.uri().query() {
        Some(query) => format!("{storage_url}{path}?{query}"),
        None => format!("{storage_url}{path}"),
    };
    let mut builder = inner.http.request(method, &url).bearer_auth(&storage_token);
    for name in REQUEST_HEADERS {
        if let Some(value) = request.headers().get(name) {
            builder = builder.header(name, value.clone());
        }
    }
    let body = match axum::body::to_bytes(request.into_body(), MAX_BODY_BYTES).await {
        Ok(body) => body,
        Err(_) => {
            return refusal(
                StatusCode::PAYLOAD_TOO_LARGE,
                "too_large",
                "The request is larger than the storage proxy takes.",
            );
        }
    };
    if !body.is_empty() {
        builder = builder.body(body);
    }
    let answer = match builder.send().await {
        Ok(answer) => answer,
        Err(error) => {
            tracing::warn!(
                "Storage proxy: storage can't be reached: {}",
                error.without_url()
            );
            return refusal(
                StatusCode::BAD_GATEWAY,
                "storage_unavailable",
                "The storage service can't be reached.",
            );
        }
    };
    let mut response = Response::builder().status(answer.status().as_u16());
    for name in ANSWER_HEADERS {
        if let Some(value) = answer.headers().get(name) {
            response = response.header(HeaderName::from_static(name), value.clone());
        }
    }
    let stream = answer
        .bytes_stream()
        .map(|chunk| chunk.map_err(std::io::Error::other));
    response
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| {
            refusal(
                StatusCode::BAD_GATEWAY,
                "storage_unavailable",
                "Bad answer.",
            )
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::ApiError;
    use crate::protocol::RunContext;
    use async_trait::async_trait;
    use axum::routing::any;

    /// A storage token as the API mints them (unsigned: only storage checks it).
    fn storage_token(ws: &str, roots: Value, exp: i64) -> String {
        let header = URL_SAFE_NO_PAD.encode(br#"{"alg":"EdDSA","typ":"JWT","kid":"k1"}"#);
        let body = URL_SAFE_NO_PAD.encode(
            json!({ "iss": "otterflo-api", "aud": "otterflo-storage", "sub": "u-1", "ws": ws, "roots": roots, "run": "r-1", "exp": exp, "act": { "type": "agent", "id": "opencode", "name": "OpenCode" } })
                .to_string(),
        );
        format!("{header}.{body}.c2lnbmVk")
    }

    fn token(ws: &str, roots: Value) -> StorageToken {
        StorageToken {
            token: storage_token(ws, roots, chrono::Utc::now().timestamp() + 600),
            expires_at: String::new(),
            shared_writes: None,
        }
    }

    /// What storage saw: the method, the path and query, the Authorization header and the body.
    type Seen = Arc<Mutex<Vec<(String, String, String, Vec<u8>)>>>;

    async fn fake_storage() -> (String, Seen) {
        let seen: Seen = Arc::default();
        let log = seen.clone();
        let app = axum::Router::new().fallback(any(move |request: Request| {
            let log = log.clone();
            async move {
                let method = request.method().to_string();
                let uri = request.uri().to_string();
                let auth = request
                    .headers()
                    .get("authorization")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .to_string();
                let cookie = request.headers().contains_key("cookie");
                let body = axum::body::to_bytes(request.into_body(), usize::MAX)
                    .await
                    .unwrap()
                    .to_vec();
                log.lock().unwrap().push((method, uri, auth, body));
                let mut response = (
                    StatusCode::OK,
                    json!({ "ok": true, "cookie": cookie }).to_string(),
                )
                    .into_response();
                response
                    .headers_mut()
                    .insert("content-type", HeaderValue::from_static("application/json"));
                response
                    .headers_mut()
                    .insert("set-cookie", HeaderValue::from_static("a=b"));
                response
            }
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (url, seen)
    }

    async fn proxy() -> StorageProxy {
        StorageProxy::start(StorageProxyOptions {
            host: "127.0.0.1".into(),
            port: 0,
            public_url: "https://storage-proxy.otterflo.example".into(),
        })
        .await
        .unwrap()
    }

    fn view_of(renewed: Renewed) -> String {
        match renewed {
            Renewed::Token(view) => view,
            other => panic!("no view token: {other:?}"),
        }
    }

    const HASH: &str = "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0";
    const NODE: &str = "6f1c2d3e-0000-4000-8000-000000000001";

    #[test]
    fn forwards_only_the_routes_the_view_uses() {
        let ok = [
            (Method::GET, "/v1/tree".to_string()),
            (Method::GET, "/v1/resolve".to_string()),
            (Method::GET, format!("/v1/nodes/{NODE}")),
            (Method::PATCH, format!("/v1/nodes/{NODE}")),
            (Method::GET, format!("/v1/nodes/{NODE}/manifest")),
            (Method::GET, format!("/v1/chunks/{HASH}")),
            (Method::PUT, format!("/v1/chunks/{HASH}")),
            (Method::POST, "/v1/uploads".to_string()),
            (Method::POST, "/v1/commit".to_string()),
            (Method::POST, "/v1/nodes".to_string()),
        ];
        for (method, path) in &ok {
            assert!(allowed(method, path), "{method} {path}");
        }
        let refused = [
            (Method::DELETE, format!("/v1/nodes/{NODE}")),
            (Method::POST, format!("/v1/nodes/{NODE}/download-link")),
            (Method::GET, format!("/v1/nodes/{NODE}/versions")),
            (Method::POST, format!("/v1/nodes/{NODE}/restore")),
            (Method::GET, "/v1/nodes/not-a-node".to_string()),
            (Method::GET, "/v1/chunks/../../internal".to_string()),
            (Method::GET, "/v1/chunks/abc".to_string()),
            (Method::GET, "/internal/v1/nodes".to_string()),
            (Method::GET, "/v1/feed".to_string()),
            (Method::GET, "/v1/tree/extra".to_string()),
            (Method::POST, "/v1/tree".to_string()),
            (Method::GET, "/v1/downloads/ticket".to_string()),
            (Method::GET, "/".to_string()),
        ];
        for (method, path) in &refused {
            assert!(!allowed(method, path), "{method} {path}");
        }
    }

    #[test]
    fn view_tokens_carry_the_storage_tokens_roots_and_only_this_runner_takes_them() {
        let signer = Signer::new();
        let exp = chrono::Utc::now().timestamp() + 600;
        let roots = json!({ "r-mkt": ["list", "read", "write"], "r-fin": ["list", "read"] });
        let view = signer
            .view_token("run-1", &storage_token("ws-1", roots.clone(), exp))
            .unwrap();
        let claims = payload(&view).unwrap();
        // What the view reads, as from a storage token.
        assert_eq!(claims["ws"], "ws-1");
        assert_eq!(claims["roots"], roots);
        assert_eq!(claims["exp"], exp);
        assert_eq!(claims["run"], "run-1");
        assert_eq!(claims["aud"], AUDIENCE);
        assert!(claims.get("act").is_none(), "only what the proxy needs");
        let now = chrono::Utc::now().timestamp();
        assert_eq!(
            signer.check(&view, now),
            Some(ViewClaims {
                run: "run-1".into(),
                ws: "ws-1".into(),
                exp
            })
        );
        // Expired, signed by another runner, changed, or a storage token: refused.
        assert!(signer.check(&view, exp + LEEWAY_SECONDS + 1).is_none());
        assert!(Signer::new().check(&view, now).is_none());
        let mut parts: Vec<String> = view.split('.').map(str::to_string).collect();
        let mut forged = claims.clone();
        forged.insert("run".into(), json!("run-2"));
        parts[1] = URL_SAFE_NO_PAD.encode(Value::Object(forged).to_string());
        assert!(signer.check(&parts.join("."), now).is_none());
        assert!(
            signer
                .check(&storage_token("ws-1", roots, exp), now)
                .is_none()
        );
        assert!(signer.view_token("run-1", "not a token").is_err());
    }

    #[tokio::test]
    async fn swaps_in_the_runs_storage_token_and_passes_the_answer_back() {
        let (storage_url, seen) = fake_storage().await;
        let proxy = proxy().await;
        proxy.open("run-1", "ws-1", &storage_url);
        let fresh = token("ws-1", json!({ "r-mkt": ["list", "read"] }));
        let view = view_of(proxy.renewed("run-1", &fresh));
        let http = reqwest::Client::new();
        let answer = http
            .get(format!(
                "{}/v1/tree?under={NODE}&depth=1",
                proxy.local_url()
            ))
            .bearer_auth(&view)
            .header("cookie", "session=leaked")
            .send()
            .await
            .unwrap();
        assert_eq!(answer.status(), 200);
        assert!(answer.headers().get("set-cookie").is_none());
        let body: Value = answer.json().await.unwrap();
        assert_eq!(body["cookie"], false, "cookies never reach storage");
        let put = http
            .put(format!("{}/v1/chunks/{HASH}", proxy.local_url()))
            .bearer_auth(&view)
            .header("content-type", "application/octet-stream")
            .body(vec![7u8; 1024])
            .send()
            .await
            .unwrap();
        assert_eq!(put.status(), 200);
        let seen = seen.lock().unwrap().clone();
        assert_eq!(seen.len(), 2);
        assert_eq!(seen[0].0, "GET");
        assert_eq!(seen[0].1, format!("/v1/tree?under={NODE}&depth=1"));
        assert_eq!(seen[0].2, format!("Bearer {}", fresh.token));
        assert_eq!(seen[1].1, format!("/v1/chunks/{HASH}"));
        assert_eq!(seen[1].3, vec![7u8; 1024]);
        assert!(!seen.iter().any(|(_, _, auth, _)| auth.contains(&view)));
    }

    #[tokio::test]
    async fn with_run_host_names_takes_a_view_token_only_on_its_sandboxs_name() {
        let (storage_url, seen) = fake_storage().await;
        let proxy = proxy().await;
        proxy.check_hosts(crate::run_hosts::tests::check());
        proxy.open("run-hosts-view-1", "ws-1", &storage_url);
        crate::run_hosts::bind("run-hosts-view-1", "viewlabelmine000");
        let view =
            view_of(proxy.renewed("run-hosts-view-1", &token("ws-1", json!({ "*": ["list"] }))));
        let get = |reached: Option<&str>| {
            let mut request = reqwest::Client::new()
                .get(format!("{}/v1/tree", proxy.local_url()))
                .bearer_auth(&view);
            if let Some(reached) = reached {
                request = request.header(crate::run_hosts::DEFAULT_HEADER, reached);
            }
            async move { request.send().await.unwrap().status().as_u16() }
        };
        assert_eq!(
            get(Some("viewlabelmine000.view.run.otterflo.example")).await,
            200
        );
        assert_eq!(
            get(Some("viewlabeltheirs0.view.run.otterflo.example")).await,
            403
        );
        assert_eq!(get(Some("view.run.otterflo.example")).await, 403);
        assert_eq!(get(None).await, 403);
        assert_eq!(seen.lock().unwrap().len(), 1);
        crate::run_hosts::forget("run-hosts-view-1");
    }

    #[tokio::test]
    async fn refuses_without_a_good_view_token_and_once_the_run_ends_or_is_refused() {
        let (storage_url, seen) = fake_storage().await;
        let proxy = proxy().await;
        proxy.open("run-1", "ws-1", &storage_url);
        let view = view_of(proxy.renewed("run-1", &token("ws-1", json!({ "*": ["list"] }))));
        let http = reqwest::Client::new();
        let get = |token: Option<String>, path: &str| {
            let request = http.get(format!("{}{path}", proxy.local_url()));
            let request = match token {
                Some(token) => request.bearer_auth(token),
                None => request,
            };
            async move { request.send().await.unwrap().status().as_u16() }
        };
        assert_eq!(get(Some(view.clone()), "/v1/tree").await, 200);
        assert_eq!(get(None, "/v1/tree").await, 401);
        assert_eq!(get(Some("ofp_model_token".into()), "/v1/tree").await, 401);
        // A route the view doesn't use is 404 whatever the token.
        assert_eq!(get(Some(view.clone()), "/v1/feed").await, 404);
        assert_eq!(get(None, "/internal/v1/tree").await, 404);
        // A storage token in the sandbox would not work here either.
        let storage = storage_token("ws-1", json!({ "*": ["list"] }), 2_000_000_000);
        assert_eq!(get(Some(storage), "/v1/tree").await, 401);

        // Another runner's (or a forged) token for the same run: refused.
        let other = Signer::new()
            .view_token("run-1", &token("ws-1", json!({})).token)
            .unwrap();
        assert_eq!(get(Some(other), "/v1/tree").await, 401);

        // The API refused: requests get 401 until a new storage token comes.
        proxy.refused("run-1");
        assert_eq!(get(Some(view.clone()), "/v1/tree").await, 401);
        let again = view_of(proxy.renewed("run-1", &token("ws-1", json!({ "*": ["list"] }))));
        assert_eq!(get(Some(view.clone()), "/v1/tree").await, 200);
        // The run ended: none of its view tokens work.
        proxy.close("run-1");
        assert_eq!(get(Some(again), "/v1/tree").await, 401);
        assert_eq!(
            proxy.renewed("run-1", &token("ws-1", json!({}))),
            Renewed::Refused("The run has ended.".into())
        );
        assert_eq!(seen.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn a_view_token_for_another_workspace_is_refused() {
        let (storage_url, _) = fake_storage().await;
        let proxy = proxy().await;
        proxy.open("run-1", "ws-1", &storage_url);
        proxy.renewed("run-1", &token("ws-1", json!({})));
        let elsewhere = proxy
            .inner
            .signer
            .view_token("run-1", &token("ws-2", json!({})).token);
        let status = reqwest::Client::new()
            .get(format!("{}/v1/tree", proxy.local_url()))
            .bearer_auth(elsewhere.unwrap())
            .send()
            .await
            .unwrap()
            .status();
        assert_eq!(status, 401);
    }

    struct TokenApi {
        answer: Mutex<Result<StorageToken, ApiError>>,
    }

    #[async_trait]
    impl Api for TokenApi {
        async fn context(&self, _run_id: &str) -> Result<RunContext, ApiError> {
            unreachable!()
        }
        async fn storage_token(&self, _run_id: &str) -> Result<StorageToken, ApiError> {
            self.answer.lock().unwrap().clone()
        }
        async fn expire_approval(
            &self,
            _run_id: &str,
            _approval_id: &str,
        ) -> Result<crate::api::ExpiredApproval, ApiError> {
            unreachable!()
        }
    }

    #[tokio::test]
    async fn renews_from_the_api_and_drops_the_runs_access_when_the_api_refuses() {
        let (storage_url, _) = fake_storage().await;
        let proxy = proxy().await;
        proxy.open("run-1", "ws-1", &storage_url);
        let api = TokenApi {
            answer: Mutex::new(Ok(token("ws-1", json!({ "r-mkt": ["list", "read"] })))),
        };
        let view = view_of(proxy.renew(&api, "run-1").await);
        assert_eq!(
            payload(&view).unwrap()["roots"],
            json!({ "r-mkt": ["list", "read"] })
        );
        // Out of reach: the last storage token stands.
        *api.answer.lock().unwrap() = Err(ApiError {
            status: 0,
            message: "The API can't be reached.".into(),
        });
        assert!(matches!(
            proxy.renew(&api, "run-1").await,
            Renewed::Unreachable(_)
        ));
        let status = |token: String| {
            let url = format!("{}/v1/tree", proxy.local_url());
            async move {
                reqwest::Client::new()
                    .get(url)
                    .bearer_auth(token)
                    .send()
                    .await
                    .unwrap()
                    .status()
            }
        };
        assert_eq!(status(view.clone()).await, 200);
        // Refused: the run's access ends.
        *api.answer.lock().unwrap() = Err(ApiError {
            status: 403,
            message: "Alex Morgan can no longer reach /Marketing.".into(),
        });
        assert_eq!(
            proxy.renew(&api, "run-1").await,
            Renewed::Refused("Alex Morgan can no longer reach /Marketing.".into())
        );
        assert_eq!(status(view).await, 401);
    }

    #[test]
    fn reads_where_sandboxes_reach_it() {
        let vars = |pairs: &'static [(&'static str, &'static str)]| {
            move |name: &str| {
                pairs
                    .iter()
                    .find(|(key, _)| *key == name)
                    .map(|(_, value)| value.to_string())
            }
        };
        let docker = Reach::Docker {
            model_proxy_url: "http://models.otterflo.internal:4310",
        };
        let options = StorageProxyOptions::from_vars(&vars(&[]), "0.0.0.0", docker)
            .unwrap()
            .unwrap();
        assert_eq!(options.port, DEFAULT_PORT);
        assert_eq!(options.host, "0.0.0.0");
        assert_eq!(options.public_url, "http://models.otterflo.internal:4312");
        assert_eq!(
            StorageProxyOptions::from_vars(
                &vars(&[("STORAGE_PROXY_PORT", "0")]),
                "0.0.0.0",
                docker
            ),
            Ok(None)
        );
        let e2b = StorageProxyOptions::from_vars(
            &vars(&[]),
            "0.0.0.0",
            Reach::E2b {
                public_url: Some("https://storage-proxy.otterflo.example/"),
            },
        )
        .unwrap()
        .unwrap();
        assert_eq!(e2b.public_url, "https://storage-proxy.otterflo.example");
        assert!(
            StorageProxyOptions::from_vars(&vars(&[]), "0.0.0.0", Reach::E2b { public_url: None })
                .unwrap_err()
                .starts_with("STORAGE_PROXY_PUBLIC_URL")
        );
        assert!(
            StorageProxyOptions::from_vars(
                &vars(&[("STORAGE_PROXY_PORT", "x")]),
                "0.0.0.0",
                docker
            )
            .is_err()
        );
    }
}
