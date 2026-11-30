//! A fake of the API's routes the commands call, on 127.0.0.1: device codes and their token,
//! `/v1/runner/me` (who the token is, and logout), `/health` and the runner release with its
//! downloads.

use axum::Router;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use serde_json::{Value, json};
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const RUNNER_ID: &str = "8c1e6a52-0d4e-4f55-9a7e-2b1c3d4e5f60";
const DEVICE_CODE: &str = "ofdc_0123456789012345678901234567890123456789012";

/// The answer to one poll of the token route.
#[derive(Clone, Debug)]
pub enum Grant {
    Pending,
    SlowDown,
    Denied,
    Expired,
    /// `503`.
    Failing,
    /// `429`.
    RateLimited,
    /// Approved as `server` or `workspace`.
    Approved(&'static str),
}

#[derive(Default)]
struct Fake {
    grants: VecDeque<Grant>,
    asked: Value,
    asked_at: Option<Instant>,
    polls: Vec<Instant>,
    expires_in: Option<u64>,
    no_codes: bool,
    release: Option<Value>,
    assets: HashMap<String, Vec<u8>>,
    downloads: usize,
    health: Option<u16>,
    /// Removed: its token is refused from then on.
    revoked: bool,
    me_calls: usize,
    removed: usize,
    /// The runner `/v1/runner/me` describes.
    kind: Option<String>,
}

pub struct FakeApi {
    pub url: String,
    pub token: String,
    state: Arc<Mutex<Fake>>,
}

async fn device_codes(
    State((fake, url)): State<(Arc<Mutex<Fake>>, String)>,
    body: axum::Json<Value>,
) -> Response {
    let mut fake = fake.lock().unwrap();
    if fake.no_codes {
        return StatusCode::NOT_FOUND.into_response();
    }
    fake.asked = body.0;
    fake.asked_at = Some(Instant::now());
    fake.polls.clear();
    axum::Json(json!({
        "deviceCode": DEVICE_CODE,
        "userCode": "WDJBMJHT",
        "verificationUri": format!("{url}/runner"),
        "verificationUriComplete": format!("{url}/runner?code=WDJB-MJHT"),
        "expiresIn": fake.expires_in.unwrap_or(600),
        "interval": 5,
    }))
    .into_response()
}

fn refused(code: &str) -> Response {
    (
        StatusCode::BAD_REQUEST,
        axum::Json(json!({ "error": { "code": code, "message": code } })),
    )
        .into_response()
}

async fn token_route(
    State((fake, _)): State<(Arc<Mutex<Fake>>, String)>,
    body: axum::Json<Value>,
) -> Response {
    let mut fake = fake.lock().unwrap();
    if body.0["deviceCode"] != DEVICE_CODE {
        return refused("invalid_grant");
    }
    fake.polls.push(Instant::now());
    match fake.grants.pop_front().unwrap_or(Grant::Pending) {
        Grant::Pending => refused("authorization_pending"),
        Grant::SlowDown => refused("slow_down"),
        Grant::Denied => refused("access_denied"),
        Grant::Expired => refused("expired_token"),
        Grant::Failing => StatusCode::SERVICE_UNAVAILABLE.into_response(),
        Grant::RateLimited => StatusCode::TOO_MANY_REQUESTS.into_response(),
        Grant::Approved(kind) => axum::Json(json!({
            "token": token(),
            "runner": {
                "id": RUNNER_ID,
                "name": fake.asked["name"],
                "kind": kind,
                "workspaceId": "4d3c2b1a-0000-4000-8000-000000000001",
                "workspace": { "id": "4d3c2b1a-0000-4000-8000-000000000001", "name": "Acme" },
            },
        }))
        .into_response(),
    }
}

fn authorized(fake: &Fake, headers: &HeaderMap) -> bool {
    let bearer = format!("Bearer {}", token());
    !fake.revoked
        && headers.get("authorization").and_then(|v| v.to_str().ok()) == Some(bearer.as_str())
}

async fn me(State((fake, _)): State<(Arc<Mutex<Fake>>, String)>, headers: HeaderMap) -> Response {
    let mut fake = fake.lock().unwrap();
    fake.me_calls += 1;
    if !authorized(&fake, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    axum::Json(json!({
        "runner": {
            "id": RUNNER_ID,
            "name": "acme-build",
            "kind": fake.kind.as_deref().unwrap_or("workspace"),
            "workspaceId": "4d3c2b1a-0000-4000-8000-000000000001",
            "workspace": { "id": "4d3c2b1a-0000-4000-8000-000000000001", "name": "Acme" },
            "person": null,
            "version": "0.0.1",
        },
    }))
    .into_response()
}

async fn remove_me(
    State((fake, _)): State<(Arc<Mutex<Fake>>, String)>,
    headers: HeaderMap,
) -> Response {
    let mut fake = fake.lock().unwrap();
    if !authorized(&fake, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    fake.removed += 1;
    fake.revoked = true;
    StatusCode::NO_CONTENT.into_response()
}

async fn health(State((fake, _)): State<(Arc<Mutex<Fake>>, String)>) -> Response {
    let status = fake.lock().unwrap().health.unwrap_or(200);
    (
        StatusCode::from_u16(status).unwrap(),
        axum::Json(json!({ "status": "ok" })),
    )
        .into_response()
}

async fn release(State((fake, _)): State<(Arc<Mutex<Fake>>, String)>) -> Response {
    match fake.lock().unwrap().release.clone() {
        Some(release) => axum::Json(release).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn asset(
    State((fake, _)): State<(Arc<Mutex<Fake>>, String)>,
    Path(name): Path<String>,
) -> Response {
    let mut fake = fake.lock().unwrap();
    fake.downloads += 1;
    match fake.assets.get(&name) {
        Some(bytes) => bytes.clone().into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

/// The token the fake API approves and takes.
pub fn token() -> String {
    format!("ofrn_{}", "T0ken".repeat(8) + "abc")
}

impl FakeApi {
    pub async fn start() -> FakeApi {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let state = Arc::new(Mutex::new(Fake::default()));
        let app = Router::new()
            .route("/v1/runner/device-codes", post(device_codes))
            .route("/v1/runner/device-codes/token", post(token_route))
            .route("/v1/runner/me", get(me).delete(remove_me))
            .route("/v1/runner/release", get(release))
            .route("/health", get(health))
            .route("/assets/{name}", get(asset))
            .with_state((state.clone(), url.clone()));
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        FakeApi {
            url,
            token: token(),
            state,
        }
    }

    pub fn grant(&self, grants: Vec<Grant>) {
        self.state.lock().unwrap().grants = grants.into();
    }

    pub fn expires_in(&self, seconds: u64) {
        self.state.lock().unwrap().expires_in = Some(seconds);
    }

    pub fn no_codes(&self) {
        self.state.lock().unwrap().no_codes = true;
    }

    pub fn asked(&self) -> Value {
        self.state.lock().unwrap().asked.clone()
    }

    /// The time before each poll: from the code, then from the poll before.
    pub fn poll_gaps(&self) -> Vec<Duration> {
        let fake = self.state.lock().unwrap();
        let mut last = fake.asked_at.unwrap_or_else(Instant::now);
        fake.polls
            .iter()
            .map(|at| {
                let gap = at.duration_since(last);
                last = *at;
                gap
            })
            .collect()
    }

    pub fn set_release(&self, release: Option<Value>) {
        self.state.lock().unwrap().release = release;
    }

    /// Serves `bytes` at `/assets/<name>` and says where.
    pub fn serve_asset(&self, name: &str, bytes: Vec<u8>) -> String {
        self.state.lock().unwrap().assets.insert(name.into(), bytes);
        format!("{}/assets/{name}", self.url)
    }

    pub fn downloads(&self) -> usize {
        self.state.lock().unwrap().downloads
    }

    pub fn set_health(&self, status: u16) {
        self.state.lock().unwrap().health = Some(status);
    }

    /// The runner was removed elsewhere: its token is refused.
    pub fn revoke(&self) {
        self.state.lock().unwrap().revoked = true;
    }

    /// What `/v1/runner/me` says the runner is: `workspace` (the default), `server` or `mac`.
    pub fn set_kind(&self, kind: &str) {
        self.state.lock().unwrap().kind = Some(kind.to_string());
    }

    pub fn me_calls(&self) -> usize {
        self.state.lock().unwrap().me_calls
    }

    /// `DELETE /v1/runner/me` calls that removed it.
    pub fn removed(&self) -> usize {
        self.state.lock().unwrap().removed
    }
}
