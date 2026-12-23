//! Sandboxes as E2B microVMs (Firecracker), for the hosted cloud: contracts/agent-runs.md, "E2B
//! sandboxes". E2B has no Rust SDK, so the runner speaks E2B's two HTTP APIs itself:
//!
//! - the platform API (`E2B_API_URL`, `X-API-Key`): making, listing, pausing, resuming and
//!   removing sandboxes, and checking templates;
//! - each sandbox's envd (`https://49983-<id>.<domain>`, `X-Access-Token`): processes over the
//!   Connect protocol (JSON, server streaming over HTTP/1.1), and files over plain HTTP.
//!
//! A sandbox's network is set when it is made: the runner's public addresses only
//! (`MODEL_PROXY_PUBLIC_URL`, `SANDBOX_MCP_PUBLIC_URL`), the internet, or nothing.

use crate::docker::{DEFAULT_MAX_OUTPUT_BYTES, SANDBOX_LABEL};
use crate::sandbox::{
    CreateOptions, ErrorCode, ExecOptions, ExecResult, ProviderCapabilities, Sandbox, SandboxError,
    SandboxFile, SandboxNetwork, SandboxProcess, SandboxProvider, SandboxTerminal, TerminalControl,
};
use crate::text::from_sandbox;
use async_trait::async_trait;
use base64::Engine;
use bytes::{Buf, Bytes, BytesMut};
use futures::{Stream, StreamExt};
use reqwest::{Method, StatusCode};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tokio::io::AsyncReadExt;
use tokio::sync::{mpsc, oneshot};
use tokio_util::sync::CancellationToken;

pub const DEFAULT_API_URL: &str = "https://api.e2b.app";
pub const DEFAULT_DOMAIN: &str = "e2b.app";
/// The port envd answers on in every sandbox.
pub const ENVD_PORT: u16 = 49983;
/// Metadata with the folder commands run in, so `connect` finds it again.
pub const WORKDIR_KEY: &str = "dev.otterflo.sandbox.workdir";
/// Metadata with the sandbox's network: `none`, `internal` or `egress`.
pub const NETWORK_KEY: &str = "dev.otterflo.sandbox.network";
const CREATED_KEY: &str = "dev.otterflo.sandbox.created";
/// A sandbox's own label for the run-token proxies' names (`run_hosts.rs`), when they are on.
pub const HOST_LABEL_KEY: &str = "dev.otterflo.sandbox.host-label";
const TIMEOUT_EXIT_CODE: i64 = 124;
/// Output chunks of a process waiting to be read. Past that, reading pauses.
const PROCESS_BUFFER: usize = 64;
/// The most one `SendInput` carries.
const STDIN_CHUNK: usize = 64 * 1024;
/// The most one archive of `write_files` holds.
const UPLOAD_BATCH_BYTES: usize = 64 * 1024 * 1024;
/// Connect's envelope flag for the stream's last message.
const END_STREAM: u8 = 0x02;
/// envd sends a keepalive this often (seconds) on a process's stream, so idle streams stay up.
const KEEPALIVE_SECONDS: &str = "50";
/// Tries of a platform call answered `429` or a retryable `5xx`.
const ATTEMPTS: u32 = 6;
/// How long a kept sandbox's paused snapshot stays, once its time is up: E2B's least.
const KEPT_RETENTION_SECONDS: u64 = 3600;
/// What E2B's template build adds at its end, which no template step can undo: its own user,
/// `user`, with passwordless sudo and no password (so `su user` needs none), and a world-writable
/// /usr/local, where root's commands look first. The agent's user could become root through
/// either. The runner closes both as root when it makes a sandbox, before any agent runs.
const HARDEN: &str = "passwd -l user >/dev/null 2>&1; rm -f /etc/sudoers.d/user; if [ -f /etc/sudoers ]; then sed -i '/^user[[:space:]]/d' /etc/sudoers; fi; chmod -R go-w /usr/local; exit 0";
/// envd's answer for a snapshot taken while it did not answer: resume without memory.
const GUEST_UNRESPONSIVE: &str = "sandbox_snapshot_guest_agent_unresponsive";

// --- Settings ----------------------------------------------------------------------------------

/// What sets a person's cloud machine apart when it is made (`E2bProvider::create_machine`).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MachineCreate {
    /// Hosts it reaches on `internal` beside the runner's public ones: Anthropic's.
    pub hosts: Vec<String>,
    /// How long E2B keeps it paused and unused before removing it.
    pub paused_retention_seconds: u64,
}

/// The runner's public addresses, as E2B sandboxes reach them (TLS on port 443).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PublicUrls {
    /// The model proxy, which agents get as their model's base URL.
    pub model_proxy: String,
    /// The MCP gateway's `/mcp`.
    pub mcp: String,
    /// The git proxy, when sandboxes check repos out.
    pub git_proxy: Option<String>,
    /// The storage proxy, for the workspace view (`WORKSPACE_VIEW=fuse`).
    pub storage_proxy: Option<String>,
    /// The registry proxy, so internal sandboxes install packages (contracts/agent-runs.md,
    /// "Registry proxy").
    pub registry_proxy: Option<String>,
}

impl PublicUrls {
    /// The run-token proxies' hosts, which each sandbox reaches on a name of its own with
    /// `RUN_HOST_NAMES=on` (`run_hosts.rs`): the model proxy's (its `/mcp` too), the git proxy's
    /// and the storage proxy's. Not the registry proxy's: it takes no run's token for a run's data.
    pub fn run_token_hosts(&self) -> Vec<String> {
        let mut hosts: Vec<String> = Vec::new();
        for url in std::iter::once(&self.model_proxy)
            .chain(self.git_proxy.iter())
            .chain(self.storage_proxy.iter())
        {
            if let Some(host) = reqwest::Url::parse(url)
                .ok()
                .and_then(|u| u.host_str().map(str::to_lowercase))
                && !hosts.contains(&host)
            {
                hosts.push(host);
            }
        }
        hosts
    }

    /// The hosts an `internal` sandbox may reach, without repeats.
    pub fn hosts(&self) -> Vec<String> {
        let mut hosts: Vec<String> = Vec::new();
        for url in std::iter::once(&self.model_proxy)
            .chain(std::iter::once(&self.mcp))
            .chain(self.git_proxy.iter())
            .chain(self.storage_proxy.iter())
            .chain(self.registry_proxy.iter())
        {
            if let Some(host) = reqwest::Url::parse(url)
                .ok()
                .and_then(|u| u.host_str().map(str::to_lowercase))
                && !hosts.contains(&host)
            {
                hosts.push(host);
            }
        }
        hosts
    }
}

/// How the runner reaches E2B. No Debug of the key: it is a secret.
#[derive(Clone)]
pub struct E2bSettings {
    pub api_url: String,
    /// Where envd answers when E2B's answer names no domain.
    pub domain: String,
    /// Every envd call goes here instead, with E2B's sandbox headers (tests).
    pub sandbox_url: Option<String>,
    pub api_key: String,
    /// A running sandbox's time to live, renewed every third of it while the runner holds it.
    pub timeout_seconds: u64,
    /// The longest time to live E2B takes: the plan's limit.
    pub max_timeout_seconds: u64,
    /// How long E2B keeps a paused sandbox nobody resumes.
    pub paused_retention_seconds: u64,
    pub public: Option<PublicUrls>,
    /// Addresses to pin hosts to, before DNS (tests).
    pub addresses: BTreeMap<String, String>,
    /// Output kept per stream for each exec.
    pub max_output_bytes: usize,
    /// `RUN_HOST_NAMES=on`: each sandbox reaches the run-token proxies on names of its own
    /// (`run_hosts.rs`), and the MCP server through the model proxy's `/mcp`.
    pub run_hosts: bool,
}

impl std::fmt::Debug for E2bSettings {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("E2bSettings")
            .field("api_url", &self.api_url)
            .field("domain", &self.domain)
            .field("api_key", &"<set>")
            .field("timeout_seconds", &self.timeout_seconds)
            .field("public", &self.public)
            .finish_non_exhaustive()
    }
}

fn http_url(value: &str) -> Option<String> {
    let url = reqwest::Url::parse(value).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| value.trim_end_matches('/').to_string())
}

/// An `https` URL on port 443, which E2B's network rules can match by name.
fn public_https(value: &str) -> Option<String> {
    let url = reqwest::Url::parse(value).ok()?;
    let host = url.host_str()?;
    (url.scheme() == "https" && url.port().is_none() && !host.is_empty())
        .then(|| value.trim_end_matches('/').to_string())
}

impl E2bSettings {
    /// Settings with E2B's defaults and this key.
    pub fn new(api_key: impl Into<String>) -> E2bSettings {
        E2bSettings {
            api_url: DEFAULT_API_URL.into(),
            domain: DEFAULT_DOMAIN.into(),
            sandbox_url: None,
            api_key: api_key.into(),
            timeout_seconds: 900,
            max_timeout_seconds: 3600,
            paused_retention_seconds: 604_800,
            public: None,
            addresses: BTreeMap::new(),
            max_output_bytes: DEFAULT_MAX_OUTPUT_BYTES,
            run_hosts: false,
        }
    }

    /// Reads the settings for `SANDBOX_PROVIDER=e2b` (apps/runner/README.md, "E2B"). Problems go
    /// in `problems`, never with the key's value. None when something required is missing.
    pub fn from_vars(
        var: &dyn Fn(&str) -> Option<String>,
        problems: &mut Vec<String>,
    ) -> Option<E2bSettings> {
        let api_key = var("E2B_API_KEY");
        if api_key.is_none() {
            problems.push(
                "E2B_API_KEY: set it to the E2B team's API key, with SANDBOX_PROVIDER=e2b".into(),
            );
        }
        let mut public = |name: &str, example: &str, required: bool| match var(name) {
            None => {
                if required {
                    problems.push(format!(
                        "{name}: set it to the address E2B sandboxes reach, over HTTPS on port 443, such as {example}"
                    ));
                }
                None
            }
            Some(value) => {
                let url = public_https(&value);
                if url.is_none() {
                    problems.push(format!(
                        "{name}: must be an https URL on port 443, such as {example}"
                    ));
                }
                url
            }
        };
        let model_proxy = public(
            "MODEL_PROXY_PUBLIC_URL",
            "https://models.otterflo.example",
            true,
        );
        let mcp = public(
            "SANDBOX_MCP_PUBLIC_URL",
            "https://mcp.otterflo.example/mcp",
            true,
        );
        let git_proxy = public(
            "GIT_PROXY_PUBLIC_URL",
            "https://git.otterflo.example",
            false,
        );
        // Required with WORKSPACE_VIEW=fuse, which the runner's settings check.
        let storage_proxy = public(
            "STORAGE_PROXY_PUBLIC_URL",
            "https://storage-proxy.otterflo.example",
            false,
        );
        // TLS in front of the registry proxy, passing the connection on as it is.
        let registry_proxy = public(
            "REGISTRY_PROXY_PUBLIC_URL",
            "https://registry-proxy.otterflo.example",
            false,
        );
        let mut seconds = |name: &str, fallback: u64, least: u64, most: u64| match var(name)
            .map(|v| v.parse::<u64>())
        {
            None => fallback,
            Some(Ok(n)) if (least..=most).contains(&n) => n,
            Some(_) => {
                problems.push(format!(
                    "{name}: must be a whole number of seconds from {least} to {most}"
                ));
                fallback
            }
        };
        let timeout_seconds = seconds("E2B_SANDBOX_TIMEOUT_SECONDS", 900, 60, 86_400);
        let max_timeout_seconds = seconds("E2B_MAX_TIMEOUT_SECONDS", 3600, 60, 86_400);
        let paused_retention_seconds =
            seconds("E2B_PAUSED_RETENTION_SECONDS", 604_800, 3600, 3_153_600_000);
        if max_timeout_seconds < timeout_seconds {
            problems.push(
                "E2B_MAX_TIMEOUT_SECONDS: must be at least E2B_SANDBOX_TIMEOUT_SECONDS".into(),
            );
        }
        let api_url = match var("E2B_API_URL") {
            None => Some(DEFAULT_API_URL.to_string()),
            Some(value) => {
                let url = http_url(&value);
                if url.is_none() {
                    problems.push("E2B_API_URL: must be an http(s) URL".into());
                }
                url
            }
        };
        let domain = var("E2B_DOMAIN").unwrap_or_else(|| DEFAULT_DOMAIN.into());
        if !domain
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ".-".contains(c))
        {
            problems.push("E2B_DOMAIN: must be a domain name, such as e2b.app".into());
        }
        let sandbox_url = var("E2B_SANDBOX_URL").and_then(|value| {
            let url = http_url(&value);
            if url.is_none() {
                problems.push("E2B_SANDBOX_URL: must be an http(s) URL".into());
            }
            url
        });
        let run_hosts = match crate::run_hosts::from_vars(var, Vec::new()) {
            Ok(settings) => settings.on,
            Err(problem) => {
                problems.push(problem);
                false
            }
        };
        Some(E2bSettings {
            run_hosts,
            api_url: api_url?,
            domain,
            sandbox_url,
            api_key: api_key?,
            timeout_seconds,
            max_timeout_seconds,
            paused_retention_seconds,
            public: Some(PublicUrls {
                model_proxy: model_proxy?,
                mcp: mcp?,
                git_proxy,
                storage_proxy,
                registry_proxy,
            }),
            addresses: BTreeMap::new(),
            max_output_bytes: DEFAULT_MAX_OUTPUT_BYTES,
        })
    }

    /// How often a held sandbox's time to live is renewed.
    fn renew_every(&self) -> Duration {
        Duration::from_secs((self.timeout_seconds / 3).max(1))
    }
}

// --- The platform API --------------------------------------------------------------------------

fn unreachable_error(what: &str, error: reqwest::Error) -> SandboxError {
    SandboxError::new(
        ErrorCode::DockerUnavailable,
        format!("E2B can't be reached ({what}): {}", error.without_url()),
    )
}

/// E2B's error body: `{ code, message, error_code }`.
#[derive(Deserialize, Default)]
struct ErrorBody {
    #[serde(default)]
    message: String,
    #[serde(default)]
    error_code: Option<String>,
}

/// One answer of the platform API.
pub(crate) struct Answer {
    status: StatusCode,
    headers: reqwest::header::HeaderMap,
    body: Bytes,
}

impl Answer {
    /// The HTTP status, for callers outside this module.
    pub(crate) fn status_code(&self) -> u16 {
        self.status.as_u16()
    }

    pub(crate) fn ok(&self) -> bool {
        self.status.is_success()
    }

    fn error_body(&self) -> ErrorBody {
        serde_json::from_slice(&self.body).unwrap_or_else(|_| ErrorBody {
            message: String::from_utf8_lossy(&self.body)
                .trim()
                .chars()
                .take(300)
                .collect(),
            error_code: None,
        })
    }

    fn error_code(&self) -> Option<String> {
        self.error_body().error_code
    }

    /// The answer as an error: `NotFound` for 404, else a provider error with its status.
    pub(crate) fn error(&self, what: &str) -> SandboxError {
        let body = self.error_body();
        let code = match self.status.as_u16() {
            404 => ErrorCode::NotFound,
            400 | 409 | 422 => ErrorCode::Invalid,
            _ => ErrorCode::DockerError,
        };
        let said = if body.message.is_empty() {
            String::new()
        } else {
            format!(": {}", body.message)
        };
        SandboxError::new(
            code,
            format!("E2B answered {} to {what}{said}", self.status.as_u16()),
        )
        .status(self.status.as_u16())
    }

    pub(crate) fn json<T: DeserializeOwned>(&self, what: &str) -> Result<T, SandboxError> {
        serde_json::from_slice(&self.body).map_err(|error| {
            SandboxError::new(
                ErrorCode::DockerError,
                format!("E2B's answer to {what} could not be read: {error}"),
            )
        })
    }
}

/// A platform call.
pub(crate) struct Call<'a> {
    method: Method,
    path: String,
    query: Vec<(&'a str, String)>,
    body: Option<Value>,
    idempotency_key: Option<String>,
    /// Tried again on a `5xx` or when E2B can't be reached: safe to repeat.
    retry: bool,
    /// For messages: what the call does.
    what: &'a str,
}

impl<'a> Call<'a> {
    pub(crate) fn new(method: Method, path: impl Into<String>, what: &'a str) -> Call<'a> {
        let retry = method == Method::GET || method == Method::DELETE || method == Method::PUT;
        Call {
            method,
            path: path.into(),
            query: Vec::new(),
            body: None,
            idempotency_key: None,
            retry,
            what,
        }
    }

    pub(crate) fn body(mut self, body: Value) -> Self {
        self.body = Some(body);
        self
    }

    pub(crate) fn query(mut self, key: &'a str, value: impl Into<String>) -> Self {
        self.query.push((key, value.into()));
        self
    }

    fn retry(mut self) -> Self {
        self.retry = true;
        self
    }
}

#[derive(Clone)]
pub(crate) struct Api {
    http: reqwest::Client,
    url: String,
    key: Arc<str>,
    /// How many `429`s it was answered, for the spike's numbers.
    limited: Arc<std::sync::atomic::AtomicU64>,
}

/// How long to wait before trying a call again: its `Retry-After` (at most 10 s), else a backoff.
fn wait_before(headers: &reqwest::header::HeaderMap, attempt: u32) -> Duration {
    headers
        .get(reqwest::header::RETRY_AFTER)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().parse::<u64>().ok())
        .map(|seconds| Duration::from_secs(seconds.min(10)))
        .unwrap_or_else(|| Duration::from_millis(250 * 2u64.pow(attempt.min(5))))
}

impl Api {
    /// A client for the platform API at `url`.
    pub(crate) fn new(url: &str, key: &str) -> anyhow::Result<Api> {
        Ok(Api {
            http: reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(15))
                .build()?,
            url: url.trim_end_matches('/').to_string(),
            key: Arc::from(key),
            limited: Arc::default(),
        })
    }

    pub(crate) async fn send(&self, call: Call<'_>) -> Result<Answer, SandboxError> {
        let mut attempt = 0;
        loop {
            attempt += 1;
            let url = with_query(&format!("{}{}", self.url, call.path), &call.query);
            let mut request = self
                .http
                .request(call.method.clone(), url)
                .header("X-API-Key", &*self.key)
                .timeout(Duration::from_secs(60));
            if let Some(key) = &call.idempotency_key {
                request = request.header("Idempotency-Key", key);
            }
            if let Some(body) = &call.body {
                request = request.json(body);
            }
            let answer = match request.send().await {
                Ok(response) => {
                    let status = response.status();
                    let headers = response.headers().clone();
                    let body = response.bytes().await.unwrap_or_default();
                    Answer {
                        status,
                        headers,
                        body,
                    }
                }
                Err(error) if call.retry && attempt < ATTEMPTS => {
                    tracing::debug!("E2B: {} failed, trying again: {error}", call.what);
                    tokio::time::sleep(wait_before(&Default::default(), attempt)).await;
                    continue;
                }
                Err(error) => return Err(unreachable_error(call.what, error)),
            };
            let should_retry = answer
                .headers
                .get("Should-Retry")
                .and_then(|v| v.to_str().ok())
                .map(|v| v.eq_ignore_ascii_case("true"));
            if answer.status.as_u16() == 429 {
                self.limited.fetch_add(1, Ordering::Relaxed);
            }
            let again = match answer.status.as_u16() {
                429 => should_retry != Some(false),
                500 | 502 | 503 | 504 => should_retry.unwrap_or(call.retry),
                _ => false,
            };
            if again && attempt < ATTEMPTS {
                tracing::debug!(
                    "E2B: {} answered {}, trying again",
                    call.what,
                    answer.status.as_u16()
                );
                tokio::time::sleep(wait_before(&answer.headers, attempt)).await;
                continue;
            }
            if let Some(metric) = limit_metric(answer.status.as_u16(), &answer.error_body().message)
            {
                tracing::warn!(
                    "E2B: {} still answered 429 after the retries: {} {metric}",
                    call.what,
                    answer.error_body().message
                );
            }
            return Ok(answer);
        }
    }

    async fn info(&self, id: &str) -> Result<Option<SandboxInfo>, SandboxError> {
        let what = "a sandbox's details";
        let answer = self
            .send(Call::new(Method::GET, format!("/sandboxes/{id}"), what))
            .await?;
        match answer.status.as_u16() {
            200 => Ok(Some(answer.json(what)?)),
            404 => Ok(None),
            _ => Err(answer.error(what)),
        }
    }

    async fn set_timeout(&self, id: &str, seconds: u64) -> Result<(), SandboxError> {
        let what = "a sandbox's time to live";
        let answer = self
            .send(
                Call::new(Method::POST, format!("/sandboxes/{id}/timeout"), what)
                    .body(json!({ "timeout": seconds }))
                    .retry(),
            )
            .await?;
        if answer.ok() {
            Ok(())
        } else {
            Err(answer.error(what))
        }
    }

    /// Removes a sandbox. False: it wasn't there.
    async fn kill(&self, id: &str) -> Result<bool, SandboxError> {
        let what = "removing a sandbox";
        let answer = self
            .send(Call::new(Method::DELETE, format!("/sandboxes/{id}"), what))
            .await?;
        match answer.status.as_u16() {
            200..=299 => Ok(true),
            404 => Ok(false),
            _ => Err(answer.error(what)),
        }
    }
}

/// What `POST /v2/sandboxes` and `connect` answer.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SandboxCreated {
    #[serde(rename = "sandboxID")]
    sandbox_id: String,
    #[serde(default)]
    envd_access_token: Option<String>,
    /// What a private sandbox's URLs take (`allowPublicTraffic: false`).
    #[serde(default)]
    traffic_access_token: Option<String>,
    #[serde(default)]
    domain: Option<String>,
}

/// A sandbox as `GET /sandboxes/:id` and `GET /v2/sandboxes` show it.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SandboxInfo {
    #[serde(rename = "sandboxID")]
    pub sandbox_id: String,
    #[serde(rename = "templateID", default)]
    pub template_id: String,
    /// `running` or `paused`.
    #[serde(default)]
    pub state: String,
    #[serde(default)]
    pub metadata: Option<BTreeMap<String, String>>,
    /// When its time to live runs out.
    #[serde(default)]
    pub end_at: Option<String>,
    #[serde(default)]
    pub started_at: Option<String>,
}

impl SandboxInfo {
    fn label(&self, key: &str) -> Option<&str> {
        self.metadata.as_ref()?.get(key).map(String::as_str)
    }

    fn end_ms(&self) -> Option<i64> {
        chrono::DateTime::parse_from_rfc3339(self.end_at.as_deref()?)
            .ok()
            .map(|t| t.timestamp_millis())
    }
}

// --- envd: processes and files inside a sandbox -----------------------------------------------

#[derive(Clone)]
struct Envd {
    http: reqwest::Client,
    base: String,
    sandbox_id: String,
    /// envd's access token: every sandbox the runner uses has one (`no_access_token`).
    token: Arc<str>,
    traffic: Option<Arc<str>>,
}

/// `Authorization` for envd: the user a command or file belongs to.
fn basic(user: &str) -> String {
    format!(
        "Basic {}",
        base64::engine::general_purpose::STANDARD.encode(format!("{user}:"))
    )
}

/// A Connect envelope: a flag byte, the length, the JSON message.
fn envelope(message: &Value) -> Vec<u8> {
    let json = serde_json::to_vec(message).unwrap_or_default();
    let mut out = Vec::with_capacity(json.len() + 5);
    out.push(0);
    out.extend_from_slice(&(json.len() as u32).to_be_bytes());
    out.extend_from_slice(&json);
    out
}

fn decode_b64(text: &str) -> Bytes {
    use base64::engine::general_purpose::{STANDARD, URL_SAFE};
    STANDARD
        .decode(text)
        .or_else(|_| URL_SAFE.decode(text))
        .map(Bytes::from)
        .unwrap_or_default()
}

/// A Connect error, from an end-of-stream message or a unary call's body.
#[derive(Deserialize, Default)]
struct ConnectError {
    #[serde(default)]
    code: String,
    #[serde(default)]
    message: String,
}

impl ConnectError {
    fn into_error(self, what: &str) -> SandboxError {
        let code = match self.code.as_str() {
            "not_found" => ErrorCode::NotFound,
            "invalid_argument" | "failed_precondition" => ErrorCode::Invalid,
            "unavailable" => ErrorCode::DockerUnavailable,
            _ => ErrorCode::DockerError,
        };
        let detail = if self.message.is_empty() {
            self.code
        } else {
            self.message
        };
        SandboxError::new(code, format!("The sandbox refused {what}: {detail}"))
    }
}

#[derive(Deserialize)]
struct EndStream {
    #[serde(default)]
    error: Option<ConnectError>,
}

#[derive(Deserialize)]
struct StartResponse {
    #[serde(default)]
    event: Option<ProcessEventJson>,
}

#[derive(Deserialize, Default)]
struct ProcessEventJson {
    #[serde(default)]
    start: Option<StartJson>,
    #[serde(default)]
    data: Option<DataJson>,
    #[serde(default)]
    end: Option<EndJson>,
}

#[derive(Deserialize)]
struct StartJson {
    #[serde(default)]
    pid: u32,
}

#[derive(Deserialize, Default)]
struct DataJson {
    #[serde(default)]
    stdout: Option<String>,
    #[serde(default)]
    stderr: Option<String>,
    #[serde(default)]
    pty: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct EndJson {
    /// Proto3 JSON leaves a zero out.
    #[serde(default)]
    exit_code: i64,
    #[serde(default)]
    exited: bool,
    #[serde(default)]
    error: Option<String>,
}

#[derive(Debug, PartialEq)]
enum Event {
    Start(u32),
    Stdout(Bytes),
    Stderr(Bytes),
    End {
        exit_code: i64,
        error: Option<String>,
    },
    Other,
}

type ByteStream = Pin<Box<dyn Stream<Item = reqwest::Result<Bytes>> + Send>>;

/// A process's events, read from its Connect stream.
struct Events {
    body: ByteStream,
    buffer: BytesMut,
    done: bool,
}

impl Events {
    fn new(body: ByteStream) -> Events {
        Events {
            body,
            buffer: BytesMut::new(),
            done: false,
        }
    }

    /// The next event. None once the stream ended cleanly.
    async fn next(&mut self) -> Option<Result<Event, SandboxError>> {
        loop {
            if self.done {
                return None;
            }
            if self.buffer.len() >= 5 {
                let length = u32::from_be_bytes([
                    self.buffer[1],
                    self.buffer[2],
                    self.buffer[3],
                    self.buffer[4],
                ]) as usize;
                if self.buffer.len() >= 5 + length {
                    let flags = self.buffer[0];
                    self.buffer.advance(5);
                    let message = self.buffer.split_to(length);
                    if flags & END_STREAM != 0 {
                        self.done = true;
                        let end: EndStream =
                            serde_json::from_slice(&message).unwrap_or(EndStream { error: None });
                        return end.error.map(|error| Err(error.into_error("the command")));
                    }
                    return Some(Ok(parse_event(&message)));
                }
            }
            match self.body.next().await {
                Some(Ok(chunk)) => self.buffer.extend_from_slice(&chunk),
                Some(Err(error)) => {
                    self.done = true;
                    return Some(Err(SandboxError::new(
                        ErrorCode::DockerError,
                        format!(
                            "The sandbox stopped answering while a command ran: {}",
                            error.without_url()
                        ),
                    )));
                }
                None => {
                    self.done = true;
                    return Some(Err(SandboxError::new(
                        ErrorCode::DockerError,
                        "The sandbox stopped answering while a command ran.",
                    )));
                }
            }
        }
    }
}

fn parse_event(message: &[u8]) -> Event {
    let Ok(StartResponse { event: Some(event) }) = serde_json::from_slice::<StartResponse>(message)
    else {
        return Event::Other;
    };
    if let Some(start) = event.start {
        return Event::Start(start.pid);
    }
    if let Some(data) = event.data {
        if let Some(out) = data.stdout.or(data.pty) {
            return Event::Stdout(decode_b64(&out));
        }
        if let Some(err) = data.stderr {
            return Event::Stderr(decode_b64(&err));
        }
        return Event::Other;
    }
    if let Some(end) = event.end {
        return Event::End {
            exit_code: if end.exited || end.error.is_none() {
                end.exit_code
            } else {
                -1
            },
            error: end.error,
        };
    }
    Event::Other
}

impl Envd {
    fn request(&self, method: Method, path: &str, user: Option<&str>) -> reqwest::RequestBuilder {
        let mut request = self
            .http
            .request(method, format!("{}{path}", self.base))
            .header("E2b-Sandbox-Id", &self.sandbox_id)
            .header("E2b-Sandbox-Port", ENVD_PORT.to_string());
        request = request.header("X-Access-Token", &*self.token);
        if let Some(traffic) = &self.traffic {
            request = request.header("e2b-traffic-access-token", &**traffic);
        }
        if let Some(user) = user {
            request = request.header(reqwest::header::AUTHORIZATION, basic(user));
        }
        request
    }

    /// A refused envd request as an error. E2B's proxy answers `502` for a sandbox that is gone
    /// or paused.
    async fn refused(response: reqwest::Response, what: &str) -> SandboxError {
        let status = response.status().as_u16();
        let text = response.text().await.unwrap_or_default();
        if let Ok(error) = serde_json::from_str::<ConnectError>(&text)
            && !error.code.is_empty()
        {
            return error.into_error(what).status(status);
        }
        let said: String = text.trim().chars().take(300).collect();
        let code = match status {
            404 => ErrorCode::NotFound,
            400 => ErrorCode::Invalid,
            _ => ErrorCode::DockerError,
        };
        SandboxError::new(
            code,
            format!("The sandbox answered {status} to {what}: {said}"),
        )
        .status(status)
    }

    /// Starts a process and returns its stream of events.
    async fn start(
        &self,
        user: Option<&str>,
        command: &[String],
        cwd: &str,
        env: &BTreeMap<String, String>,
        stdin: bool,
        deadline: Option<Duration>,
    ) -> Result<Events, SandboxError> {
        let body = json!({
            "process": {
                "cmd": command[0],
                "args": &command[1..],
                "envs": env,
                "cwd": cwd,
            },
            "stdin": stdin,
        });
        let mut request = self
            .request(Method::POST, "/process.Process/Start", user)
            .header(reqwest::header::CONTENT_TYPE, "application/connect+json")
            .header("Connect-Protocol-Version", "1")
            .header("Keepalive-Ping-Interval", KEEPALIVE_SECONDS)
            .body(envelope(&body));
        if let Some(deadline) = deadline {
            request = request.header("Connect-Timeout-Ms", deadline.as_millis().to_string());
        }
        let response = request
            .send()
            .await
            .map_err(|error| unreachable_error("starting a command", error))?;
        if !response.status().is_success() {
            return Err(Self::refused(response, "starting a command").await);
        }
        Ok(Events::new(Box::pin(response.bytes_stream())))
    }

    /// A unary Connect call, such as `process.Process/SendInput`.
    async fn unary(&self, method: &str, body: Value, what: &str) -> Result<(), SandboxError> {
        let response = self
            .request(Method::POST, &format!("/{method}"), None)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .header("Connect-Protocol-Version", "1")
            .timeout(Duration::from_secs(60))
            .json(&body)
            .send()
            .await
            .map_err(|error| unreachable_error(what, error))?;
        if response.status().is_success() {
            Ok(())
        } else {
            Err(Self::refused(response, what).await)
        }
    }

    async fn send_input(&self, pid: u32, data: &[u8]) -> Result<(), SandboxError> {
        let stdin = base64::engine::general_purpose::STANDARD.encode(data);
        self.unary(
            "process.Process/SendInput",
            json!({ "process": { "pid": pid }, "input": { "stdin": stdin } }),
            "a command's input",
        )
        .await
    }

    /// Starts a process in a pseudo-terminal of `cols` by `rows` (a cloud machine's sign-in).
    async fn start_terminal(
        &self,
        user: &str,
        command: &[String],
        cwd: &str,
        env: &BTreeMap<String, String>,
        size: (u32, u32),
    ) -> Result<Events, SandboxError> {
        let body = json!({
            "process": { "cmd": command[0], "args": &command[1..], "envs": env, "cwd": cwd },
            "pty": { "size": { "cols": size.0, "rows": size.1 } },
            "stdin": true,
        });
        let response = self
            .request(Method::POST, "/process.Process/Start", Some(user))
            .header(reqwest::header::CONTENT_TYPE, "application/connect+json")
            .header("Connect-Protocol-Version", "1")
            .header("Keepalive-Ping-Interval", KEEPALIVE_SECONDS)
            .body(envelope(&body))
            .send()
            .await
            .map_err(|error| unreachable_error("starting a terminal", error))?;
        if !response.status().is_success() {
            return Err(Self::refused(response, "starting a terminal").await);
        }
        Ok(Events::new(Box::pin(response.bytes_stream())))
    }

    async fn send_keys(&self, pid: u32, data: &[u8]) -> Result<(), SandboxError> {
        let pty = base64::engine::general_purpose::STANDARD.encode(data);
        self.unary(
            "process.Process/SendInput",
            json!({ "process": { "pid": pid }, "input": { "pty": pty } }),
            "a terminal's input",
        )
        .await
    }

    async fn resize(&self, pid: u32, cols: u32, rows: u32) -> Result<(), SandboxError> {
        self.unary(
            "process.Process/Update",
            json!({ "process": { "pid": pid }, "pty": { "size": { "cols": cols, "rows": rows } } }),
            "a terminal's size",
        )
        .await
    }

    async fn close_stdin(&self, pid: u32) -> Result<(), SandboxError> {
        self.unary(
            "process.Process/CloseStdin",
            json!({ "process": { "pid": pid } }),
            "closing a command's input",
        )
        .await
    }

    async fn kill(&self, pid: u32) -> Result<(), SandboxError> {
        self.unary(
            "process.Process/SendSignal",
            json!({ "process": { "pid": pid }, "signal": "SIGNAL_SIGKILL" }),
            "stopping a command",
        )
        .await
    }

    /// Writes a file, as `user`, making its folders.
    async fn upload(&self, path: &str, user: &str, content: Vec<u8>) -> Result<(), SandboxError> {
        let what = "a file upload";
        let response = self
            .request(Method::POST, &files_path(path, user), None)
            .header(reqwest::header::CONTENT_TYPE, "application/octet-stream")
            .timeout(Duration::from_secs(600))
            .body(content)
            .send()
            .await
            .map_err(|error| unreachable_error(what, error))?;
        if response.status().is_success() {
            Ok(())
        } else {
            Err(Self::refused(response, what).await)
        }
    }

    /// Reads a file as `user`, to at most `max_bytes` (`TooLarge` past that, without reading the
    /// rest). None when there is nothing there.
    async fn download(
        &self,
        path: &str,
        user: &str,
        max_bytes: u64,
    ) -> Result<Option<Vec<u8>>, SandboxError> {
        let what = "reading a file";
        let too_large = || {
            SandboxError::new(
                ErrorCode::TooLarge,
                format!("Larger than {}.", format_size(max_bytes)),
            )
        };
        let response = self
            .request(Method::GET, &files_path(path, user), None)
            .timeout(Duration::from_secs(600))
            .send()
            .await
            .map_err(|error| unreachable_error(what, error))?;
        match response.status().as_u16() {
            200 => {}
            404 => return Ok(None),
            _ => return Err(Self::refused(response, what).await),
        }
        if response.content_length().is_some_and(|n| n > max_bytes) {
            return Err(too_large());
        }
        let mut content = Vec::new();
        let mut body = response.bytes_stream();
        while let Some(chunk) = body.next().await {
            let chunk = chunk.map_err(|error| unreachable_error(what, error))?;
            if content.len() as u64 + chunk.len() as u64 > max_bytes {
                return Err(too_large());
            }
            content.extend_from_slice(&chunk);
        }
        Ok(Some(content))
    }
}

/// A URL with its query, each value URL-encoded.
fn with_query<S: AsRef<str>>(url: &str, query: &[(&str, S)]) -> String {
    if query.is_empty() {
        return url.to_string();
    }
    match reqwest::Url::parse_with_params(url, query.iter().map(|(k, v)| (*k, v.as_ref()))) {
        Ok(url) => url.to_string(),
        Err(_) => url.to_string(),
    }
}

/// envd's `/files` for a path, as a user.
fn files_path(path: &str, user: &str) -> String {
    let query = with_query("http://envd/files", &[("path", path), ("username", user)]);
    query.trim_start_matches("http://envd").to_string()
}

/// "100 MiB", "512 KiB": a size for messages.
fn format_size(bytes: u64) -> String {
    if bytes >= 1024 * 1024 {
        format!("{} MiB", (bytes as f64 / 1024.0 / 1024.0).round())
    } else {
        format!("{} KiB", (bytes as f64 / 1024.0).round())
    }
}

fn resolve(workdir: &str, path: &str) -> String {
    let joined = if path.starts_with('/') {
        path.to_string()
    } else {
        format!("{}/{path}", workdir.trim_end_matches('/'))
    };
    let mut parts: Vec<&str> = Vec::new();
    for part in joined.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    format!("/{}", parts.join("/"))
}

/// A tar archive of files at absolute paths, for unpacking at `/`.
fn tar_of(entries: &[(String, &[u8], u32, u64, u64)]) -> Result<Vec<u8>, SandboxError> {
    let mut builder = tar::Builder::new(Vec::new());
    for (path, content, mode, uid, gid) in entries {
        let mut header = tar::Header::new_gnu();
        header.set_size(content.len() as u64);
        header.set_mode(*mode);
        header.set_uid(*uid);
        header.set_gid(*gid);
        header.set_mtime(chrono::Utc::now().timestamp().max(0) as u64);
        header.set_entry_type(tar::EntryType::Regular);
        builder
            .append_data(&mut header, path.trim_start_matches('/'), *content)
            .map_err(|error| {
                SandboxError::new(
                    ErrorCode::Invalid,
                    format!("Could not pack {path}: {error}"),
                )
            })?;
    }
    builder.into_inner().map_err(|error| {
        SandboxError::new(
            ErrorCode::Invalid,
            format!("Could not pack the files: {error}"),
        )
    })
}

/// What an exec wrote, kept up to a limit per stream.
#[derive(Default)]
struct Collected {
    stdout: Vec<u8>,
    stderr: Vec<u8>,
    truncated: bool,
}

impl Collected {
    fn add(&mut self, stdout: bool, bytes: &[u8], max: usize) {
        let target = if stdout {
            &mut self.stdout
        } else {
            &mut self.stderr
        };
        let room = max.saturating_sub(target.len());
        if bytes.len() > room {
            self.truncated = true;
        }
        target.extend_from_slice(&bytes[..bytes.len().min(room)]);
    }
}

// --- The provider ------------------------------------------------------------------------------

/// Sandboxes on E2B, one per session or run, from the agents' templates.
pub struct E2bProvider {
    api: Api,
    envd_http: reqwest::Client,
    settings: Arc<E2bSettings>,
}

fn network_name(network: SandboxNetwork) -> &'static str {
    match network {
        SandboxNetwork::None => "none",
        SandboxNetwork::Internal => "internal",
        SandboxNetwork::Egress => "egress",
    }
}

fn template_missing(template: &str) -> SandboxError {
    SandboxError::new(
        ErrorCode::ImageMissing,
        format!(
            "The E2B template {template} is not in this E2B team. Build it with `otterflo-runner e2b-templates --build` (apps/runner/README.md, \"E2B\")."
        ),
    )
}

/// `k=v&k2=v2`, each part URL-encoded, as E2B's `metadata` filter takes it.
fn metadata_query(labels: &BTreeMap<String, String>) -> String {
    let encode = |s: &str| {
        reqwest::Url::parse_with_params("http://x/", &[("v", s)])
            .ok()
            .and_then(|u| u.query().map(|q| q.trim_start_matches("v=").to_string()))
            .unwrap_or_default()
    };
    labels
        .iter()
        .map(|(key, value)| format!("{}={}", encode(key), encode(value)))
        .collect::<Vec<_>>()
        .join("&")
}

impl E2bProvider {
    pub fn new(settings: E2bSettings) -> anyhow::Result<E2bProvider> {
        // No overall timeout on the client: a process's stream lasts as long as the process.
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .build()?;
        Ok(E2bProvider {
            api: Api {
                http: http.clone(),
                url: settings.api_url.trim_end_matches('/').to_string(),
                key: Arc::from(settings.api_key.as_str()),
                limited: Arc::default(),
            },
            envd_http: http,
            settings: Arc::new(settings),
        })
    }

    /// Where it talks to E2B, for messages.
    pub fn address(&self) -> String {
        format!("E2B at {}", self.api.url)
    }

    /// Whether E2B answers.
    pub async fn ping(&self) -> bool {
        self.api
            .send(Call::new(Method::GET, "/health", "a health check"))
            .await
            .is_ok_and(|answer| answer.ok())
    }

    /// Whether a template (`name` or `name:tag`) has a ready build in this E2B team.
    pub async fn has_template(&self, template: &str) -> Result<bool, SandboxError> {
        let (name, tag) = template.split_once(':').unwrap_or((template, "default"));
        if name.is_empty() {
            return Ok(false);
        }
        let what = "a template check";
        let encoded: String = reqwest::Url::parse("http://x/")
            .ok()
            .and_then(|mut u| {
                u.path_segments_mut().ok()?.push(name);
                Some(u.path().trim_start_matches('/').to_string())
            })
            .unwrap_or_default();
        let answer = self
            .api
            .send(Call::new(
                Method::GET,
                format!("/templates/aliases/{encoded}"),
                what,
            ))
            .await?;
        let template_id = match answer.status.as_u16() {
            200 => answer.json::<Value>(what)?["templateID"]
                .as_str()
                .unwrap_or_default()
                .to_string(),
            403 | 404 => return Ok(false),
            _ => return Err(answer.error(what)),
        };
        if template_id.is_empty() {
            return Ok(false);
        }
        let answer = self
            .api
            .send(
                Call::new(
                    Method::GET,
                    format!("/templates/{template_id}/tags/exists"),
                    what,
                )
                .query("tag", tag),
            )
            .await?;
        match answer.status.as_u16() {
            200 => Ok(answer.json::<Value>(what)?["exists"]
                .as_bool()
                .unwrap_or(false)),
            404 => Ok(false),
            _ => Err(answer.error(what)),
        }
    }

    /// This runner's sandboxes, running and paused, that carry every label given.
    pub async fn list(
        &self,
        labels: &BTreeMap<String, String>,
    ) -> Result<Vec<SandboxInfo>, SandboxError> {
        let mut filter = labels.clone();
        filter.insert(SANDBOX_LABEL.into(), "1".into());
        let what = "listing sandboxes";
        let mut found = Vec::new();
        let mut next: Option<String> = None;
        loop {
            let mut call = Call::new(Method::GET, "/v2/sandboxes", what)
                .query("metadata", metadata_query(&filter))
                .query("state", "running,paused")
                .query("limit", "100");
            if let Some(token) = &next {
                call = call.query("nextToken", token.clone());
            }
            let answer = self.api.send(call).await?;
            if !answer.ok() {
                return Err(answer.error(what));
            }
            let page: Vec<SandboxInfo> = answer.json(what)?;
            let more = answer
                .headers
                .get("X-Next-Token")
                .and_then(|v| v.to_str().ok())
                .filter(|v| !v.is_empty())
                .map(str::to_string);
            let empty = page.is_empty();
            // E2B filters by metadata already; this keeps a lax answer from removing others' sandboxes.
            found.extend(page.into_iter().filter(|sandbox| {
                filter
                    .iter()
                    .all(|(key, value)| sandbox.label(key) == Some(value.as_str()))
            }));
            match more {
                Some(token) if !empty && found.len() < 100_000 => next = Some(token),
                _ => break,
            }
        }
        Ok(found)
    }

    /// Removes the sandboxes that carry all of `labels`, except kept ones (their time to live
    /// is further off than a held sandbox's ever is). Returns how many it removed.
    pub async fn remove_where(
        &self,
        labels: &BTreeMap<String, String>,
    ) -> Result<usize, SandboxError> {
        self.remove(labels, |_| true).await
    }

    /// As `remove_where`, but sessions' sandboxes stay: those whose `dev.otterflo.session` is
    /// in `live` (contracts/agent-runs.md, "Sessions"). What a runner left behind when it stopped.
    pub async fn remove_left_behind(
        &self,
        labels: &BTreeMap<String, String>,
        live: &std::collections::HashSet<String>,
    ) -> Result<usize, SandboxError> {
        self.remove(labels, |sandbox| {
            sandbox
                .label(crate::sessions::SESSION_LABEL)
                .is_none_or(|session| !live.contains(session))
        })
        .await
    }

    async fn remove(
        &self,
        labels: &BTreeMap<String, String>,
        chosen: impl Fn(&SandboxInfo) -> bool,
    ) -> Result<usize, SandboxError> {
        if labels.is_empty() {
            return Err(SandboxError::new(
                ErrorCode::Invalid,
                "Name at least one label, so this never removes every sandbox.",
            ));
        }
        let kept_after = chrono::Utc::now().timestamp_millis()
            + (self.settings.timeout_seconds as i64 + 120) * 1000;
        let mut removed = 0;
        for sandbox in self.list(labels).await? {
            let kept =
                sandbox.state == "running" && sandbox.end_ms().is_some_and(|end| end > kept_after);
            if kept || !chosen(&sandbox) {
                continue;
            }
            if self.api.kill(&sandbox.sandbox_id).await.unwrap_or(false) {
                removed += 1;
            }
        }
        Ok(removed)
    }

    /// Removes one sandbox by id. False: it wasn't there.
    pub async fn kill(&self, id: &str) -> Result<bool, SandboxError> {
        self.api.kill(id).await
    }

    /// Keeps a running sandbox's disk, and its memory when `memory`, as a template of its own
    /// named `name`, for a dependency cache (contracts/agent-runs.md, "Dependency caches"): `POST
    /// /sandboxes/:id/snapshots`. Returns the snapshot's id, which `create` takes as a template.
    /// Without memory, sandboxes made from it boot from its disk. The sandbox keeps running.
    pub async fn snapshot(
        &self,
        sandbox_id: &str,
        name: &str,
        memory: bool,
    ) -> Result<String, SandboxError> {
        let what = "taking a snapshot";
        let mut call = Call::new(
            Method::POST,
            format!("/sandboxes/{sandbox_id}/snapshots"),
            what,
        )
        .body(json!({ "name": name, "memory": memory }))
        .retry();
        call.idempotency_key = Some(uuid::Uuid::new_v4().to_string());
        let answer = self.api.send(call).await?;
        match answer.status.as_u16() {
            200 | 201 => answer.json::<Value>(what)?["snapshotID"]
                .as_str()
                .filter(|id| !id.is_empty())
                .map(str::to_string)
                .ok_or_else(|| {
                    SandboxError::new(ErrorCode::DockerError, "E2B's snapshot answer has no id.")
                }),
            404 => Err(SandboxError::new(
                ErrorCode::NotFound,
                format!("The sandbox {sandbox_id} is gone."),
            )),
            _ => Err(answer.error(what)),
        }
    }

    /// Deletes a template by its name, id or snapshot id (`team/name:tag`), such as a dependency
    /// cache's snapshot. False: it wasn't there.
    pub async fn delete_template(&self, name: &str) -> Result<bool, SandboxError> {
        let what = "deleting a template";
        let bare = name.split(':').next().unwrap_or(name);
        let alias = bare.rsplit('/').next().unwrap_or(bare);
        if alias.is_empty() {
            return Ok(false);
        }
        let segment = |value: &str| {
            reqwest::Url::parse("http://x/")
                .ok()
                .and_then(|mut u| {
                    u.path_segments_mut().ok()?.push(value);
                    Some(u.path().trim_start_matches('/').to_string())
                })
                .unwrap_or_default()
        };
        // The alias gives the template's id; a name that is no alias is taken as the id.
        let answer = self
            .api
            .send(Call::new(
                Method::GET,
                format!("/templates/aliases/{}", segment(alias)),
                what,
            ))
            .await?;
        let id = match answer.status.as_u16() {
            200 => answer.json::<Value>(what)?["templateID"]
                .as_str()
                .unwrap_or(alias)
                .to_string(),
            403 | 404 => alias.to_string(),
            _ => return Err(answer.error(what)),
        };
        let answer = self
            .api
            .send(Call::new(
                Method::DELETE,
                format!("/templates/{}", segment(&id)),
                what,
            ))
            .await?;
        match answer.status.as_u16() {
            200 | 202 | 204 => Ok(true),
            404 => Ok(false),
            _ => Err(answer.error(what)),
        }
    }

    /// The addresses to pin an `internal` sandbox's hosts to. E2B routes by name, so any public
    /// address works; the runner uses the one DNS gives it.
    /// The runner's public hosts, then `extra` (a cloud machine's Anthropic hosts), each with a
    /// public IPv4 address to pin it to.
    pub async fn pins_with(&self, extra: &[String]) -> Result<Vec<(String, String)>, SandboxError> {
        let Some(public) = &self.settings.public else {
            return Err(SandboxError::new(
                ErrorCode::NoNetwork,
                "An internal E2B sandbox needs MODEL_PROXY_PUBLIC_URL and SANDBOX_MCP_PUBLIC_URL.",
            ));
        };
        let mut pins = Vec::new();
        let mut hosts = public.hosts();
        for host in extra {
            let host = host.to_lowercase();
            if !hosts.contains(&host) {
                hosts.push(host);
            }
        }
        for host in hosts {
            if let Some(address) = self.settings.addresses.get(&host) {
                pins.push((host, address.clone()));
                continue;
            }
            let found = tokio::net::lookup_host((host.as_str(), 443))
                .await
                .map(|addresses| addresses.map(|a| a.ip()).collect::<Vec<_>>())
                .unwrap_or_default();
            let Some(address) = found
                .iter()
                .find(|ip| ip.is_ipv4() && !crate::endpoints::is_private(**ip))
            else {
                return Err(SandboxError::new(
                    ErrorCode::NoNetwork,
                    format!(
                        "{host} has no public IPv4 address, so E2B sandboxes can't reach it. The runner's public addresses must be on the internet."
                    ),
                ));
            };
            pins.push((host, address.to_string()));
        }
        Ok(pins)
    }

    /// The pins with the run-token proxies' hosts under the sandbox's label (at their addresses),
    /// and the MCP server's left out: with run host names, sandboxes reach it through the model
    /// proxy's `/mcp`.
    fn labeled_pins(&self, pins: Vec<(String, String)>, label: &str) -> Vec<(String, String)> {
        let Some(public) = &self.settings.public else {
            return pins;
        };
        let labeled = public.run_token_hosts();
        let mcp = reqwest::Url::parse(&public.mcp)
            .ok()
            .and_then(|u| u.host_str().map(str::to_lowercase));
        pins.into_iter()
            .filter_map(|(host, address)| {
                if labeled.contains(&host) {
                    Some((crate::run_hosts::labeled_host(&host, label), address))
                } else if Some(&host) == mcp.as_ref() {
                    None
                } else {
                    Some((host, address))
                }
            })
            .collect()
    }

    fn envd(&self, created: &SandboxCreated) -> Envd {
        let sandbox_id = &created.sandbox_id;
        let base = self.settings.sandbox_url.clone().unwrap_or_else(|| {
            let domain = created
                .domain
                .as_deref()
                .filter(|d| !d.is_empty())
                .unwrap_or(&self.settings.domain);
            format!("https://{ENVD_PORT}-{sandbox_id}.{domain}")
        });
        Envd {
            http: self.envd_http.clone(),
            base: base.trim_end_matches('/').to_string(),
            sandbox_id: sandbox_id.clone(),
            token: Arc::from(created.envd_access_token.as_deref().unwrap_or_default()),
            traffic: created.traffic_access_token.as_deref().map(Arc::from),
        }
    }

    fn sandbox(
        &self,
        created: SandboxCreated,
        workdir: String,
        host_label: Option<String>,
    ) -> E2bSandbox {
        let envd = self.envd(&created);
        let sandbox = E2bSandbox {
            id: created.sandbox_id,
            workdir,
            envd,
            api: self.api.clone(),
            settings: self.settings.clone(),
            owner: std::sync::Mutex::new((0, 0)),
            stopped: AtomicBool::new(false),
            paused: AtomicBool::new(false),
            renew: CancellationToken::new(),
            running_since: std::sync::Mutex::new(std::time::Instant::now()),
            host_label,
        };
        sandbox.keep_alive();
        sandbox
    }
}

#[async_trait]
impl SandboxProvider for E2bProvider {
    async fn create(&self, options: CreateOptions) -> Result<Arc<dyn Sandbox>, SandboxError> {
        Ok(self.create_sandbox(options).await?)
    }

    /// Finds this runner's sandbox by id, resumes it if paused, and checks it answers. Only
    /// sandboxes with the sandbox label count.
    async fn connect(&self, id: &str) -> Result<Arc<dyn Sandbox>, SandboxError> {
        Ok(self.connect_sandbox(id).await?)
    }

    /// E2B pauses a sandbox with its memory: its processes go on where they were.
    fn capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities {
            pause: true,
            memory_snapshot: true,
        }
    }
}

impl E2bProvider {
    /// How many times E2B answered `429` (too many requests) so far.
    pub fn rate_limited(&self) -> u64 {
        self.api.limited.load(Ordering::Relaxed)
    }

    /// `create`, with the E2B sandbox itself.
    pub async fn create_sandbox(
        &self,
        options: CreateOptions,
    ) -> Result<Arc<E2bSandbox>, SandboxError> {
        self.create_with(options, None).await
    }

    /// A person's cloud machine (contracts/agent-runs.md, "A person's cloud machine"): as
    /// `create_sandbox`, with the machine's own settings.
    pub async fn create_machine(
        &self,
        options: CreateOptions,
        machine: &MachineCreate,
    ) -> Result<Arc<E2bSandbox>, SandboxError> {
        self.create_with(options, Some(machine)).await
    }

    async fn create_with(
        &self,
        options: CreateOptions,
        machine: Option<&MachineCreate>,
    ) -> Result<Arc<E2bSandbox>, SandboxError> {
        let template = options.image.trim().to_string();
        if template.is_empty() {
            return Err(SandboxError::new(
                ErrorCode::Invalid,
                "No E2B template was given.",
            ));
        }
        let network = options.network.unwrap_or(SandboxNetwork::Egress);
        let workdir = options
            .workdir
            .clone()
            .filter(|w| !w.is_empty())
            .unwrap_or_else(|| "/".into());
        let extra: &[String] = machine.map(|m| m.hosts.as_slice()).unwrap_or(&[]);
        // Run host names (`run_hosts.rs`): the sandbox's own label, its proxies' names labeled.
        let host_label = self.settings.run_hosts.then(crate::run_hosts::new_label);
        let pins = match network {
            SandboxNetwork::Internal => {
                let pins = self.pins_with(extra).await?;
                match &host_label {
                    Some(label) => self.labeled_pins(pins, label),
                    None => pins,
                }
            }
            _ => Vec::new(),
        };
        let mut metadata = options.labels.clone();
        if let Some(label) = &host_label {
            metadata.insert(HOST_LABEL_KEY.into(), label.clone());
        }
        metadata.insert(SANDBOX_LABEL.into(), "1".into());
        metadata.insert(WORKDIR_KEY.into(), workdir.clone());
        metadata.insert(NETWORK_KEY.into(), network_name(network).into());
        metadata.insert(CREATED_KEY.into(), chrono::Utc::now().to_rfc3339());
        // Its ports answer only with its traffic token; envd only with its access token.
        let mut net = json!({ "allowPublicTraffic": false });
        let internet = match network {
            SandboxNetwork::None => {
                net["dnsServers"] = json!([]);
                false
            }
            SandboxNetwork::Internal => {
                net["allowOut"] = json!(pins.iter().map(|(host, _)| host).collect::<Vec<_>>());
                net["denyOut"] = json!(["0.0.0.0/0"]);
                net["dnsServers"] = json!([]);
                false
            }
            SandboxNetwork::Egress => true,
        };
        // The template's own environment, which E2B gives its build steps only; the run's wins.
        // A dependency cache's snapshot has its agent template's, from `dep_cache::apply`.
        let mut env = crate::e2b_templates::env_of(&template);
        env.extend(options.env.clone());
        let mut body = json!({
            "templateID": template,
            // Deprecated at E2B, which now always secures envd; older self-hosted builds honor it.
            "secure": true,
            "timeout": self.settings.timeout_seconds,
            "autoPause": true,
            "pausedRetentionSeconds": self.settings.paused_retention_seconds,
            "metadata": metadata,
            "envVars": env,
            "network": net,
        });
        // Internal sandboxes reach their hosts through `allowOut` alone.
        if network != SandboxNetwork::Internal {
            body["allow_internet_access"] = json!(internet);
        }
        if let Some(limits) = options.limits {
            body["cpuCount"] = json!((limits.cpus.ceil() as u64).max(1));
            body["memoryMB"] = json!(limits.memory_mb.max(128));
        }
        // A machine: kept while paused for its retention, woken only by the runner, and its
        // loopback services off its URLs when its template's envd can (0.12.0 on).
        if let Some(machine) = machine {
            body["pausedRetentionSeconds"] = json!(machine.paused_retention_seconds);
            body["autoResume"] = json!({ "enabled": false });
            body["network"]["exposeLocalhostPorts"] = json!(false);
        }
        let what = "making a sandbox";
        let send = |body: Value| {
            let mut call = Call::new(Method::POST, "/v2/sandboxes", what).body(body);
            call.idempotency_key = Some(uuid::Uuid::new_v4().to_string());
            call.retry = true;
            self.api.send(call)
        };
        let mut answer = send(body.clone()).await?;
        if machine.is_some()
            && answer.status == StatusCode::BAD_REQUEST
            && answer.error_body().message.contains("exposeLocalhostPorts")
        {
            tracing::info!(
                "E2B: {template}'s envd can't keep loopback ports off its URLs yet; the machine is made without that"
            );
            body["network"]
                .as_object_mut()
                .map(|n| n.remove("exposeLocalhostPorts"));
            answer = send(body).await?;
        }
        let created: SandboxCreated = match answer.status.as_u16() {
            200 | 201 => answer.json(what)?,
            404 => return Err(template_missing(&template)),
            _ => return Err(answer.error(what)),
        };
        // Without its access token, anyone with the sandbox's address could run commands in it.
        if created
            .envd_access_token
            .as_deref()
            .is_none_or(|token| token.trim().is_empty())
        {
            let _ = self.api.kill(&created.sandbox_id).await;
            return Err(no_access_token());
        }
        let sandbox = self.sandbox(created, workdir, host_label);
        let ready = async {
            sandbox.harden().await?;
            if !pins.is_empty() {
                sandbox.pin_hosts(&pins).await?;
            }
            sandbox.prepare().await
        }
        .await;
        match ready {
            Ok(()) => Ok(Arc::new(sandbox)),
            Err(error) => {
                let _ = sandbox.stop().await;
                Err(error)
            }
        }
    }

    /// `connect`, with the E2B sandbox itself.
    pub async fn connect_sandbox(&self, id: &str) -> Result<Arc<E2bSandbox>, SandboxError> {
        let gone = || SandboxError::new(ErrorCode::NotFound, format!("The sandbox {id} is gone."));
        let Some(info) = self.api.info(id).await? else {
            return Err(gone());
        };
        if info.label(SANDBOX_LABEL) != Some("1") {
            return Err(gone());
        }
        let what = "resuming a sandbox";
        let mut memory = true;
        let mut tries = 0;
        let created: SandboxCreated = loop {
            tries += 1;
            let mut body = json!({ "timeout": self.settings.timeout_seconds });
            if !memory {
                body["memory"] = json!(false);
            }
            let answer = self
                .api
                .send(
                    Call::new(Method::POST, format!("/v2/sandboxes/{id}/connect"), what)
                        .body(body)
                        .retry(),
                )
                .await?;
            match answer.status.as_u16() {
                200 | 201 => break answer.json(what)?,
                404 => return Err(gone()),
                409 if memory && answer.error_code().as_deref() == Some(GUEST_UNRESPONSIVE) => {
                    tracing::warn!(
                        "E2B: the sandbox {id} was paused while it did not answer, so it resumes from its disk, without its processes"
                    );
                    memory = false;
                }
                // Pausing or resuming still: wait for it.
                409 if tries < 15 => tokio::time::sleep(Duration::from_secs(1)).await,
                _ => return Err(answer.error(what)),
            }
        };
        let workdir = info
            .label(WORKDIR_KEY)
            .filter(|w| !w.is_empty())
            .unwrap_or("/")
            .to_string();
        if created
            .envd_access_token
            .as_deref()
            .is_none_or(|token| token.trim().is_empty())
        {
            return Err(no_access_token());
        }
        let host_label = info
            .label(HOST_LABEL_KEY)
            .filter(|label| crate::run_hosts::plain_label(label))
            .map(str::to_string);
        let sandbox = self.sandbox(created, workdir, host_label);
        // Already running (a runner that started again): E2B counts its limit from its start. A
        // resumed one starts counting again.
        if info.state == "running"
            && let Some(started) = info
                .started_at
                .as_deref()
                .and_then(|at| chrono::DateTime::parse_from_rfc3339(at).ok())
        {
            let ran = (chrono::Utc::now().timestamp_millis() - started.timestamp_millis()).max(0);
            if let Some(since) =
                std::time::Instant::now().checked_sub(Duration::from_millis(ran as u64))
            {
                *sandbox.running_since.lock().unwrap() = since;
            }
        }
        sandbox.prepare().await?;
        Ok(Arc::new(sandbox))
    }
}

#[async_trait]
impl crate::records::Sandboxes for E2bProvider {
    async fn remove_where(&self, labels: &BTreeMap<String, String>) -> anyhow::Result<usize> {
        Ok(E2bProvider::remove_where(self, labels).await?)
    }

    async fn remove_left_behind(
        &self,
        labels: &BTreeMap<String, String>,
        live: &std::collections::HashSet<String>,
    ) -> anyhow::Result<usize> {
        Ok(E2bProvider::remove_left_behind(self, labels, live).await?)
    }
}

// --- One sandbox -------------------------------------------------------------------------------

pub struct E2bSandbox {
    id: String,
    workdir: String,
    envd: Envd,
    api: Api,
    settings: Arc<E2bSettings>,
    owner: std::sync::Mutex<(u64, u64)>,
    stopped: AtomicBool,
    paused: AtomicBool,
    /// Ends the renewals of its time to live.
    renew: CancellationToken,
    /// Since when it runs (made, or resumed): E2B ends it `max_timeout_seconds` later, whatever
    /// the runner renews.
    running_since: std::sync::Mutex<std::time::Instant>,
    /// Its label for the run-token proxies' names, with run host names on.
    host_label: Option<String>,
}

/// E2B answered without the sandbox's envd access token.
fn no_access_token() -> SandboxError {
    SandboxError::new(
        ErrorCode::Invalid,
        "E2B gave the sandbox no access token, so anyone with its address could reach it: the runner won't use it. Check the template's envd version (it must support secured access).",
    )
}

/// Fixed tokens in the runner's log lines that hosted Otterflo's alarms count (otterflo-cloud
/// deploy/infra/lib/monitoring.ts, LOG_SIGNALS, whose test pins the same strings). Reword a line
/// freely, but keep its token.
pub const METRIC_RATE_LIMITED: &str = "metric=e2b_rate_limited";
pub const METRIC_CONCURRENCY_LIMIT: &str = "metric=e2b_concurrency_limit";
/// On the line a run writes when E2B ended its sandbox at the plan's longest time (harness.rs).
pub const METRIC_TIME_LIMIT: &str = "metric=e2b_time_limit";

/// The token for an answer that is still `429` after the retries: E2B's refusal at the plan's
/// concurrent sandboxes, or any other rate limit. None for every other answer. **Unverified:**
/// E2B's exact words for the concurrent limit; any message that speaks of concurrent sandboxes
/// counts.
pub(crate) fn limit_metric(status: u16, message: &str) -> Option<&'static str> {
    if status != 429 {
        return None;
    }
    let message = message.to_ascii_lowercase();
    Some(if message.contains("concurrent") {
        METRIC_CONCURRENCY_LIMIT
    } else {
        METRIC_RATE_LIMITED
    })
}

/// A run's failure when E2B ended its sandbox at the plan's limit, such as "the cloud sandbox's
/// 1-hour limit".
pub fn time_limit_message(max_timeout_seconds: u64) -> String {
    let limit = match max_timeout_seconds {
        s if s >= 3600 && s % 3600 == 0 => format!("{}-hour", s / 3600),
        s if s >= 60 && s % 60 == 0 => format!("{}-minute", s / 60),
        s => format!("{s}-second"),
    };
    format!(
        "This run reached the cloud sandbox's {limit} limit, so the sandbox ended under it. Start the run again to carry on."
    )
}

/// How close to the limit an ended sandbox counts as ended by it: E2B's clock and the runner's
/// differ a little.
const LIMIT_SLACK: Duration = Duration::from_secs(30);

impl Drop for E2bSandbox {
    fn drop(&mut self) {
        self.renew.cancel();
    }
}

impl E2bSandbox {
    /// Renews the time to live while the runner holds the sandbox, so it never pauses under a run.
    fn keep_alive(&self) {
        let api = self.api.clone();
        let id = self.id.clone();
        let every = self.settings.renew_every();
        let seconds = self.settings.timeout_seconds;
        let stop = self.renew.clone();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = stop.cancelled() => return,
                    _ = tokio::time::sleep(every) => {}
                }
                match api.set_timeout(&id, seconds).await {
                    Ok(()) => {}
                    Err(error) if error.code == ErrorCode::NotFound => return,
                    Err(error) => {
                        tracing::warn!("E2B: could not renew the sandbox {id}: {}", error.message);
                    }
                }
            }
        });
    }

    fn assert_running(&self) -> Result<(), SandboxError> {
        if self.stopped.load(Ordering::SeqCst) {
            return Err(SandboxError::new(
                ErrorCode::Invalid,
                "The sandbox has stopped.",
            ));
        }
        if self.paused.load(Ordering::SeqCst) {
            return Err(SandboxError::new(
                ErrorCode::Invalid,
                "The sandbox is paused.",
            ));
        }
        Ok(())
    }

    /// Learns the sandbox user's ids and makes sure the workdir exists.
    async fn prepare(&self) -> Result<(), SandboxError> {
        let command = crate::sandbox::command(&[
            "sh",
            "-c",
            "id -u && id -g && mkdir -p -- \"$1\"",
            "sh",
            &self.workdir,
        ]);
        let result = self
            .run(
                None,
                &command,
                ExecOptions {
                    cwd: Some("/".into()),
                    ..Default::default()
                },
            )
            .await?;
        if result.exit_code != 0 {
            return Err(SandboxError::new(
                ErrorCode::DockerError,
                format!(
                    "The sandbox could not create its workdir {}: {}",
                    self.workdir,
                    result.stderr.trim()
                ),
            ));
        }
        let ids: Vec<u64> = result
            .stdout_text()
            .split_whitespace()
            .filter_map(|n| n.parse().ok())
            .collect();
        *self.owner.lock().unwrap() = (
            ids.first().copied().unwrap_or(0),
            ids.get(1).copied().unwrap_or(0),
        );
        Ok(())
    }

    /// Leaves the agent's user no way to become root (`HARDEN`).
    async fn harden(&self) -> Result<(), SandboxError> {
        let result = self
            .run(
                Some("root"),
                &crate::sandbox::command(&["/bin/sh", "-c", HARDEN]),
                ExecOptions {
                    cwd: Some("/".into()),
                    ..Default::default()
                },
            )
            .await?;
        if result.exit_code != 0 {
            return Err(SandboxError::new(
                ErrorCode::DockerError,
                format!(
                    "The sandbox could not be locked down (exit {}): {}",
                    result.exit_code,
                    result.stderr.trim()
                ),
            ));
        }
        Ok(())
    }

    /// Pins the hosts an internal sandbox reaches, and leaves it no DNS server to ask. Each host's
    /// line replaces its old one, so pinning again (a cloud machine's, every 10 minutes) adds none.
    pub async fn pin_hosts(&self, pins: &[(String, String)]) -> Result<(), SandboxError> {
        let mut command = crate::sandbox::command(&[
            "sh",
            "-c",
            "set -e; for line in \"$@\"; do awk -v h=\"${line##* }\" '$NF != h' /etc/hosts > /etc/hosts.otterflo; cat /etc/hosts.otterflo > /etc/hosts; rm -f /etc/hosts.otterflo; printf '%s\\n' \"$line\" >> /etc/hosts; done; : > /etc/resolv.conf",
            "sh",
        ]);
        command.extend(
            pins.iter()
                .map(|(host, address)| format!("{address} {host}")),
        );
        let result = self
            .run(
                Some("root"),
                &command,
                ExecOptions {
                    cwd: Some("/".into()),
                    ..Default::default()
                },
            )
            .await?;
        if result.exit_code != 0 {
            return Err(SandboxError::new(
                ErrorCode::NoNetwork,
                format!(
                    "The sandbox could not pin its hosts: {}",
                    result.stderr.trim()
                ),
            ));
        }
        Ok(())
    }

    /// Runs a command as another user of the sandbox, such as root, for the runner's own work
    /// in it (never the agent's).
    pub async fn exec_as(
        &self,
        user: &str,
        command: &[String],
        options: ExecOptions,
    ) -> Result<ExecResult, SandboxError> {
        self.run(Some(user), command, options).await
    }

    /// `Sandbox::spawn`, as another user of the sandbox (None: the template's user): root, for
    /// a cloud machine's box, which drops to the agent's user itself (`machine_box.rs`).
    pub async fn spawn_as(
        &self,
        user: Option<&str>,
        command: &[String],
        cwd: Option<&str>,
        env: &BTreeMap<String, String>,
    ) -> Result<SandboxProcess, SandboxError> {
        if command.is_empty() {
            return Err(SandboxError::new(
                ErrorCode::Invalid,
                "The command is empty.",
            ));
        }
        self.assert_running()?;
        let cwd = cwd
            .map(str::to_string)
            .unwrap_or_else(|| self.workdir.clone());
        let mut events = self
            .envd
            .start(user, command, &cwd, env, true, None)
            .await?;
        let pid = match events.next().await {
            Some(Ok(Event::Start(pid))) => pid,
            Some(Err(error)) => return Err(error),
            _ => {
                return Err(SandboxError::new(
                    ErrorCode::DockerError,
                    format!("{} did not start in the sandbox.", command[0]),
                ));
            }
        };
        let (stdout_tx, stdout) = mpsc::channel::<Bytes>(PROCESS_BUFFER);
        let (stderr_tx, stderr) = mpsc::channel::<Bytes>(PROCESS_BUFFER);
        let (exited, exit) = oneshot::channel::<i64>();
        tokio::spawn(async move {
            let mut code = -1;
            while let Some(event) = events.next().await {
                match event {
                    // Reading waits while the stdout chunks before it are unread.
                    Ok(Event::Stdout(bytes)) => {
                        if stdout_tx.send(bytes).await.is_err() {
                            break;
                        }
                    }
                    // Stderr is for messages only: when nobody keeps up with it, it is dropped.
                    Ok(Event::Stderr(bytes)) => {
                        let _ = stderr_tx.try_send(bytes);
                    }
                    Ok(Event::End { exit_code, .. }) => {
                        code = exit_code;
                        break;
                    }
                    Ok(_) => {}
                    Err(_) => break,
                }
            }
            drop(stdout_tx);
            drop(stderr_tx);
            let _ = exited.send(code);
        });
        // What the runner writes goes to the process in order, one `SendInput` at a time; the
        // end of it closes the process's stdin.
        let (writer, mut reader) = tokio::io::duplex(STDIN_CHUNK);
        let envd = self.envd.clone();
        tokio::spawn(async move {
            let mut buffer = vec![0u8; STDIN_CHUNK];
            loop {
                match reader.read(&mut buffer).await {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if envd.send_input(pid, &buffer[..n]).await.is_err() {
                            return;
                        }
                    }
                }
            }
            let _ = envd.close_stdin(pid).await;
        });
        Ok(SandboxProcess {
            stdin: Box::pin(writer),
            stdout,
            stderr,
            exit: Box::pin(async move { exit.await.unwrap_or(-1) }),
        })
    }

    /// A process in a pseudo-terminal of `cols` by `rows`, as `user`: a cloud machine's sign-in
    /// (contracts/agent-runs.md, "Signing in"). No shell unless `command` is one.
    pub async fn terminal(
        &self,
        user: &str,
        command: &[String],
        cwd: &str,
        env: &BTreeMap<String, String>,
        cols: u32,
        rows: u32,
    ) -> Result<SandboxTerminal, SandboxError> {
        if command.is_empty() {
            return Err(SandboxError::new(
                ErrorCode::Invalid,
                "The command is empty.",
            ));
        }
        self.assert_running()?;
        let mut events = self
            .envd
            .start_terminal(user, command, cwd, env, (cols, rows))
            .await?;
        let pid = match events.next().await {
            Some(Ok(Event::Start(pid))) => pid,
            Some(Err(error)) => return Err(error),
            _ => {
                return Err(SandboxError::new(
                    ErrorCode::DockerError,
                    format!("{} did not start in the sandbox.", command[0]),
                ));
            }
        };
        let (output_tx, output) = mpsc::channel::<Bytes>(PROCESS_BUFFER);
        let (exited, exit) = oneshot::channel::<i64>();
        tokio::spawn(async move {
            let mut code = -1;
            while let Some(event) = events.next().await {
                match event {
                    Ok(Event::Stdout(bytes)) | Ok(Event::Stderr(bytes)) => {
                        if output_tx.send(bytes).await.is_err() {
                            break;
                        }
                    }
                    Ok(Event::End { exit_code, .. }) => {
                        code = exit_code;
                        break;
                    }
                    Ok(_) => {}
                    Err(_) => break,
                }
            }
            drop(output_tx);
            let _ = exited.send(code);
        });
        Ok(SandboxTerminal {
            pid,
            output,
            exit: Box::pin(async move { exit.await.unwrap_or(-1) }),
            control: Arc::new(E2bTerminal {
                envd: self.envd.clone(),
                pid,
            }),
        })
    }

    /// Replaces the running sandbox's egress rules (`PUT /sandboxes/:id/network`, which applies at
    /// once): these hosts by name only, with no DNS server (`internal`, as when it was made), or
    /// the internet (None). The runner pins the hosts itself (`pin_hosts`).
    pub async fn set_network(&self, allow_out: Option<&[String]>) -> Result<(), SandboxError> {
        let body = match allow_out {
            Some(hosts) => json!({ "allowOut": hosts, "denyOut": ["0.0.0.0/0"], "dnsServers": [] }),
            None => json!({}),
        };
        let what = "changing a sandbox's network";
        let answer = self
            .api
            .send(
                Call::new(Method::PUT, format!("/sandboxes/{}/network", self.id), what).body(body),
            )
            .await?;
        if answer.ok() {
            Ok(())
        } else {
            Err(answer.error(what))
        }
    }

    /// Runs a command as `user` (None: the template's user) and collects its output.
    async fn run(
        &self,
        user: Option<&str>,
        command: &[String],
        options: ExecOptions,
    ) -> Result<ExecResult, SandboxError> {
        if command.is_empty() {
            return Err(SandboxError::new(
                ErrorCode::Invalid,
                "The command is empty.",
            ));
        }
        self.assert_running()?;
        let seconds = options
            .timeout
            .map(|t| t.as_millis().div_ceil(1000).max(1) as u64);
        // As on Docker, `timeout` stops the command inside the sandbox.
        let cmd: Vec<String> = match seconds {
            Some(s) => [
                "timeout".to_string(),
                "-k".into(),
                "5".into(),
                s.to_string(),
            ]
            .into_iter()
            .chain(command.iter().cloned())
            .collect(),
            None => command.to_vec(),
        };
        let cwd = options.cwd.clone().unwrap_or_else(|| self.workdir.clone());
        // A safety net in case `timeout` is missing from the template or the stream never ends.
        let deadline = seconds.map(|s| Duration::from_secs(s + 10));
        let max = self.settings.max_output_bytes;
        let mut events = self
            .envd
            .start(
                user,
                &cmd,
                &cwd,
                &options.env,
                options.stdin.is_some(),
                deadline.map(|d| d + Duration::from_secs(5)),
            )
            .await?;
        let started = tokio::time::Instant::now();
        let running = std::sync::Mutex::new(None);
        let work = async {
            let mut collected = Collected::default();
            let mut exit_code = -1;
            let mut said: Option<String> = None;
            while let Some(event) = events.next().await {
                match event? {
                    Event::Start(started_pid) => {
                        *running.lock().unwrap() = Some(started_pid);
                        if let Some(stdin) = &options.stdin {
                            for chunk in stdin.chunks(STDIN_CHUNK) {
                                self.envd.send_input(started_pid, chunk).await?;
                            }
                            self.envd.close_stdin(started_pid).await?;
                        }
                    }
                    Event::Stdout(bytes) => collected.add(true, &bytes, max),
                    Event::Stderr(bytes) => collected.add(false, &bytes, max),
                    Event::End {
                        exit_code: code,
                        error,
                    } => {
                        exit_code = code;
                        said = error;
                        break;
                    }
                    Event::Other => {}
                }
            }
            Ok::<_, SandboxError>((collected, exit_code, said))
        };
        let (collected, mut exit_code, said) = match deadline {
            Some(deadline) => match tokio::time::timeout(deadline, work).await {
                Ok(done) => done?,
                Err(_) => {
                    // `timeout` didn't stop it: stop it from outside.
                    let pid = *running.lock().unwrap();
                    if let Some(pid) = pid {
                        let _ = self.envd.kill(pid).await;
                    }
                    (Collected::default(), TIMEOUT_EXIT_CODE, None)
                }
            },
            None => work.await?,
        };
        let mut stderr = from_sandbox(&collected.stderr);
        if let Some(said) = said.filter(|s| !s.is_empty()) {
            if !stderr.is_empty() && !stderr.ends_with('\n') {
                stderr.push('\n');
            }
            stderr.push_str(&from_sandbox(said.as_bytes()));
        }
        if let Some(s) = seconds {
            // GNU timeout exits 124; a signal shows as 143, or 137 after -k.
            let ran_out = started.elapsed() + Duration::from_millis(250) >= Duration::from_secs(s);
            if exit_code == TIMEOUT_EXIT_CODE || (ran_out && (exit_code == 143 || exit_code == 137))
            {
                exit_code = TIMEOUT_EXIT_CODE;
                if !stderr.is_empty() && !stderr.ends_with('\n') {
                    stderr.push('\n');
                }
                stderr.push_str(&format!("Stopped after {s} seconds."));
            }
        }
        if collected.truncated {
            if !stderr.is_empty() && !stderr.ends_with('\n') {
                stderr.push('\n');
            }
            stderr.push_str(&format!("Output was cut at {max} bytes."));
        }
        Ok(ExecResult {
            exit_code,
            stdout: collected.stdout,
            stderr,
            truncated: collected.truncated,
        })
    }
}

#[async_trait]
impl Sandbox for E2bSandbox {
    fn id(&self) -> &str {
        &self.id
    }

    fn host_label(&self) -> Option<String> {
        self.host_label.clone()
    }

    /// E2B's plan limit: a sandbox runs at most `E2B_MAX_TIMEOUT_SECONDS` before E2B ends it,
    /// however often the runner renews it (1 hour on Hobby).
    fn ended_by_provider(&self) -> Option<String> {
        let limit = Duration::from_secs(self.settings.max_timeout_seconds);
        let ran = self.running_since.lock().unwrap().elapsed();
        (ran + LIMIT_SLACK >= limit).then(|| time_limit_message(self.settings.max_timeout_seconds))
    }

    fn workdir(&self) -> &str {
        &self.workdir
    }

    async fn exec(
        &self,
        command: &[String],
        options: ExecOptions,
    ) -> Result<ExecResult, SandboxError> {
        self.run(None, command, options).await
    }

    async fn exec_root(
        &self,
        command: &[String],
        options: ExecOptions,
    ) -> Result<ExecResult, SandboxError> {
        self.run(Some("root"), command, options).await
    }

    async fn spawn(
        &self,
        command: &[String],
        cwd: Option<&str>,
        env: &BTreeMap<String, String>,
    ) -> Result<SandboxProcess, SandboxError> {
        self.spawn_as(None, command, cwd, env).await
    }

    async fn write_files(&self, files: Vec<SandboxFile>) -> Result<(), SandboxError> {
        if files.is_empty() {
            return Ok(());
        }
        self.assert_running()?;
        let (uid, gid) = *self.owner.lock().unwrap();
        let mut folders: Vec<String> = Vec::new();
        let mut entries = Vec::new();
        for file in &files {
            let path = resolve(&self.workdir, &file.path);
            if path == "/" {
                return Err(SandboxError::new(
                    ErrorCode::Invalid,
                    "A file needs a name.",
                ));
            }
            let parent = path
                .rsplit_once('/')
                .map(|(head, _)| if head.is_empty() { "/" } else { head })
                .unwrap_or("/")
                .to_string();
            if !file.read_only && !folders.contains(&parent) {
                folders.push(parent);
            }
            let mode = file
                .mode
                .unwrap_or(if file.read_only { 0o640 } else { 0o644 });
            entries.push((
                path,
                file.content.as_slice(),
                mode,
                if file.read_only { 0 } else { uid },
                gid,
            ));
        }
        // The sandbox user's own folders, made as that user, as on Docker.
        if !folders.is_empty() {
            let mut command = crate::sandbox::command(&["mkdir", "-p", "--"]);
            command.extend(folders);
            let made = self
                .run(
                    None,
                    &command,
                    ExecOptions {
                        cwd: Some("/".into()),
                        ..Default::default()
                    },
                )
                .await?;
            if made.exit_code != 0 {
                return Err(SandboxError::new(
                    ErrorCode::Invalid,
                    format!(
                        "Could not create folders in the sandbox: {}",
                        made.stderr.trim()
                    ),
                ));
            }
        }
        // An archive goes in as root and is unpacked as root, so each file gets its owner and
        // mode: read-only files belong to root.
        let mut start = 0;
        while start < entries.len() {
            let mut end = start;
            let mut size = 0;
            while end < entries.len()
                && (end == start || size + entries[end].1.len() <= UPLOAD_BATCH_BYTES)
            {
                size += entries[end].1.len();
                end += 1;
            }
            let archive = tar_of(&entries[start..end])?;
            let staged = format!("/tmp/.otterflo-files-{}.tar", uuid::Uuid::new_v4());
            self.envd.upload(&staged, "root", archive).await?;
            let unpacked = self
                .run(
                    Some("root"),
                    &crate::sandbox::command(&[
                        "sh",
                        "-c",
                        "tar -x -p -f \"$1\" -C /; code=$?; rm -f -- \"$1\"; exit $code",
                        "sh",
                        &staged,
                    ]),
                    ExecOptions {
                        cwd: Some("/".into()),
                        ..Default::default()
                    },
                )
                .await?;
            if unpacked.exit_code != 0 {
                return Err(SandboxError::new(
                    ErrorCode::Invalid,
                    format!(
                        "Could not write the files in the sandbox: {}",
                        unpacked.stderr.trim()
                    ),
                ));
            }
            start = end;
        }
        Ok(())
    }

    async fn read_file(&self, path: &str, max_bytes: u64) -> Result<Vec<u8>, SandboxError> {
        self.assert_running()?;
        let absolute = resolve(&self.workdir, path);
        match self.envd.download(&absolute, "root", max_bytes).await {
            Ok(Some(content)) => Ok(content),
            Ok(None) => Err(SandboxError::new(
                ErrorCode::NotFound,
                format!("No file at {absolute} in the sandbox."),
            )),
            // envd answers 400 for a folder.
            Err(error) if error.status == Some(400) => Err(SandboxError::new(
                ErrorCode::Invalid,
                format!("{absolute} is not a file."),
            )),
            Err(error) => Err(error),
        }
    }

    async fn keep_until(&self, until_ms: i64) -> Result<(), SandboxError> {
        self.renew.cancel();
        let seconds = ((until_ms - chrono::Utc::now().timestamp_millis()) / 1000)
            .clamp(1, self.settings.max_timeout_seconds as i64) as u64;
        self.api.set_timeout(&self.id, seconds).await?;
        // Once its time is up it pauses, and E2B removes it an hour later.
        let what = "a kept sandbox's retention";
        let answer = self
            .api
            .send(
                Call::new(
                    Method::PUT,
                    format!("/sandboxes/{}/paused-retention", self.id),
                    what,
                )
                .body(json!({ "pausedRetentionSeconds": KEPT_RETENTION_SECONDS })),
            )
            .await?;
        if answer.ok() {
            Ok(())
        } else {
            Err(answer.error(what))
        }
    }

    async fn stop(&self) -> Result<(), SandboxError> {
        if self.stopped.swap(true, Ordering::SeqCst) {
            return Ok(());
        }
        self.renew.cancel();
        if let Err(error) = self.api.kill(&self.id).await {
            self.stopped.store(false, Ordering::SeqCst);
            return Err(SandboxError {
                message: format!(
                    "E2B could not remove the sandbox {}: {}",
                    self.id, error.message
                ),
                ..error
            });
        }
        Ok(())
    }

    async fn pause(&self) -> Result<(), SandboxError> {
        if self.stopped.load(Ordering::SeqCst) {
            return Err(SandboxError::new(
                ErrorCode::Invalid,
                "The sandbox has stopped.",
            ));
        }
        if self.paused.load(Ordering::SeqCst) {
            return Ok(());
        }
        self.renew.cancel();
        let what = "pausing a sandbox";
        let gone = || {
            SandboxError::new(
                ErrorCode::NotFound,
                format!("The sandbox {} is gone.", self.id),
            )
        };
        let mut tries = 0;
        loop {
            tries += 1;
            let answer = self
                .api
                .send(
                    Call::new(Method::POST, format!("/sandboxes/{}/pause", self.id), what)
                        .body(json!({})),
                )
                .await?;
            match answer.status.as_u16() {
                200..=299 => break,
                404 => return Err(gone()),
                // Paused already, or still changing state.
                409 => match self.api.info(&self.id).await? {
                    None => return Err(gone()),
                    Some(info) if info.state == "paused" => break,
                    Some(_) if tries < 15 => tokio::time::sleep(Duration::from_secs(1)).await,
                    Some(_) => return Err(answer.error(what)),
                },
                // The node is busy with another snapshot: the sandbox keeps running.
                503 if tries < 8 => {
                    tokio::time::sleep(
                        wait_before(&answer.headers, tries).min(Duration::from_secs(4)),
                    )
                    .await
                }
                _ => return Err(answer.error(what)),
            }
        }
        self.paused.store(true, Ordering::SeqCst);
        Ok(())
    }
}

/// A terminal's keystrokes, size and end, through envd.
struct E2bTerminal {
    envd: Envd,
    pid: u32,
}

#[async_trait]
impl TerminalControl for E2bTerminal {
    async fn input(&self, bytes: &[u8]) -> Result<(), SandboxError> {
        self.envd.send_keys(self.pid, bytes).await
    }

    async fn resize(&self, cols: u32, rows: u32) -> Result<(), SandboxError> {
        self.envd.resize(self.pid, cols, rows).await
    }

    async fn kill(&self) -> Result<(), SandboxError> {
        self.envd.kill(self.pid).await
    }
}

/// The E2B template for each agent the runner starts from a sandbox image, by harness id:
/// `otterflo-<agent>:<version>`, the versions from sandbox/versions.ts (build.rs).
pub fn default_templates() -> HashMap<String, String> {
    crate::e2b_templates::definitions()
        .into_iter()
        .map(|definition| (definition.harness.to_string(), definition.reference()))
        .collect()
}

#[cfg(test)]
pub mod testing {
    //! A fake E2B: the platform API and envd, in memory, over real HTTP. Its envd knows the
    //! few commands the provider runs (the workdir check, mkdir, tar, the hosts pin) and `cat`,
    //! `echo`, `printf`, `false` and `timeout`.

    use super::*;
    use axum::Router;
    use axum::body::Body;
    use axum::extract::{Path, Query, State};
    use axum::http::{HeaderMap, StatusCode as Status};
    use axum::response::{IntoResponse, Response};
    use axum::routing::{get, post, put};
    use futures::channel::mpsc as fmpsc;
    use std::collections::VecDeque;
    use std::sync::Mutex;

    pub const KEY: &str = "e2b_test_key";
    pub const AGENT_UID: u64 = 1000;

    #[derive(Clone, Debug)]
    pub struct FakeFile {
        pub content: Vec<u8>,
        pub mode: u32,
        pub uid: u64,
        pub gid: u64,
    }

    pub struct FakeVm {
        pub template: String,
        pub state: String,
        pub metadata: BTreeMap<String, String>,
        pub body: Value,
        pub token: String,
        pub files: HashMap<String, FakeFile>,
        pub timeout: u64,
        pub paused_retention: Option<u64>,
        pub end_at: chrono::DateTime<chrono::Utc>,
        pub pauses: usize,
        pub resumes: usize,
        /// Commands it ran, with the user.
        pub commands: Vec<(String, Vec<String>)>,
    }

    type Stdin = fmpsc::UnboundedSender<Option<Bytes>>;

    #[derive(Default)]
    pub struct FakeState {
        pub vms: BTreeMap<String, FakeVm>,
        /// Template names (`name:tag`) with a ready build.
        pub templates: Vec<String>,
        /// Every platform call, as `METHOD /path`.
        pub calls: Vec<String>,
        /// Answers to give first, by `METHOD /path pattern`: (status, body, Retry-After).
        pub fail: HashMap<String, VecDeque<(u16, Value)>>,
        pub next: u32,
        /// Running fake processes' stdin, by sandbox and pid.
        pub stdin: HashMap<(String, u32), Stdin>,
        /// Template builds: (template name, request body) and uploads by hash.
        pub builds: Vec<(String, Value)>,
        pub template_requests: Vec<Value>,
        pub uploads: HashMap<String, Vec<u8>>,
        /// The page size of `GET /v2/sandboxes`.
        pub page: usize,
        /// Sandboxes made or resumed without an envd access token, as an unsecured one would be.
        pub no_tokens: bool,
    }

    #[derive(Clone)]
    pub struct FakeE2b {
        pub state: Arc<Mutex<FakeState>>,
        pub url: String,
    }

    impl FakeE2b {
        pub async fn start() -> FakeE2b {
            let state = Arc::new(Mutex::new(FakeState {
                page: 100,
                ..Default::default()
            }));
            let app = Router::new()
                .route("/health", get(|| async { "Health check successful" }))
                .route("/v2/sandboxes", post(create).get(list))
                .route("/sandboxes/{id}", get(detail).delete(kill))
                .route("/sandboxes/{id}/pause", post(pause))
                .route("/v2/sandboxes/{id}/connect", post(connect))
                .route("/sandboxes/{id}/timeout", post(set_timeout))
                .route("/sandboxes/{id}/paused-retention", put(retention))
                .route("/templates/aliases/{alias}", get(alias))
                .route("/templates/{id}/tags/exists", get(tag_exists))
                .route("/v3/templates", post(new_template))
                .route("/templates/{id}/files/{hash}", get(upload_link))
                .route("/uploads/{hash}", put(take_upload))
                .route("/v2/templates/{id}/builds/{build}", post(start_build))
                .route("/templates/{id}/builds/{build}/status", get(build_status))
                .route("/process.Process/Start", post(start_process))
                .route("/process.Process/SendInput", post(send_input))
                .route("/process.Process/CloseStdin", post(close_stdin))
                .route("/process.Process/SendSignal", post(send_signal))
                .route("/files", post(upload).get(download))
                .fallback(|| async { (Status::NOT_FOUND, "no such route") })
                .with_state(state.clone());
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let url = format!("http://{}", listener.local_addr().unwrap());
            tokio::spawn(async move {
                let _ = axum::serve(listener, app).await;
            });
            FakeE2b { state, url }
        }

        pub fn with<T>(&self, f: impl FnOnce(&mut FakeState) -> T) -> T {
            f(&mut self.state.lock().unwrap())
        }

        pub fn template(&self, name: &str) {
            self.with(|s| s.templates.push(name.to_string()));
        }

        /// Answers the next call to `key` (such as `POST /pause`) with this, first.
        pub fn fail(&self, key: &str, status: u16, body: Value) {
            self.with(|s| {
                s.fail
                    .entry(key.to_string())
                    .or_default()
                    .push_back((status, body))
            });
        }

        pub fn settings(&self) -> E2bSettings {
            E2bSettings {
                api_url: self.url.clone(),
                sandbox_url: Some(self.url.clone()),
                timeout_seconds: 300,
                public: Some(PublicUrls {
                    model_proxy: "https://models.otterflo.example".into(),
                    mcp: "https://mcp.otterflo.example/mcp".into(),
                    git_proxy: None,
                    storage_proxy: None,
                    registry_proxy: None,
                }),
                addresses: BTreeMap::from([
                    (
                        "models.otterflo.example".to_string(),
                        "203.0.113.10".to_string(),
                    ),
                    (
                        "mcp.otterflo.example".to_string(),
                        "203.0.113.11".to_string(),
                    ),
                ]),
                ..E2bSettings::new(KEY)
            }
        }

        pub fn provider(&self) -> E2bProvider {
            E2bProvider::new(self.settings()).unwrap()
        }

        pub fn vm<T>(&self, id: &str, f: impl FnOnce(&mut FakeVm) -> T) -> T {
            self.with(|s| f(s.vms.get_mut(id).expect("a fake sandbox")))
        }

        pub fn file(&self, id: &str, path: &str) -> Option<FakeFile> {
            self.vm(id, |vm| vm.files.get(path).cloned())
        }
    }

    type Shared = State<Arc<Mutex<FakeState>>>;

    fn json_answer(status: u16, body: Value) -> Response {
        (Status::from_u16(status).unwrap(), axum::Json(body)).into_response()
    }

    /// Logs the call and gives an injected answer, if there is one.
    fn record(state: &Shared, key: &str, headers: &HeaderMap) -> Option<Response> {
        let mut s = state.lock().unwrap();
        s.calls.push(key.to_string());
        if headers.get("x-api-key").and_then(|v| v.to_str().ok()) != Some(KEY) {
            return Some(json_answer(
                401,
                json!({ "code": 401, "message": "Invalid API key" }),
            ));
        }
        let pattern = key
            .split('/')
            .filter(|part| !part.starts_with("sbx") && !part.starts_with("tpl"))
            .collect::<Vec<_>>()
            .join("/");
        let injected = s.fail.get_mut(&pattern).and_then(VecDeque::pop_front);
        injected.map(|(status, body)| {
            let mut response = json_answer(status, body);
            if status == 429 || status == 503 {
                response
                    .headers_mut()
                    .insert("retry-after", "0".parse().unwrap());
            }
            response
        })
    }

    fn sandbox_json(id: &str, vm: &FakeVm) -> Value {
        json!({
            "templateID": vm.template,
            "sandboxID": id,
            "clientID": "fake",
            "envdVersion": "0.6.4",
            "envdAccessToken": (!vm.token.is_empty()).then_some(&vm.token),
            "trafficAccessToken": "traffic",
            "domain": null,
        })
    }

    fn listed_json(id: &str, vm: &FakeVm) -> Value {
        json!({
            "templateID": vm.template,
            "sandboxID": id,
            "clientID": "fake",
            "startedAt": "2026-11-27T10:00:00Z",
            "endAt": vm.end_at.to_rfc3339(),
            "cpuCount": 2,
            "memoryMB": 2048,
            "diskSizeMB": 10240,
            "state": vm.state,
            "envdVersion": "0.6.4",
            "metadata": vm.metadata,
            "pausedRetentionSeconds": vm.paused_retention,
            "expiresAt": null,
        })
    }

    async fn create(
        state: Shared,
        headers: HeaderMap,
        axum::Json(body): axum::Json<Value>,
    ) -> Response {
        if let Some(answer) = record(&state, "POST /v2/sandboxes", &headers) {
            return answer;
        }
        let mut s = state.lock().unwrap();
        let template = body["templateID"].as_str().unwrap_or_default().to_string();
        let known = s
            .templates
            .iter()
            .any(|t| t == &template || t.split(':').next() == Some(template.as_str()));
        if !known {
            return json_answer(
                404,
                json!({ "code": 404, "message": format!("template '{template}' not found") }),
            );
        }
        s.next += 1;
        let id = format!("sbx{:04}", s.next);
        let metadata: BTreeMap<String, String> =
            serde_json::from_value(body["metadata"].clone()).unwrap_or_default();
        let timeout = body["timeout"].as_u64().unwrap_or(300);
        let mut files = HashMap::new();
        files.insert(
            "/etc/hosts".to_string(),
            FakeFile {
                content: b"127.0.0.1 localhost\n".to_vec(),
                mode: 0o644,
                uid: 0,
                gid: 0,
            },
        );
        let vm = FakeVm {
            template,
            state: "running".into(),
            metadata,
            body: body.clone(),
            token: if s.no_tokens {
                String::new()
            } else {
                format!("envd-token-{id}")
            },
            files,
            timeout,
            paused_retention: body["pausedRetentionSeconds"].as_u64(),
            end_at: chrono::Utc::now() + chrono::Duration::seconds(timeout as i64),
            pauses: 0,
            resumes: 0,
            commands: Vec::new(),
        };
        let answer = sandbox_json(&id, &vm);
        s.vms.insert(id, vm);
        json_answer(201, answer)
    }

    #[derive(Deserialize)]
    struct ListQuery {
        #[serde(default)]
        metadata: String,
        #[serde(default)]
        state: String,
        #[serde(default, rename = "nextToken")]
        next_token: Option<String>,
    }

    async fn list(state: Shared, headers: HeaderMap, Query(query): Query<ListQuery>) -> Response {
        if let Some(answer) = record(&state, "GET /v2/sandboxes", &headers) {
            return answer;
        }
        let s = state.lock().unwrap();
        let wanted: Vec<(String, String)> = url_pairs(&query.metadata);
        let states: Vec<&str> = query.state.split(',').filter(|v| !v.is_empty()).collect();
        let all: Vec<Value> = s
            .vms
            .iter()
            .filter(|(_, vm)| states.is_empty() || states.contains(&vm.state.as_str()))
            .filter(|(_, vm)| wanted.iter().all(|(k, v)| vm.metadata.get(k) == Some(v)))
            .map(|(id, vm)| listed_json(id, vm))
            .collect();
        let start: usize = query.next_token.and_then(|t| t.parse().ok()).unwrap_or(0);
        let page: Vec<Value> = all.iter().skip(start).take(s.page).cloned().collect();
        let mut response = json_answer(200, Value::Array(page));
        if start + s.page < all.len() {
            response.headers_mut().insert(
                "x-next-token",
                (start + s.page).to_string().parse().unwrap(),
            );
        }
        response
    }

    fn url_pairs(query: &str) -> Vec<(String, String)> {
        reqwest::Url::parse(&format!("http://x/?{query}"))
            .map(|u| {
                u.query_pairs()
                    .map(|(k, v)| (k.into_owned(), v.into_owned()))
                    .collect()
            })
            .unwrap_or_default()
    }

    async fn detail(state: Shared, headers: HeaderMap, Path(id): Path<String>) -> Response {
        if let Some(answer) = record(&state, &format!("GET /sandboxes/{id}"), &headers) {
            return answer;
        }
        let s = state.lock().unwrap();
        match s.vms.get(&id) {
            Some(vm) => json_answer(200, listed_json(&id, vm)),
            None => json_answer(404, json!({ "code": 404, "message": "sandbox not found" })),
        }
    }

    async fn kill(state: Shared, headers: HeaderMap, Path(id): Path<String>) -> Response {
        if let Some(answer) = record(&state, &format!("DELETE /sandboxes/{id}"), &headers) {
            return answer;
        }
        let mut s = state.lock().unwrap();
        match s.vms.remove(&id) {
            Some(_) => Status::NO_CONTENT.into_response(),
            None => json_answer(404, json!({ "code": 404, "message": "sandbox not found" })),
        }
    }

    async fn pause(state: Shared, headers: HeaderMap, Path(id): Path<String>) -> Response {
        if let Some(answer) = record(&state, &format!("POST /sandboxes/{id}/pause"), &headers) {
            return answer;
        }
        let mut s = state.lock().unwrap();
        match s.vms.get_mut(&id) {
            None => json_answer(404, json!({ "code": 404, "message": "sandbox not found" })),
            Some(vm) if vm.state == "paused" => json_answer(
                409,
                json!({ "code": 409, "message": "sandbox is already paused" }),
            ),
            Some(vm) => {
                vm.state = "paused".into();
                vm.pauses += 1;
                Status::NO_CONTENT.into_response()
            }
        }
    }

    async fn connect(
        state: Shared,
        headers: HeaderMap,
        Path(id): Path<String>,
        axum::Json(body): axum::Json<Value>,
    ) -> Response {
        if let Some(answer) = record(
            &state,
            &format!("POST /v2/sandboxes/{id}/connect"),
            &headers,
        ) {
            return answer;
        }
        let mut s = state.lock().unwrap();
        match s.vms.get_mut(&id) {
            None => json_answer(404, json!({ "code": 404, "message": "sandbox not found" })),
            Some(vm) => {
                vm.body["lastConnect"] = body;
                let status = if vm.state == "paused" {
                    vm.state = "running".into();
                    vm.resumes += 1;
                    201
                } else {
                    200
                };
                json_answer(status, sandbox_json(&id, vm))
            }
        }
    }

    async fn set_timeout(
        state: Shared,
        headers: HeaderMap,
        Path(id): Path<String>,
        axum::Json(body): axum::Json<Value>,
    ) -> Response {
        if let Some(answer) = record(&state, &format!("POST /sandboxes/{id}/timeout"), &headers) {
            return answer;
        }
        let mut s = state.lock().unwrap();
        match s.vms.get_mut(&id) {
            None => json_answer(404, json!({ "code": 404, "message": "sandbox not found" })),
            Some(vm) => {
                vm.timeout = body["timeout"].as_u64().unwrap_or_default();
                vm.end_at = chrono::Utc::now() + chrono::Duration::seconds(vm.timeout as i64);
                Status::NO_CONTENT.into_response()
            }
        }
    }

    async fn retention(
        state: Shared,
        headers: HeaderMap,
        Path(id): Path<String>,
        axum::Json(body): axum::Json<Value>,
    ) -> Response {
        if let Some(answer) = record(
            &state,
            &format!("PUT /sandboxes/{id}/paused-retention"),
            &headers,
        ) {
            return answer;
        }
        let mut s = state.lock().unwrap();
        match s.vms.get_mut(&id) {
            None => json_answer(404, json!({ "code": 404, "message": "sandbox not found" })),
            Some(vm) => {
                vm.paused_retention = body["pausedRetentionSeconds"].as_u64();
                Status::NO_CONTENT.into_response()
            }
        }
    }

    async fn alias(state: Shared, headers: HeaderMap, Path(alias): Path<String>) -> Response {
        if let Some(answer) = record(&state, &format!("GET /templates/aliases/{alias}"), &headers) {
            return answer;
        }
        let s = state.lock().unwrap();
        if s.templates
            .iter()
            .any(|t| t.split(':').next() == Some(alias.as_str()))
        {
            json_answer(
                200,
                json!({ "templateID": format!("tpl-{alias}"), "public": false }),
            )
        } else {
            json_answer(404, json!({ "code": 404, "message": "template not found" }))
        }
    }

    #[derive(Deserialize)]
    struct TagQuery {
        tag: String,
    }

    async fn tag_exists(
        state: Shared,
        headers: HeaderMap,
        Path(id): Path<String>,
        Query(query): Query<TagQuery>,
    ) -> Response {
        if let Some(answer) = record(&state, "GET /templates/tags/exists", &headers) {
            return answer;
        }
        let s = state.lock().unwrap();
        let name = id.trim_start_matches("tpl-");
        let exists = s.templates.iter().any(|t| {
            let (n, tag) = t.split_once(':').unwrap_or((t, "default"));
            n == name && tag == query.tag
        });
        json_answer(200, json!({ "exists": exists, "normalizedTag": query.tag }))
    }

    async fn new_template(
        state: Shared,
        headers: HeaderMap,
        axum::Json(body): axum::Json<Value>,
    ) -> Response {
        if let Some(answer) = record(&state, "POST /v3/templates", &headers) {
            return answer;
        }
        let mut s = state.lock().unwrap();
        s.template_requests.push(body.clone());
        let name = body["name"].as_str().unwrap_or_default().to_string();
        let base = name.split(':').next().unwrap_or_default().to_string();
        json_answer(
            202,
            json!({ "templateID": format!("tpl-{base}"), "buildID": format!("build-{}", s.template_requests.len()), "public": false, "names": [base], "tags": [], "aliases": [] }),
        )
    }

    async fn upload_link(
        State(state): Shared,
        headers: HeaderMap,
        Path((_, hash)): Path<(String, String)>,
    ) -> Response {
        let shared = State(state.clone());
        if let Some(answer) = record(&shared, "GET /templates/files", &headers) {
            return answer;
        }
        let s = state.lock().unwrap();
        let present = s.uploads.contains_key(&hash);
        json_answer(
            201,
            json!({ "present": present, "url": format!("/uploads/{hash}"), "headers": { "x-fake-upload": "1" } }),
        )
    }

    async fn take_upload(
        State(state): Shared,
        headers: HeaderMap,
        Path(hash): Path<String>,
        body: Bytes,
    ) -> Response {
        // E2B's builder unpacks COPY archives with `tar -xz`: they must be gzip.
        if headers.get("x-fake-upload").is_none()
            || headers.get("content-length").is_none()
            || !body.starts_with(&[0x1f, 0x8b])
        {
            return Status::BAD_REQUEST.into_response();
        }
        state.lock().unwrap().uploads.insert(hash, body.to_vec());
        Status::OK.into_response()
    }

    async fn start_build(
        state: Shared,
        headers: HeaderMap,
        Path((id, _)): Path<(String, String)>,
        axum::Json(body): axum::Json<Value>,
    ) -> Response {
        if let Some(answer) = record(&state, "POST /v2/templates/builds", &headers) {
            return answer;
        }
        state.lock().unwrap().builds.push((id, body));
        Status::ACCEPTED.into_response()
    }

    async fn build_status(
        state: Shared,
        headers: HeaderMap,
        Path((id, build)): Path<(String, String)>,
    ) -> Response {
        if let Some(answer) = record(&state, "GET /templates/builds/status", &headers) {
            return answer;
        }
        json_answer(
            200,
            json!({ "templateID": id, "buildID": build, "status": "ready", "logs": [], "logEntries": [ { "timestamp": "2026-11-27T10:00:00Z", "level": "info", "message": "Build finished" } ] }),
        )
    }

    // --- envd ---------------------------------------------------------------------------------

    /// The sandbox an envd call is for, checked like envd and E2B's proxy check it.
    fn envd_vm(s: &FakeState, headers: &HeaderMap) -> Result<String, Box<Response>> {
        let id = headers
            .get("e2b-sandbox-id")
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
            .to_string();
        let Some(vm) = s.vms.get(&id) else {
            return Err(Box::new(
                (Status::BAD_GATEWAY, "The sandbox was not found").into_response(),
            ));
        };
        if vm.state != "running" {
            return Err(Box::new(
                (Status::BAD_GATEWAY, "The sandbox is paused").into_response(),
            ));
        }
        if headers
            .get("e2b-traffic-access-token")
            .and_then(|v| v.to_str().ok())
            != Some("traffic")
        {
            return Err(Box::new(
                (Status::FORBIDDEN, "traffic token required").into_response(),
            ));
        }
        if headers.get("x-access-token").and_then(|v| v.to_str().ok()) != Some(vm.token.as_str()) {
            return Err(Box::new(json_answer(
                401,
                json!({ "code": "unauthenticated", "message": "invalid access token" }),
            )));
        }
        Ok(id)
    }

    fn user_of(headers: &HeaderMap) -> String {
        headers
            .get("authorization")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Basic "))
            .and_then(|v| base64::engine::general_purpose::STANDARD.decode(v).ok())
            .map(|v| {
                String::from_utf8_lossy(&v)
                    .trim_end_matches(':')
                    .to_string()
            })
            .unwrap_or_else(|| "agent".into())
    }

    fn frame(flags: u8, message: &Value) -> Bytes {
        let mut out = envelope(message);
        out[0] = flags;
        Bytes::from(out)
    }

    fn data(stdout: bool, bytes: &[u8]) -> Value {
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        if stdout {
            json!({ "event": { "data": { "stdout": encoded } } })
        } else {
            json!({ "event": { "data": { "stderr": encoded } } })
        }
    }

    fn end(code: i64) -> Value {
        if code == 0 {
            json!({ "event": { "end": { "exited": true, "status": "exit status 0" } } })
        } else {
            json!({ "event": { "end": { "exitCode": code, "exited": true, "status": format!("exit status {code}") } } })
        }
    }

    /// What a finished fake command did: (stdout, stderr, exit code).
    fn run_command(vm: &mut FakeVm, user: &str, command: &[String]) -> (Vec<u8>, Vec<u8>, i64) {
        let uid = if user == "root" { 0 } else { AGENT_UID };
        let program = command.first().map(String::as_str).unwrap_or("");
        let args = &command[1.min(command.len())..];
        match program {
            "timeout" => {
                let inner = &args[3.min(args.len())..];
                if inner.first().map(String::as_str) == Some("sleep") {
                    (Vec::new(), Vec::new(), TIMEOUT_EXIT_CODE)
                } else {
                    run_command(vm, user, inner)
                }
            }
            "echo" => (format!("{}\n", args.join(" ")).into_bytes(), Vec::new(), 0),
            "printf" => (
                args.first().cloned().unwrap_or_default().into_bytes(),
                Vec::new(),
                0,
            ),
            "false" => (Vec::new(), b"failed\n".to_vec(), 1),
            "mkdir" => (Vec::new(), Vec::new(), 0),
            "sh" if args
                .get(1)
                .is_some_and(|script| script.starts_with("id -u")) =>
            {
                (format!("{uid}\n{AGENT_UID}\n").into_bytes(), Vec::new(), 0)
            }
            "/bin/sh"
                if args
                    .get(1)
                    .is_some_and(|script| script.starts_with("passwd -l user")) =>
            {
                if user != "root" {
                    return (Vec::new(), b"passwd: Permission denied\n".to_vec(), 1);
                }
                (Vec::new(), Vec::new(), 0)
            }
            "sh" if args
                .get(1)
                .is_some_and(|script| script.contains("/etc/hosts")) =>
            {
                if user != "root" {
                    return (Vec::new(), b"Permission denied\n".to_vec(), 1);
                }
                let hosts = vm.files.get_mut("/etc/hosts").unwrap();
                for line in &args[3.min(args.len())..] {
                    // A host pinned again replaces its line, as the script does.
                    let host = line.rsplit(' ').next().unwrap_or_default();
                    let kept: String = String::from_utf8_lossy(&hosts.content)
                        .lines()
                        .filter(|l| l.rsplit(' ').next() != Some(host))
                        .map(|l| format!("{l}\n"))
                        .collect();
                    hosts.content = kept.into_bytes();
                    hosts
                        .content
                        .extend_from_slice(format!("{line}\n").as_bytes());
                }
                vm.files.insert(
                    "/etc/resolv.conf".into(),
                    FakeFile {
                        content: Vec::new(),
                        mode: 0o644,
                        uid: 0,
                        gid: 0,
                    },
                );
                (Vec::new(), Vec::new(), 0)
            }
            "sh" if args
                .get(1)
                .is_some_and(|script| script.starts_with("tar -x")) =>
            {
                let staged = args.get(3).cloned().unwrap_or_default();
                let Some(archive) = vm.files.remove(&staged) else {
                    return (Vec::new(), b"tar: no such file\n".to_vec(), 2);
                };
                if user != "root" {
                    return (Vec::new(), b"tar: Cannot change ownership\n".to_vec(), 2);
                }
                let mut reader = tar::Archive::new(archive.content.as_slice());
                for entry in reader.entries().unwrap() {
                    let mut entry = entry.unwrap();
                    let path = format!("/{}", entry.path().unwrap().display());
                    let header = entry.header().clone();
                    let mut content = Vec::new();
                    std::io::Read::read_to_end(&mut entry, &mut content).unwrap();
                    vm.files.insert(
                        path,
                        FakeFile {
                            content,
                            mode: header.mode().unwrap(),
                            uid: header.uid().unwrap(),
                            gid: header.gid().unwrap(),
                        },
                    );
                }
                (Vec::new(), Vec::new(), 0)
            }
            other => (
                Vec::new(),
                format!("{other}: not found\n").into_bytes(),
                127,
            ),
        }
    }

    async fn start_process(State(state): Shared, headers: HeaderMap, body: Bytes) -> Response {
        if headers.get("content-type").and_then(|v| v.to_str().ok())
            != Some("application/connect+json")
        {
            return (Status::UNSUPPORTED_MEDIA_TYPE, "connect+json only").into_response();
        }
        let request: Value = serde_json::from_slice(&body[5.min(body.len())..]).unwrap_or_default();
        let mut command: Vec<String> = vec![
            request["process"]["cmd"]
                .as_str()
                .unwrap_or_default()
                .to_string(),
        ];
        command.extend(
            request["process"]["args"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|a| a.as_str().map(str::to_string)),
        );
        let user = user_of(&headers);
        let (tx, rx) = fmpsc::unbounded::<Result<Bytes, std::convert::Infallible>>();
        let mut s = state.lock().unwrap();
        let id = match envd_vm(&s, &headers) {
            Ok(id) => id,
            Err(answer) => return *answer,
        };
        s.next += 1;
        let pid = s.next;
        let vm = s.vms.get_mut(&id).unwrap();
        vm.commands.push((user.clone(), command.clone()));
        let _ = tx.unbounded_send(Ok(frame(
            0,
            &json!({ "event": { "start": { "pid": pid } } }),
        )));
        let _ = tx.unbounded_send(Ok(frame(0, &json!({ "event": { "keepalive": {} } }))));
        if command[0] == "cat"
            || (command[0] == "timeout" && command.get(4).map(String::as_str) == Some("cat"))
        {
            // Echoes stdin until it closes.
            let (stdin_tx, mut stdin_rx) = fmpsc::unbounded::<Option<Bytes>>();
            s.stdin.insert((id, pid), stdin_tx);
            tokio::spawn(async move {
                while let Some(Some(chunk)) = stdin_rx.next().await {
                    let _ = tx.unbounded_send(Ok(frame(0, &data(true, &chunk))));
                }
                let _ = tx.unbounded_send(Ok(frame(0, &end(0))));
                let _ = tx.unbounded_send(Ok(frame(END_STREAM, &json!({}))));
            });
        } else {
            let (stdout, stderr, code) = run_command(vm, &user, &command);
            if !stdout.is_empty() {
                let _ = tx.unbounded_send(Ok(frame(0, &data(true, &stdout))));
            }
            if !stderr.is_empty() {
                let _ = tx.unbounded_send(Ok(frame(0, &data(false, &stderr))));
            }
            let _ = tx.unbounded_send(Ok(frame(0, &end(code))));
            let _ = tx.unbounded_send(Ok(frame(END_STREAM, &json!({}))));
        }
        Response::builder()
            .status(200)
            .header("content-type", "application/connect+json")
            .body(Body::from_stream(rx))
            .unwrap()
    }

    fn stdin_of(s: &FakeState, headers: &HeaderMap, body: &Value) -> Result<Stdin, Box<Response>> {
        let id = envd_vm(s, headers)?;
        let pid = body["process"]["pid"].as_u64().unwrap_or_default() as u32;
        s.stdin.get(&(id, pid)).cloned().ok_or_else(|| {
            Box::new(json_answer(
                404,
                json!({ "code": "not_found", "message": "process not found" }),
            ))
        })
    }

    async fn send_input(
        State(state): Shared,
        headers: HeaderMap,
        axum::Json(body): axum::Json<Value>,
    ) -> Response {
        let s = state.lock().unwrap();
        match stdin_of(&s, &headers, &body) {
            Ok(stdin) => {
                let bytes = decode_b64(body["input"]["stdin"].as_str().unwrap_or_default());
                let _ = stdin.unbounded_send(Some(bytes));
                json_answer(200, json!({}))
            }
            Err(answer) => *answer,
        }
    }

    async fn close_stdin(
        State(state): Shared,
        headers: HeaderMap,
        axum::Json(body): axum::Json<Value>,
    ) -> Response {
        let s = state.lock().unwrap();
        match stdin_of(&s, &headers, &body) {
            Ok(stdin) => {
                let _ = stdin.unbounded_send(None);
                json_answer(200, json!({}))
            }
            Err(answer) => *answer,
        }
    }

    async fn send_signal(
        State(state): Shared,
        headers: HeaderMap,
        axum::Json(body): axum::Json<Value>,
    ) -> Response {
        let s = state.lock().unwrap();
        match stdin_of(&s, &headers, &body) {
            Ok(stdin) => {
                let _ = stdin.unbounded_send(None);
                json_answer(200, json!({}))
            }
            Err(answer) => *answer,
        }
    }

    #[derive(Deserialize)]
    struct FileQuery {
        path: String,
        #[serde(default)]
        username: Option<String>,
    }

    async fn upload(
        State(state): Shared,
        headers: HeaderMap,
        Query(query): Query<FileQuery>,
        body: Bytes,
    ) -> Response {
        let mut s = state.lock().unwrap();
        let id = match envd_vm(&s, &headers) {
            Ok(id) => id,
            Err(answer) => return *answer,
        };
        let uid = if query.username.as_deref() == Some("root") {
            0
        } else {
            AGENT_UID
        };
        s.vms.get_mut(&id).unwrap().files.insert(
            query.path.clone(),
            FakeFile {
                content: body.to_vec(),
                mode: 0o644,
                uid,
                gid: uid,
            },
        );
        json_answer(
            200,
            json!([{ "name": query.path.rsplit('/').next(), "type": "file", "path": query.path }]),
        )
    }

    async fn download(
        State(state): Shared,
        headers: HeaderMap,
        Query(query): Query<FileQuery>,
    ) -> Response {
        let s = state.lock().unwrap();
        let id = match envd_vm(&s, &headers) {
            Ok(id) => id,
            Err(answer) => return *answer,
        };
        let vm = &s.vms[&id];
        if vm
            .files
            .keys()
            .any(|path| path.starts_with(&format!("{}/", query.path)))
        {
            return (
                Status::BAD_REQUEST,
                format!("path '{}' is a directory", query.path),
            )
                .into_response();
        }
        match vm.files.get(&query.path) {
            Some(file) => (Status::OK, file.content.clone()).into_response(),
            None => (Status::NOT_FOUND, "file not found").into_response(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::testing::*;
    use super::*;
    use crate::sandbox::Limits;
    use tokio::io::AsyncWriteExt;

    const TEMPLATE: &str = "otterflo-opencode:2.3.2-2";

    async fn fake() -> (FakeE2b, E2bProvider) {
        let e2b = FakeE2b::start().await;
        e2b.template(TEMPLATE);
        let provider = e2b.provider();
        (e2b, provider)
    }

    fn options(network: SandboxNetwork) -> CreateOptions {
        CreateOptions {
            image: TEMPLATE.into(),
            network: Some(network),
            workdir: Some("/workspace".into()),
            labels: BTreeMap::from([("dev.otterflo.run".to_string(), "run-1".to_string())]),
            env: BTreeMap::from([("HELLO".to_string(), "world".to_string())]),
            ..Default::default()
        }
    }

    /// E2B's plan limit (`E2B_MAX_TIMEOUT_SECONDS`): a sandbox that ran that long ended because
    /// of it, and the run says so in plain words.
    /// The tokens hosted Otterflo's alarms count: exact, since a filter matches them as written.
    #[test]
    fn limit_lines_carry_the_alarms_tokens() {
        assert_eq!(METRIC_RATE_LIMITED, "metric=e2b_rate_limited");
        assert_eq!(METRIC_CONCURRENCY_LIMIT, "metric=e2b_concurrency_limit");
        assert_eq!(METRIC_TIME_LIMIT, "metric=e2b_time_limit");
        assert_eq!(limit_metric(429, "rate limit"), Some(METRIC_RATE_LIMITED));
        assert_eq!(
            limit_metric(
                429,
                "You have reached the maximum number of Concurrent E2B sandboxes (10)"
            ),
            Some(METRIC_CONCURRENCY_LIMIT)
        );
        assert_eq!(limit_metric(503, "unavailable"), None);
        assert_eq!(limit_metric(200, ""), None);
    }

    #[tokio::test]
    async fn a_sandbox_past_e2bs_time_limit_says_e2b_ended_it() {
        assert_eq!(
            time_limit_message(3600),
            "This run reached the cloud sandbox's 1-hour limit, so the sandbox ended under it. Start the run again to carry on."
        );
        assert!(time_limit_message(86_400).contains("24-hour limit"));
        assert!(time_limit_message(1800).contains("30-minute limit"));
        let e2b = FakeE2b::start().await;
        e2b.template(TEMPLATE);
        let mut settings = e2b.settings();
        // Just past the slack: a second after it starts, it counts as at its limit.
        settings.max_timeout_seconds = LIMIT_SLACK.as_secs() + 1;
        let provider = E2bProvider::new(settings).unwrap();
        let sandbox = provider
            .create(options(SandboxNetwork::Internal))
            .await
            .unwrap();
        assert_eq!(sandbox.ended_by_provider(), None);
        tokio::time::sleep(Duration::from_millis(1100)).await;
        assert!(
            sandbox
                .ended_by_provider()
                .unwrap()
                .contains("cloud sandbox's 31-second limit")
        );
        // An hour's limit, just made: not near it.
        let (_, hourly) = fake().await;
        let fresh = hourly
            .create(options(SandboxNetwork::Internal))
            .await
            .unwrap();
        assert_eq!(fresh.ended_by_provider(), None);
    }

    #[tokio::test]
    async fn makes_an_internal_sandbox_that_reaches_only_the_runners_public_hosts() {
        let (e2b, provider) = fake().await;
        let sandbox = provider
            .create(options(SandboxNetwork::Internal))
            .await
            .unwrap();
        let id = sandbox.id().to_string();
        let body = e2b.vm(&id, |vm| vm.body.clone());
        assert_eq!(body["templateID"], TEMPLATE);
        assert_eq!(
            body["network"]["allowOut"],
            json!(["models.otterflo.example", "mcp.otterflo.example"])
        );
        assert_eq!(body["network"]["denyOut"], json!(["0.0.0.0/0"]));
        assert_eq!(body["network"]["dnsServers"], json!([]));
        assert_eq!(body["network"]["allowPublicTraffic"], json!(false));
        assert!(body.get("allow_internet_access").is_none());
        assert_eq!(body["autoPause"], json!(true));
        assert_eq!(body["timeout"], json!(300));
        assert_eq!(body["pausedRetentionSeconds"], json!(604_800));
        assert_eq!(body["envVars"]["HELLO"], "world");
        // The template's own environment, which E2B gives its build steps only.
        assert_eq!(body["envVars"]["OPENCODE_DISABLE_PROJECT_CONFIG"], "1");
        assert_eq!(body["envVars"]["RUSTUP_HOME"], "/opt/rustup");
        assert!(
            body["envVars"]["PATH"]
                .as_str()
                .unwrap()
                .starts_with("/opt/otterflo-python/bin:")
        );
        assert!(body.get("memoryMB").is_none());
        let metadata = e2b.vm(&id, |vm| vm.metadata.clone());
        assert_eq!(metadata["dev.otterflo.sandbox"], "1");
        assert_eq!(metadata["dev.otterflo.run"], "run-1");
        assert_eq!(metadata[WORKDIR_KEY], "/workspace");
        assert_eq!(metadata[NETWORK_KEY], "internal");
        // Its hosts are pinned, as root, and it has no DNS server to ask.
        let hosts = String::from_utf8(e2b.file(&id, "/etc/hosts").unwrap().content).unwrap();
        assert!(
            hosts.contains("203.0.113.10 models.otterflo.example"),
            "{hosts}"
        );
        assert!(
            hosts.contains("203.0.113.11 mcp.otterflo.example"),
            "{hosts}"
        );
        assert!(
            e2b.file(&id, "/etc/resolv.conf")
                .unwrap()
                .content
                .is_empty()
        );
        let commands = e2b.vm(&id, |vm| vm.commands.clone());
        // Locked down first, then its hosts pinned, both as root; then the workdir as the agent.
        assert_eq!(commands[0].0, "root");
        assert_eq!(
            commands[0].1[..2],
            ["/bin/sh".to_string(), "-c".to_string()]
        );
        assert!(commands[0].1[2].starts_with("passwd -l user"));
        assert_eq!(commands[1].0, "root");
        assert!(commands[1].1[2].contains("/etc/hosts"));
        assert!(commands[2].1[2].starts_with("id -u"));
        assert_eq!(sandbox.workdir(), "/workspace");
    }

    /// The security review's H6: E2B always secures envd now, and the runner still asks for it,
    /// and never uses a sandbox that came without its access token.
    #[tokio::test]
    async fn asks_for_a_secured_sandbox_and_refuses_one_without_an_access_token() {
        let (e2b, provider) = fake().await;
        let sandbox = provider
            .create(options(SandboxNetwork::Internal))
            .await
            .unwrap();
        let id = sandbox.id().to_string();
        assert_eq!(e2b.vm(&id, |vm| vm.body["secure"].clone()), json!(true));
        // Made without one: removed at once, and the run is told why.
        e2b.with(|s| s.no_tokens = true);
        let error = provider
            .create(options(SandboxNetwork::Internal))
            .await
            .err()
            .expect("refused");
        assert!(
            error.message.contains("no access token"),
            "{}",
            error.message
        );
        let calls = e2b.with(|s| s.calls.clone());
        assert!(
            calls.last().unwrap().starts_with("DELETE /sandboxes/"),
            "{calls:?}"
        );
        assert_eq!(
            e2b.with(|s| s.vms.keys().cloned().collect::<Vec<_>>()),
            std::slice::from_ref(&id)
        );
        // Resumed without one: not used.
        e2b.vm(&id, |vm| vm.token.clear());
        let error = provider.connect_sandbox(&id).await.err().expect("refused");
        assert!(
            error.message.contains("no access token"),
            "{}",
            error.message
        );
    }

    /// Run host names (`run_hosts.rs`; the security review's H1): a sandbox may reach only its
    /// own names for the run-token proxies, and keeps its label across a resume.
    #[tokio::test]
    async fn with_run_host_names_a_sandbox_reaches_only_its_own_names() {
        let e2b = FakeE2b::start().await;
        e2b.template(TEMPLATE);
        let mut settings = e2b.settings();
        settings.run_hosts = true;
        if let Some(public) = settings.public.as_mut() {
            public.git_proxy = Some("https://git.otterflo.example".into());
        }
        settings
            .addresses
            .insert("git.otterflo.example".into(), "203.0.113.12".into());
        let provider = E2bProvider::new(settings).unwrap();
        let sandbox = provider
            .create(options(SandboxNetwork::Internal))
            .await
            .unwrap();
        let id = sandbox.id().to_string();
        let label = sandbox.host_label().expect("a label");
        assert!(crate::run_hosts::plain_label(&label) && label.len() == 16);
        let body = e2b.vm(&id, |vm| vm.body.clone());
        // The MCP server is reached through the model proxy's /mcp: its shared name is gone.
        assert_eq!(
            body["network"]["allowOut"],
            json!([
                format!("{label}.models.otterflo.example"),
                format!("{label}.git.otterflo.example")
            ])
        );
        assert_eq!(body["metadata"][HOST_LABEL_KEY], json!(label));
        let hosts = String::from_utf8(e2b.file(&id, "/etc/hosts").unwrap().content).unwrap();
        assert!(
            hosts.contains(&format!("203.0.113.10 {label}.models.otterflo.example")),
            "{hosts}"
        );
        assert!(!hosts.contains("mcp.otterflo.example"), "{hosts}");
        // Another sandbox gets another label.
        let other = provider
            .create(options(SandboxNetwork::Internal))
            .await
            .unwrap();
        assert_ne!(other.host_label().unwrap(), label);
        // Resumed, it keeps its own.
        let again = provider.connect_sandbox(&id).await.unwrap();
        assert_eq!(again.host_label().as_deref(), Some(label.as_str()));
        // Off (the default): no label, and the shared names.
        let (plain_e2b, plain) = fake().await;
        let unlabeled = plain
            .create(options(SandboxNetwork::Internal))
            .await
            .unwrap();
        assert_eq!(unlabeled.host_label(), None);
        assert!(
            plain_e2b
                .vm(unlabeled.id(), |vm| vm
                    .metadata
                    .get(HOST_LABEL_KEY)
                    .cloned())
                .is_none()
        );
    }

    #[tokio::test]
    async fn pins_a_host_again_in_place_of_its_old_line() {
        let (e2b, provider) = fake().await;
        let sandbox = provider
            .create_sandbox(options(SandboxNetwork::Internal))
            .await
            .unwrap();
        // A sandbox from a dependency cache's snapshot has the build's pins already.
        sandbox
            .pin_hosts(&[("models.otterflo.example".into(), "203.0.113.99".into())])
            .await
            .unwrap();
        let hosts =
            String::from_utf8(e2b.file(sandbox.id(), "/etc/hosts").unwrap().content).unwrap();
        assert_eq!(
            hosts.matches("models.otterflo.example").count(),
            1,
            "{hosts}"
        );
        assert!(
            hosts.contains("203.0.113.99 models.otterflo.example"),
            "{hosts}"
        );
        assert!(
            hosts.contains("203.0.113.11 mcp.otterflo.example"),
            "{hosts}"
        );
    }

    #[tokio::test]
    async fn gives_egress_the_internet_and_none_nothing() {
        let (e2b, provider) = fake().await;
        let egress = provider
            .create(options(SandboxNetwork::Egress))
            .await
            .unwrap();
        let body = e2b.vm(egress.id(), |vm| vm.body.clone());
        assert_eq!(body["allow_internet_access"], json!(true));
        assert!(body["network"].get("allowOut").is_none());
        assert_eq!(
            e2b.vm(egress.id(), |vm| vm.metadata[NETWORK_KEY].clone()),
            "egress"
        );
        // No hosts to pin: after the lockdown comes the workdir check.
        assert!(e2b.vm(egress.id(), |vm| {
            vm.commands[0].1[2].starts_with("passwd -l user")
        }));
        assert!(e2b.vm(egress.id(), |vm| vm.commands[1].1[2].starts_with("id -u")));
        let none = provider
            .create(options(SandboxNetwork::None))
            .await
            .unwrap();
        let body = e2b.vm(none.id(), |vm| vm.body.clone());
        assert_eq!(body["allow_internet_access"], json!(false));
        assert_eq!(body["network"]["dnsServers"], json!([]));
    }

    #[tokio::test]
    async fn asks_for_limits_only_when_a_run_names_them() {
        let (e2b, provider) = fake().await;
        let sandbox = provider
            .create(CreateOptions {
                limits: Some(Limits {
                    cpus: 1.5,
                    memory_mb: 4096,
                    pids: 64,
                }),
                ..options(SandboxNetwork::Egress)
            })
            .await
            .unwrap();
        let body = e2b.vm(sandbox.id(), |vm| vm.body.clone());
        assert_eq!(
            (body["cpuCount"].clone(), body["memoryMB"].clone()),
            (json!(2), json!(4096))
        );
    }

    #[tokio::test]
    async fn says_plainly_when_a_template_is_missing_or_the_key_is_wrong() {
        let (e2b, provider) = fake().await;
        let error = provider
            .create(CreateOptions {
                image: "otterflo-claude-code:0.109.1".into(),
                ..options(SandboxNetwork::Egress)
            })
            .await
            .err()
            .unwrap();
        assert_eq!(error.code, ErrorCode::ImageMissing);
        assert!(
            error.message.contains("otterflo-claude-code:0.109.1"),
            "{}",
            error.message
        );
        let wrong = E2bProvider::new(E2bSettings {
            api_key: "e2b_wrong".into(),
            ..e2b.settings()
        })
        .unwrap();
        let error = wrong
            .create(options(SandboxNetwork::Egress))
            .await
            .err()
            .unwrap();
        assert_eq!(error.status, Some(401));
        assert!(!error.message.contains("e2b_wrong"), "{}", error.message);
        assert!(e2b.with(|s| s.vms.is_empty()));
    }

    #[tokio::test]
    async fn waits_out_a_rate_limit_when_making_sandboxes() {
        let (e2b, provider) = fake().await;
        e2b.fail(
            "POST /v2/sandboxes",
            429,
            json!({ "code": 429, "message": "rate limit" }),
        );
        e2b.fail(
            "POST /v2/sandboxes",
            503,
            json!({ "code": 503, "message": "no capacity" }),
        );
        provider
            .create(options(SandboxNetwork::Egress))
            .await
            .unwrap();
        let creates = e2b.with(|s| {
            s.calls
                .iter()
                .filter(|c| *c == "POST /v2/sandboxes")
                .count()
        });
        assert_eq!(creates, 3);
    }

    #[tokio::test]
    async fn removes_a_sandbox_that_fails_to_get_ready() {
        let e2b = FakeE2b::start().await;
        e2b.template(TEMPLATE);
        // No address for its hosts and no DNS for them: it can't be internal.
        let provider = E2bProvider::new(E2bSettings {
            public: Some(PublicUrls {
                model_proxy: "https://models.otterflo.invalid".into(),
                mcp: "https://mcp.otterflo.invalid/mcp".into(),
                git_proxy: None,
                storage_proxy: None,
                registry_proxy: None,
            }),
            addresses: BTreeMap::new(),
            ..e2b.settings()
        })
        .unwrap();
        let error = provider
            .create(options(SandboxNetwork::Internal))
            .await
            .err()
            .unwrap();
        assert_eq!(error.code, ErrorCode::NoNetwork);
        // Refused before anything was made.
        assert!(
            e2b.with(|s| s.vms.is_empty() && !s.calls.iter().any(|c| c == "POST /v2/sandboxes"))
        );
    }

    #[tokio::test]
    async fn runs_commands_with_cwd_env_stdin_and_exit_codes() {
        let (e2b, provider) = fake().await;
        let sandbox = provider
            .create(options(SandboxNetwork::Egress))
            .await
            .unwrap();
        let echoed = sandbox
            .exec(
                &crate::sandbox::command(&["echo", "hello", "there"]),
                ExecOptions::default(),
            )
            .await
            .unwrap();
        assert_eq!(
            (echoed.exit_code, echoed.stdout_text()),
            (0, "hello there\n".to_string())
        );
        let piped = sandbox
            .exec(
                &crate::sandbox::command(&["cat"]),
                ExecOptions {
                    stdin: Some(b"from stdin\0with a NUL".to_vec()),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(piped.stdout, b"from stdin\0with a NUL".to_vec());
        let failed = sandbox
            .exec(&crate::sandbox::command(&["false"]), ExecOptions::default())
            .await
            .unwrap();
        assert_eq!((failed.exit_code, failed.stderr.as_str()), (1, "failed\n"));
        let missing = sandbox
            .exec(&crate::sandbox::command(&["nope"]), ExecOptions::default())
            .await
            .unwrap();
        assert_eq!(missing.exit_code, 127);
        // Runs as the template's user, in the workdir unless told otherwise.
        let commands = e2b.vm(sandbox.id(), |vm| vm.commands.clone());
        assert!(commands.iter().skip(1).all(|(user, _)| user == "agent"));
        assert!(
            sandbox
                .exec(&[], ExecOptions::default())
                .await
                .err()
                .unwrap()
                .message
                .contains("empty")
        );
    }

    #[tokio::test]
    async fn wraps_commands_with_a_timeout_and_keeps_at_most_the_output_limit() {
        let e2b = FakeE2b::start().await;
        e2b.template(TEMPLATE);
        let provider = E2bProvider::new(E2bSettings {
            max_output_bytes: 8,
            ..e2b.settings()
        })
        .unwrap();
        let sandbox = provider
            .create(options(SandboxNetwork::Egress))
            .await
            .unwrap();
        let slow = sandbox
            .exec(
                &crate::sandbox::command(&["sleep", "60"]),
                ExecOptions {
                    timeout: Some(Duration::from_millis(1500)),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(slow.exit_code, 124);
        assert!(
            slow.stderr.contains("Stopped after 2 seconds."),
            "{}",
            slow.stderr
        );
        let wrapped = e2b.vm(sandbox.id(), |vm| vm.commands.last().unwrap().1.clone());
        assert_eq!(&wrapped[..4], &["timeout", "-k", "5", "2"]);
        let long = sandbox
            .exec(
                &crate::sandbox::command(&["printf", "0123456789abcdef"]),
                ExecOptions::default(),
            )
            .await
            .unwrap();
        assert_eq!(long.stdout, b"01234567".to_vec());
        assert!(long.truncated && long.stderr.contains("Output was cut at 8 bytes."));
    }

    #[tokio::test]
    async fn writes_files_owned_by_the_sandbox_user_or_by_root_when_read_only() {
        let (e2b, provider) = fake().await;
        let sandbox = provider
            .create(options(SandboxNetwork::Egress))
            .await
            .unwrap();
        sandbox
            .write_files(vec![
                SandboxFile::new("notes/a.md", "hello"),
                SandboxFile {
                    mode: Some(0o755),
                    ..SandboxFile::new("/workspace/run.sh", "#!/bin/sh\n")
                },
                SandboxFile::read_only("/etc/claude-code/managed-settings.json", "{}"),
            ])
            .await
            .unwrap();
        let id = sandbox.id().to_string();
        let note = e2b.file(&id, "/workspace/notes/a.md").unwrap();
        assert_eq!(
            (note.content.as_slice(), note.mode, note.uid, note.gid),
            (&b"hello"[..], 0o644, AGENT_UID, AGENT_UID)
        );
        assert_eq!(e2b.file(&id, "/workspace/run.sh").unwrap().mode, 0o755);
        let settings = e2b
            .file(&id, "/etc/claude-code/managed-settings.json")
            .unwrap();
        assert_eq!(
            (settings.mode, settings.uid, settings.gid),
            (0o640, 0, AGENT_UID)
        );
        // The staged archive is gone; the folders were made as the sandbox user, the archive
        // unpacked as root.
        assert!(e2b.vm(&id, |vm| {
            !vm.files
                .keys()
                .any(|p| p.starts_with("/tmp/.otterflo-files-"))
        }));
        let commands = e2b.vm(&id, |vm| vm.commands.clone());
        let mkdir = commands.iter().find(|(_, c)| c[0] == "mkdir").unwrap();
        assert_eq!(mkdir.0, "agent");
        assert!(mkdir.1.contains(&"/workspace/notes".to_string()));
        assert!(!mkdir.1.contains(&"/etc/claude-code".to_string()));
        assert_eq!(
            commands
                .iter()
                .find(|(_, c)| c[0] == "sh" && c[2].starts_with("tar -x"))
                .unwrap()
                .0,
            "root"
        );
        assert!(
            sandbox
                .write_files(vec![SandboxFile::new("/", "x")])
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn reads_a_file_only_up_to_its_limit() {
        let (e2b, provider) = fake().await;
        let sandbox = provider
            .create(options(SandboxNetwork::Egress))
            .await
            .unwrap();
        sandbox
            .write_files(vec![SandboxFile::new("big.txt", vec![b'x'; 4096])])
            .await
            .unwrap();
        assert_eq!(
            sandbox.read_file("big.txt", 4096).await.unwrap().len(),
            4096
        );
        assert_eq!(
            sandbox.read_file("big.txt", 100).await.err().unwrap().code,
            ErrorCode::TooLarge
        );
        assert_eq!(
            sandbox
                .read_file("missing.txt", 100)
                .await
                .err()
                .unwrap()
                .code,
            ErrorCode::NotFound
        );
        let folder = sandbox.read_file("/workspace", 100).await.err().unwrap();
        assert!(folder.message.contains("not a file"), "{}", folder.message);
        let _ = e2b;
    }

    #[tokio::test]
    async fn starts_a_process_with_open_streams_and_ordered_stdin() {
        let (_e2b, provider) = fake().await;
        let sandbox = provider
            .create(options(SandboxNetwork::Egress))
            .await
            .unwrap();
        let mut process = sandbox
            .spawn(&crate::sandbox::command(&["cat"]), None, &BTreeMap::new())
            .await
            .unwrap();
        for line in ["one\n", "two\n", "three\n"] {
            process.stdin.write_all(line.as_bytes()).await.unwrap();
            process.stdin.flush().await.unwrap();
        }
        let mut seen = Vec::new();
        while seen.len() < 14 {
            let chunk = tokio::time::timeout(Duration::from_secs(5), process.stdout.recv())
                .await
                .unwrap()
                .unwrap();
            seen.extend_from_slice(&chunk);
        }
        assert_eq!(String::from_utf8(seen).unwrap(), "one\ntwo\nthree\n");
        process.stdin.shutdown().await.unwrap();
        drop(process.stdin);
        let code = tokio::time::timeout(Duration::from_secs(5), process.exit)
            .await
            .unwrap();
        assert_eq!(code, 0);
    }

    #[tokio::test]
    async fn pauses_and_connects_again_by_id() {
        let (e2b, provider) = fake().await;
        assert_eq!(
            provider.capabilities(),
            ProviderCapabilities {
                pause: true,
                memory_snapshot: true
            }
        );
        let sandbox = provider
            .create(options(SandboxNetwork::Internal))
            .await
            .unwrap();
        let id = sandbox.id().to_string();
        sandbox.pause().await.unwrap();
        // Twice is fine; a paused sandbox runs nothing.
        sandbox.pause().await.unwrap();
        assert_eq!(
            e2b.vm(&id, |vm| (vm.state.clone(), vm.pauses)),
            ("paused".to_string(), 1)
        );
        let refused = sandbox
            .exec(&crate::sandbox::command(&["true"]), ExecOptions::default())
            .await;
        assert!(refused.err().unwrap().message.contains("paused"));
        let again = provider.connect(&id).await.unwrap();
        assert_eq!(again.id(), id);
        assert_eq!(again.workdir(), "/workspace");
        assert_eq!(
            e2b.vm(&id, |vm| (vm.state.clone(), vm.resumes)),
            ("running".to_string(), 1)
        );
        assert_eq!(
            e2b.vm(&id, |vm| vm.body["lastConnect"].clone()),
            json!({ "timeout": 300 })
        );
        let echoed = again
            .exec(
                &crate::sandbox::command(&["echo", "back"]),
                ExecOptions::default(),
            )
            .await
            .unwrap();
        assert_eq!(echoed.stdout_text(), "back\n");
        // Connecting to a running one doesn't resume it.
        provider.connect(&id).await.unwrap();
        assert_eq!(e2b.vm(&id, |vm| vm.resumes), 1);
    }

    #[tokio::test]
    async fn pausing_waits_out_a_busy_node_and_a_paused_sandbox_counts_as_paused() {
        let (e2b, provider) = fake().await;
        let sandbox = provider
            .create(options(SandboxNetwork::Egress))
            .await
            .unwrap();
        e2b.fail(
            "POST /sandboxes/pause",
            503,
            json!({ "code": 503, "message": "busy" }),
        );
        sandbox.pause().await.unwrap();
        assert_eq!(e2b.vm(sandbox.id(), |vm| vm.state.clone()), "paused");
        // Paused elsewhere (by E2B's auto-pause): E2B answers 409, and that is paused.
        let other = provider
            .create(options(SandboxNetwork::Egress))
            .await
            .unwrap();
        e2b.vm(other.id(), |vm| vm.state = "paused".into());
        other.pause().await.unwrap();
    }

    #[tokio::test]
    async fn connect_finds_only_this_runners_sandboxes_and_says_when_they_are_gone() {
        let (e2b, provider) = fake().await;
        let error = provider.connect("sbx9999").await.err().unwrap();
        assert_eq!(error.code, ErrorCode::NotFound);
        let sandbox = provider
            .create(options(SandboxNetwork::Egress))
            .await
            .unwrap();
        let id = sandbox.id().to_string();
        e2b.vm(&id, |vm| {
            vm.metadata.remove(SANDBOX_LABEL);
        });
        assert_eq!(
            provider.connect(&id).await.err().unwrap().code,
            ErrorCode::NotFound
        );
        let other = provider
            .create(options(SandboxNetwork::Egress))
            .await
            .unwrap();
        other.stop().await.unwrap();
        assert_eq!(
            provider.connect(other.id()).await.err().unwrap().code,
            ErrorCode::NotFound
        );
        let paused = provider
            .create(options(SandboxNetwork::Egress))
            .await
            .unwrap();
        paused.pause().await.unwrap();
        paused.stop().await.unwrap();
        assert_eq!(
            provider.connect(paused.id()).await.err().unwrap().code,
            ErrorCode::NotFound
        );
        assert_eq!(
            paused.pause().await.err().unwrap().message,
            "The sandbox has stopped."
        );
    }

    #[tokio::test]
    async fn resumes_from_its_disk_a_snapshot_e2b_cant_restore_with_memory() {
        let (e2b, provider) = fake().await;
        let sandbox = provider
            .create(options(SandboxNetwork::Egress))
            .await
            .unwrap();
        let id = sandbox.id().to_string();
        sandbox.pause().await.unwrap();
        e2b.fail(
            "POST /v2/sandboxes/connect",
            409,
            json!({ "code": 409, "message": "guest agent unresponsive at pause", "error_code": GUEST_UNRESPONSIVE }),
        );
        provider.connect(&id).await.unwrap();
        assert_eq!(
            e2b.vm(&id, |vm| vm.body["lastConnect"].clone()),
            json!({ "timeout": 300, "memory": false })
        );
    }

    #[tokio::test]
    async fn stops_once_and_a_gone_sandbox_is_stopped() {
        let (e2b, provider) = fake().await;
        let sandbox = provider
            .create(options(SandboxNetwork::Egress))
            .await
            .unwrap();
        let id = sandbox.id().to_string();
        sandbox.stop().await.unwrap();
        sandbox.stop().await.unwrap();
        assert!(e2b.with(|s| !s.vms.contains_key(&id)));
        let deletes = e2b.with(|s| s.calls.iter().filter(|c| c.starts_with("DELETE")).count());
        assert_eq!(deletes, 1);
        let error = sandbox
            .exec(&crate::sandbox::command(&["true"]), ExecOptions::default())
            .await;
        assert!(error.err().unwrap().message.contains("stopped"));
        // Removed by someone else first: still fine.
        let other = provider
            .create(options(SandboxNetwork::Egress))
            .await
            .unwrap();
        provider.kill(other.id()).await.unwrap();
        other.stop().await.unwrap();
    }

    #[tokio::test]
    async fn keeps_a_sandbox_by_its_time_to_live_and_the_sweep_leaves_it_alone() {
        let (e2b, provider) = fake().await;
        let kept = provider
            .create(options(SandboxNetwork::Egress))
            .await
            .unwrap();
        let plain = provider
            .create(options(SandboxNetwork::Egress))
            .await
            .unwrap();
        let theirs = provider
            .create(CreateOptions {
                labels: BTreeMap::from([("dev.otterflo.run".to_string(), "run-2".to_string())]),
                ..options(SandboxNetwork::Egress)
            })
            .await
            .unwrap();
        let hour = chrono::Utc::now().timestamp_millis() + 3_600_000;
        kept.keep_until(hour).await.unwrap();
        assert_eq!(
            e2b.vm(kept.id(), |vm| (vm.timeout, vm.paused_retention)),
            (3600, Some(3600))
        );
        let removed = provider
            .remove_where(&BTreeMap::from([(
                "dev.otterflo.run".to_string(),
                "run-1".to_string(),
            )]))
            .await
            .unwrap();
        assert_eq!(removed, 1);
        let left: Vec<String> = e2b.with(|s| s.vms.keys().cloned().collect());
        assert!(left.contains(&kept.id().to_string()) && left.contains(&theirs.id().to_string()));
        assert!(!left.contains(&plain.id().to_string()));
        assert!(provider.remove_where(&BTreeMap::new()).await.is_err());
    }

    #[tokio::test]
    async fn leaves_live_sessions_sandboxes_when_it_removes_what_a_runner_left_behind() {
        let (e2b, provider) = fake().await;
        let with_session = |session: &str| CreateOptions {
            labels: BTreeMap::from([
                ("dev.otterflo.runner".to_string(), "runner-1".to_string()),
                (
                    crate::sessions::SESSION_LABEL.to_string(),
                    session.to_string(),
                ),
            ]),
            ..options(SandboxNetwork::Egress)
        };
        let live = provider.create(with_session("session-live")).await.unwrap();
        let ended = provider
            .create(with_session("session-ended"))
            .await
            .unwrap();
        let run = provider
            .create(CreateOptions {
                labels: BTreeMap::from([(
                    "dev.otterflo.runner".to_string(),
                    "runner-1".to_string(),
                )]),
                ..options(SandboxNetwork::Egress)
            })
            .await
            .unwrap();
        let removed = provider
            .remove_left_behind(
                &BTreeMap::from([("dev.otterflo.runner".to_string(), "runner-1".to_string())]),
                &std::collections::HashSet::from(["session-live".to_string()]),
            )
            .await
            .unwrap();
        assert_eq!(removed, 2);
        let left: Vec<String> = e2b.with(|s| s.vms.keys().cloned().collect());
        assert_eq!(left, vec![live.id().to_string()]);
        let _ = (ended, run);
    }

    #[tokio::test]
    async fn lists_by_metadata_across_pages() {
        let (e2b, provider) = fake().await;
        e2b.with(|s| s.page = 2);
        let mut ids = Vec::new();
        for _ in 0..5 {
            ids.push(
                provider
                    .create(options(SandboxNetwork::Egress))
                    .await
                    .unwrap()
                    .id()
                    .to_string(),
            );
        }
        let found = provider
            .list(&BTreeMap::from([(
                "dev.otterflo.run".to_string(),
                "run-1".to_string(),
            )]))
            .await
            .unwrap();
        let mut found: Vec<String> = found.into_iter().map(|s| s.sandbox_id).collect();
        found.sort();
        assert_eq!(found, ids);
        let pages = e2b.with(|s| s.calls.iter().filter(|c| *c == "GET /v2/sandboxes").count());
        assert_eq!(pages, 3);
    }

    #[tokio::test]
    async fn renews_a_held_sandboxs_time_to_live_until_it_pauses() {
        let e2b = FakeE2b::start().await;
        e2b.template(TEMPLATE);
        let provider = E2bProvider::new(E2bSettings {
            timeout_seconds: 3,
            ..e2b.settings()
        })
        .unwrap();
        let sandbox = provider
            .create(options(SandboxNetwork::Egress))
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(2300)).await;
        let renewals = || e2b.with(|s| s.calls.iter().filter(|c| c.ends_with("/timeout")).count());
        assert!(renewals() >= 2, "{}", renewals());
        sandbox.pause().await.unwrap();
        let after = renewals();
        tokio::time::sleep(Duration::from_millis(1300)).await;
        assert_eq!(renewals(), after);
    }

    #[tokio::test]
    async fn knows_which_templates_are_built_and_whether_e2b_answers() {
        let (e2b, provider) = fake().await;
        assert!(provider.ping().await);
        assert!(provider.has_template(TEMPLATE).await.unwrap());
        assert!(
            !provider
                .has_template("otterflo-opencode:9.9.9")
                .await
                .unwrap()
        );
        assert!(
            !provider
                .has_template("otterflo-claude-code:0.109.1")
                .await
                .unwrap()
        );
        e2b.template("otterflo-agent");
        assert!(provider.has_template("otterflo-agent").await.unwrap());
        assert!(provider.address().starts_with("E2B at http://127.0.0.1:"));
        let down = E2bProvider::new(E2bSettings {
            api_url: "http://127.0.0.1:9".into(),
            ..e2b.settings()
        })
        .unwrap();
        assert!(!down.ping().await);
    }

    #[test]
    fn reads_its_settings_and_never_says_the_key() {
        let vars = |pairs: &[(&str, &str)]| -> HashMap<String, String> {
            pairs
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect()
        };
        let read = |vars: &HashMap<String, String>| {
            let mut problems = Vec::new();
            let var = |name: &str| vars.get(name).cloned().filter(|v| !v.is_empty());
            (E2bSettings::from_vars(&var, &mut problems), problems)
        };
        let (settings, problems) = read(&vars(&[]));
        assert!(settings.is_none());
        assert!(problems.iter().any(|p| p.starts_with("E2B_API_KEY")));
        assert!(
            problems
                .iter()
                .any(|p| p.starts_with("MODEL_PROXY_PUBLIC_URL"))
        );
        assert!(
            problems
                .iter()
                .any(|p| p.starts_with("SANDBOX_MCP_PUBLIC_URL"))
        );
        let good = vars(&[
            ("E2B_API_KEY", "e2b_secret_value"),
            ("MODEL_PROXY_PUBLIC_URL", "https://models.otterflo.example/"),
            ("SANDBOX_MCP_PUBLIC_URL", "https://mcp.otterflo.example/mcp"),
        ]);
        let (settings, problems) = read(&good);
        assert!(problems.is_empty(), "{problems:?}");
        let settings = settings.unwrap();
        assert_eq!(settings.api_url, DEFAULT_API_URL);
        assert_eq!(
            (
                settings.timeout_seconds,
                settings.max_timeout_seconds,
                settings.paused_retention_seconds
            ),
            (900, 3600, 604_800)
        );
        let public = settings.public.clone().unwrap();
        assert_eq!(public.model_proxy, "https://models.otterflo.example");
        assert_eq!(
            public.hosts(),
            vec!["models.otterflo.example", "mcp.otterflo.example"]
        );
        assert!(!format!("{settings:?}").contains("e2b_secret_value"));
        for (name, value) in [
            ("MODEL_PROXY_PUBLIC_URL", "http://models.otterflo.example"),
            (
                "SANDBOX_MCP_PUBLIC_URL",
                "https://mcp.otterflo.example:8443/mcp",
            ),
            ("GIT_PROXY_PUBLIC_URL", "git.otterflo.example"),
            (
                "STORAGE_PROXY_PUBLIC_URL",
                "https://storage.otterflo.example:4312",
            ),
            ("E2B_SANDBOX_TIMEOUT_SECONDS", "10"),
            ("E2B_PAUSED_RETENTION_SECONDS", "60"),
            ("E2B_API_URL", "ftp://api"),
        ] {
            let mut bad = good.clone();
            bad.insert(name.into(), value.into());
            let (_, problems) = read(&bad);
            assert!(
                problems.iter().any(|p| p.starts_with(name)),
                "{name}: {problems:?}"
            );
            assert!(!problems.iter().any(|p| p.contains("e2b_secret_value")));
        }
        let mut with_git = good.clone();
        with_git.insert(
            "GIT_PROXY_PUBLIC_URL".into(),
            "https://git.otterflo.example".into(),
        );
        let (settings, _) = read(&with_git);
        assert_eq!(settings.unwrap().public.unwrap().hosts().len(), 3);
        // The storage proxy joins the hosts an internal sandbox reaches.
        let mut with_view = with_git.clone();
        with_view.insert(
            "STORAGE_PROXY_PUBLIC_URL".into(),
            "https://storage-proxy.otterflo.example/".into(),
        );
        let (settings, problems) = read(&with_view);
        assert!(problems.is_empty(), "{problems:?}");
        let public = settings.unwrap().public.unwrap();
        assert_eq!(
            public.storage_proxy.as_deref(),
            Some("https://storage-proxy.otterflo.example")
        );
        assert_eq!(
            public.hosts(),
            vec![
                "models.otterflo.example",
                "mcp.otterflo.example",
                "git.otterflo.example",
                "storage-proxy.otterflo.example"
            ]
        );
    }

    #[test]
    fn decodes_connect_envelopes_and_process_events() {
        assert_eq!(
            parse_event(br#"{"event":{"start":{"pid":42}}}"#),
            Event::Start(42)
        );
        assert_eq!(
            parse_event(br#"{"event":{"data":{"stdout":"aGk="}}}"#),
            Event::Stdout(Bytes::from_static(b"hi"))
        );
        assert_eq!(
            parse_event(br#"{"event":{"end":{"exited":true}}}"#),
            Event::End {
                exit_code: 0,
                error: None
            }
        );
        assert_eq!(
            parse_event(br#"{"event":{"end":{"exitCode":-1,"error":"signal: killed"}}}"#),
            Event::End {
                exit_code: -1,
                error: Some("signal: killed".into())
            }
        );
        assert_eq!(parse_event(br#"{"event":{"keepalive":{}}}"#), Event::Other);
        let framed = envelope(&json!({ "a": 1 }));
        assert_eq!(&framed[..5], &[0, 0, 0, 0, 7]);
        assert_eq!(basic("root"), "Basic cm9vdDo=");
        assert_eq!(
            metadata_query(&BTreeMap::from([(
                "dev.otterflo.run".to_string(),
                "a b&c".to_string()
            )])),
            "dev.otterflo.run=a+b%26c"
        );
    }
}
