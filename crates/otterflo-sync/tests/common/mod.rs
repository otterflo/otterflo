//! Integration tests run against the dev stack (`make up`), through nginx: each test signs up a
//! new person with a new workspace and two team folders, and mints storage tokens with a
//! workspace API key, as the demo does. Without the stack, the tests say so and pass.
//!
//! `OTTERFLO_API_URL` and `OTTERFLO_WEB_URL` point them elsewhere.

#![allow(dead_code)]

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use otterflo_sync::{ApiCredentials, Credentials, Engine, EngineConfig};
use reqwest::header::{COOKIE, ORIGIN, SET_COOKIE};
use serde_json::{Value, json};

pub const DEFAULT_API: &str = "http://api.otterflo.localhost:4300";
pub const DEFAULT_WEB: &str = "http://app.otterflo.localhost:4300";

/// A new person's workspace.
pub struct Account {
    pub api: String,
    pub web: String,
    pub cookie: String,
    pub workspace_id: String,
    pub api_key: String,
    /// The team folders' root ids.
    pub marketing: String,
    pub finance: String,
}

/// Skips the test (returns) when the dev stack isn't running.
macro_rules! account_or_skip {
    ($test:expr) => {
        match common::account($test).await {
            Some(account) => account,
            None => return,
        }
    };
}

/// One person per test binary, signed up once: each test makes its own workspace. Signing up
/// many people at once can exhaust the API's database pool (its session hook takes a second
/// connection inside the sign-up's transaction), so the tests don't.
static PERSON: tokio::sync::OnceCell<Option<(String, String, String)>> =
    tokio::sync::OnceCell::const_new();
/// Setup calls to the API at once.
static SETUP: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(3);

async fn sign_up(test: &str) -> Option<(String, String, String)> {
    let api = std::env::var("OTTERFLO_API_URL").unwrap_or_else(|_| DEFAULT_API.into());
    let web = std::env::var("OTTERFLO_WEB_URL").unwrap_or_else(|_| DEFAULT_WEB.into());
    let http = client();
    let healthy = http
        .get(format!("{api}/health"))
        .timeout(Duration::from_secs(3))
        .send()
        .await
        .is_ok_and(|r| r.status().is_success());
    if !healthy {
        eprintln!("skipping {test}: the dev stack isn't running at {api} (make up)");
        return None;
    }
    let email = format!("sync-test-{}@example.com", uuid::Uuid::new_v4().simple());
    let response = http
        .post(format!("{api}/api/auth/sign-up/email"))
        .header(ORIGIN, &web)
        .json(&json!({ "name": "Alex Morgan", "email": email, "password": "correct-horse-battery-staple" }))
        .send()
        .await
        .expect("sign up");
    assert!(
        response.status().is_success(),
        "sign up: {}",
        response.status()
    );
    let cookie = response
        .headers()
        .get_all(SET_COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .find(|v| v.contains("session_token="))
        .and_then(|v| v.split(';').next())
        .expect("a session cookie")
        .to_string();
    Some((api, web, cookie))
}

pub async fn account(test: &str) -> Option<Account> {
    let (api, web, cookie) = PERSON.get_or_init(|| sign_up(test)).await.clone()?;
    let _setup = SETUP.acquire().await.unwrap();
    let mut account = Account {
        api,
        web,
        cookie,
        workspace_id: String::new(),
        api_key: String::new(),
        marketing: String::new(),
        finance: String::new(),
    };
    let workspace = account
        .api_post("/v1/workspaces", json!({ "name": "Acme" }))
        .await;
    account.workspace_id = workspace["id"].as_str().unwrap().to_string();
    let ws = account.workspace_id.clone();
    let marketing = account
        .api_post(
            &format!("/v1/workspaces/{ws}/teams"),
            json!({ "name": "Marketing", "color": "indigo" }),
        )
        .await;
    account.marketing = marketing["rootId"].as_str().unwrap().to_string();
    let finance = account
        .api_post(
            &format!("/v1/workspaces/{ws}/teams"),
            json!({ "name": "Finance", "color": "saffron" }),
        )
        .await;
    account.finance = finance["rootId"].as_str().unwrap().to_string();
    let key = account
        .api_post(
            &format!("/v1/workspaces/{ws}/api-keys"),
            json!({ "name": "Sync tests" }),
        )
        .await;
    account.api_key = key["key"].as_str().unwrap().to_string();
    Some(account)
}

impl Account {
    /// The product API with the session cookie.
    pub async fn api_post(&self, path: &str, body: Value) -> Value {
        let response = client()
            .post(format!("{}{path}", self.api))
            .header(ORIGIN, &self.web)
            .header(COOKIE, &self.cookie)
            .json(&body)
            .send()
            .await
            .expect("the API answers");
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        assert!(status.is_success(), "POST {path}: {status} {text}");
        serde_json::from_str(&text).unwrap_or(Value::Null)
    }

    pub fn credentials(&self) -> Arc<ApiCredentials> {
        Arc::new(ApiCredentials::new(
            &self.api,
            &self.workspace_id,
            &self.api_key,
        ))
    }

    pub fn config(&self, state_dir: &Path, device: &str) -> EngineConfig {
        EngineConfig {
            workspace_id: self.workspace_id.clone(),
            state_dir: state_dir.to_string_lossy().into_owned(),
            temp_dir: None,
            device_name: Some(device.to_string()),
            cache_max_bytes: None,
            display_name: Some("Acme".into()),
        }
    }

    pub fn engine(&self, state_dir: &Path, device: &str) -> Arc<Engine> {
        Engine::open(self.config(state_dir, device), self.credentials()).expect("open the engine")
    }

    pub fn engine_with(
        &self,
        state_dir: &Path,
        device: &str,
        credentials: Arc<dyn Credentials>,
    ) -> Arc<Engine> {
        Engine::open(self.config(state_dir, device), credentials).expect("open the engine")
    }

    /// A desktop session token (`ofd_…`), by the desktop sign-in's grant and token
    /// (`contracts/desktop.md`, "Signing in"), or `None` while the API doesn't have them yet.
    pub async fn desktop_token(&self, device: &str) -> Option<String> {
        use base64::Engine as _;
        let verifier = format!(
            "{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        );
        let digest = aws_lc_rs::digest::digest(&aws_lc_rs::digest::SHA256, verifier.as_bytes());
        let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(digest.as_ref());
        let http = client();
        let grant = http
            .post(format!("{}/v1/desktop/grants", self.api))
            .header(ORIGIN, &self.web)
            .header(COOKIE, &self.cookie)
            .json(&json!({ "challenge": challenge, "device": device }))
            .send()
            .await
            .ok()?;
        if !grant.status().is_success() {
            eprintln!(
                "note: no desktop sign-in yet (grants answered {})",
                grant.status()
            );
            return None;
        }
        let code = grant.json::<Value>().await.ok()?["code"]
            .as_str()?
            .to_string();
        let token = http
            .post(format!("{}/v1/desktop/token", self.api))
            .header("user-agent", "Otterflo/0.0.1 (macOS; tests)")
            .json(&json!({ "code": code, "verifier": verifier }))
            .send()
            .await
            .ok()?;
        if !token.status().is_success() {
            eprintln!(
                "note: no desktop sign-in yet (token answered {})",
                token.status()
            );
            return None;
        }
        Some(
            token.json::<Value>().await.ok()?["token"]
                .as_str()?
                .to_string(),
        )
    }

    /// The storage service straight, as another writer (the web app, say).
    pub async fn storage(&self) -> Storage {
        let token = self
            .credentials()
            .storage_token(otterflo_sync::TokenRequest {
                agent: None,
                device: None,
            })
            .await
            .expect("a storage token");
        Storage {
            http: client(),
            url: token.storage_url,
            token: token.token,
        }
    }
}

/// Another writer, on the storage API.
pub struct Storage {
    http: reqwest::Client,
    url: String,
    token: String,
}

impl Storage {
    async fn call(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<Vec<u8>>,
    ) -> (u16, Vec<u8>) {
        let mut request = self
            .http
            .request(method, format!("{}{path}", self.url))
            .bearer_auth(&self.token);
        if let Some(body) = body {
            request = request
                .header("content-type", "application/octet-stream")
                .body(body);
        }
        let response = request.send().await.expect("storage answers");
        let status = response.status().as_u16();
        (status, response.bytes().await.unwrap().to_vec())
    }

    async fn json(&self, method: reqwest::Method, path: &str, body: Value) -> (u16, Value) {
        let response = self
            .http
            .request(method, format!("{}{path}", self.url))
            .bearer_auth(&self.token)
            .json(&body)
            .send()
            .await
            .expect("storage answers");
        let status = response.status().as_u16();
        (status, response.json().await.unwrap_or(Value::Null))
    }

    /// Creates a file; returns its node.
    pub async fn upload(&self, parent: &str, name: &str, data: &[u8]) -> Value {
        let (status, body) = self
            .call(
                reqwest::Method::POST,
                &format!("/v1/files?parentId={parent}&name={}", enc(name)),
                Some(data.to_vec()),
            )
            .await;
        assert_eq!(
            status,
            201,
            "upload {name}: {}",
            String::from_utf8_lossy(&body)
        );
        serde_json::from_slice::<Value>(&body).unwrap()["node"].clone()
    }

    /// Saves new content; returns the status (409 on a stale base).
    pub async fn save(&self, node: &str, base: u64, data: &[u8]) -> u16 {
        self.call(
            reqwest::Method::PUT,
            &format!("/v1/nodes/{node}/content?baseVersion={base}"),
            Some(data.to_vec()),
        )
        .await
        .0
    }

    pub async fn read(&self, node: &str) -> Vec<u8> {
        let (status, body) = self
            .call(
                reqwest::Method::GET,
                &format!("/v1/nodes/{node}/content"),
                None,
            )
            .await;
        assert_eq!(status, 200, "read {node}");
        body
    }

    pub async fn resolve(&self, path: &str) -> Option<Value> {
        let (status, body) = self
            .call(
                reqwest::Method::GET,
                &format!("/v1/resolve?path={}", enc(path)),
                None,
            )
            .await;
        (status == 200).then(|| serde_json::from_slice(&body).unwrap())
    }

    pub async fn rename(&self, node: &str, name: &str) {
        let (status, body) = self
            .json(
                reqwest::Method::PATCH,
                &format!("/v1/nodes/{node}"),
                json!({ "name": name }),
            )
            .await;
        assert_eq!(status, 200, "rename: {body}");
    }

    pub async fn delete(&self, node: &str) {
        let (status, _) = self
            .call(reqwest::Method::DELETE, &format!("/v1/nodes/{node}"), None)
            .await;
        assert_eq!(status, 204, "delete {node}");
    }

    /// Brings back what a delete took; returns its node.
    pub async fn undelete(&self, node: &str) -> Value {
        let (status, body) = self
            .call(
                reqwest::Method::POST,
                &format!("/v1/nodes/{node}/undelete"),
                None,
            )
            .await;
        let text = String::from_utf8_lossy(&body);
        assert_eq!(status, 201, "undelete {node}: {text}");
        serde_json::from_slice(&body).unwrap()
    }

    pub async fn create_folder(&self, parent: &str, name: &str) -> Value {
        let (status, body) = self
            .json(
                reqwest::Method::POST,
                "/v1/nodes",
                json!({ "parentId": parent, "name": name, "kind": "folder" }),
            )
            .await;
        assert_eq!(status, 201, "create folder: {body}");
        body
    }

    pub async fn versions(&self, node: &str) -> Vec<Value> {
        let (_, body) = self
            .json(
                reqwest::Method::GET,
                &format!("/v1/nodes/{node}/versions"),
                Value::Null,
            )
            .await;
        body["versions"].as_array().cloned().unwrap_or_default()
    }
}

fn enc(value: &str) -> String {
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

/// An HTTP client that gives up instead of hanging (the dev stack's services restart while
/// people work on them).
pub fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(60))
        .build()
        .unwrap()
}

/// A new folder for one test, in the workspace's `target/tmp`.
pub fn temp_dir(name: &str) -> PathBuf {
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR"))
        .join("otterflo-sync")
        .join(format!("{name}-{}", uuid::Uuid::new_v4().simple()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// Deterministic bytes that don't compress or repeat.
pub fn random_bytes(seed: u64, len: usize) -> Vec<u8> {
    let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    let mut out = Vec::with_capacity(len + 8);
    while out.len() < len {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        out.extend_from_slice(&state.to_le_bytes());
    }
    out.truncate(len);
    out
}

/// Waits up to `seconds` for `check` to hold.
pub async fn eventually<F, Fut>(seconds: u64, mut check: F) -> bool
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = bool>,
{
    let deadline = tokio::time::Instant::now() + Duration::from_secs(seconds);
    while tokio::time::Instant::now() < deadline {
        if check().await {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    false
}
