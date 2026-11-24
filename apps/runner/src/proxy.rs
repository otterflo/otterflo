//! The model proxy: how agents in sandboxes call models without ever holding a real key
//! (contracts/agent-runs.md, "Model proxy").
//!
//! Each run gets a random token (`ofp_…`) and a base URL. The agent sends its model calls here
//! with the token as its API key. The proxy checks the token, puts the run's model (or its fast
//! model) in the call, adds the real key and forwards the call, streaming the answer back as it
//! comes and reading the token counts on the way.
//!
//! The budget can't be overspent:
//! - A run has at most [`MAX_IN_FLIGHT`] model calls going at once; more wait for a place.
//! - Before a call goes out, the proxy reserves its worst case: its `max_tokens` (or
//!   [`DEFAULT_MAX_OUTPUT_TOKENS`] when it names none) at the model's highest output rate, plus
//!   its input, estimated from its size. A call goes only while what the run spent plus what
//!   its calls in flight reserved stays within the budget. When it doesn't, the call waits for
//!   the calls in flight; with none left, it is refused and the run stops at its limit.
//! - A run that spends the workspace's money ([`Lending`]) must also have borrowed what its
//!   calls may cost from the workspace's monthly budgets: when it hasn't, it borrows the
//!   difference, at least a slice, one borrow at a time (contracts/spend.md, "Slices"). A refused
//!   slice lets the calls in flight finish and starts no other; then the run stops, naming the
//!   budget.
//! - A successful call whose final counts the proxy could not read (an answer it can't parse, a
//!   stream cut short) counts at its worst case. Nothing goes through uncounted.
//!
//! The provider can't reach the internet for the sandbox: the proxy lets through only the call
//! fields, tools and content it knows (`calls.rs`), and only the headers it needs.
//!
//! Tokens live in this process only, never in Redis or the database, and stop working when the
//! run ends.

use crate::calls::{self, Allowance, Entries, Shape};
use crate::endpoints::{is_private, is_private_literal, private_message};
use crate::prices::{
    CACHE_WRITE_1H, CustomPrice, StepUsage, highest_rates_with, web_search_dollars,
};
use crate::usage::{Reading, UsageReader};
use async_trait::async_trait;
use axum::body::{Body, Bytes};
use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use base64::Engine;
use futures::Stream;
use serde::de::{Deserializer, MapAccess, Visitor};
use serde_json::value::RawValue;
use std::collections::HashMap;
use std::fmt;
use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};
use std::time::Duration;
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;

pub const TOKEN_PREFIX: &str = "ofp_";
/// Model calls one run may have going at once. More wait for a place.
pub const MAX_IN_FLIGHT: usize = 4;
/// The output a call that names no limit is reserved for.
pub const DEFAULT_MAX_OUTPUT_TOKENS: u64 = 128_000;
/// A call's input tokens are reserved as its size in bytes divided by this.
pub const BYTES_PER_INPUT_TOKEN: u64 = 4;
const MAX_BODY_BYTES: usize = 32 * 1024 * 1024;
/// A model call that sends nothing for this long is cut off.
const IDLE: Duration = Duration::from_secs(10 * 60);

/// Response headers not passed back: hop-by-hop ones, and cookies.
const DROPPED_RESPONSE_HEADERS: [&str; 6] = [
    "connection",
    "keep-alive",
    "transfer-encoding",
    "content-length",
    "set-cookie",
    "upgrade",
];

/// The API an agent speaks to its model.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Api {
    /// Anthropic Messages. The base URL is the API root, without /v1.
    Anthropic,
    /// OpenAI-style: Chat Completions and Responses. The base URL ends in /v1.
    OpenAi,
}

/// Where a run's model calls go.
#[derive(Clone)]
pub struct ProxyRoute {
    pub api: Api,
    /// The run's model provider, for prices: `anthropic`, `openai`, `mistral`, `openai-compatible`.
    pub provider: String,
    pub base_url: String,
    /// The real key. It never leaves this process. None for endpoints that take none.
    pub api_key: Option<String>,
    /// Every call is made with it, whatever the agent asked for, except calls for `fast_model`.
    pub model: String,
    /// The model for the agent's small, quick calls, on the same provider.
    pub fast_model: Option<String>,
    /// The workspace's prices for the provider's models the runner's table doesn't have.
    pub prices: Vec<CustomPrice>,
}

impl fmt::Debug for ProxyRoute {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ProxyRoute")
            .field("api", &self.api)
            .field("provider", &self.provider)
            .field("base_url", &self.base_url)
            .field("api_key", &self.api_key.as_ref().map(|_| "[hidden]"))
            .field("model", &self.model)
            .field("fast_model", &self.fast_model)
            .field("prices", &self.prices)
            .finish()
    }
}

/// The run's side of the accounting: its spend so far and its budget.
pub trait Meter: Send + Sync {
    /// What the run spent so far, in cents. None once a call's model had no price: the run's
    /// cost is unknown then, and only its time budget applies.
    fn spent_cents(&self) -> Option<f64>;
    fn budget_cents(&self) -> f64;
    /// Counts a finished call, priced at the model that made it.
    fn count(&self, usage: StepUsage, model: &str);
    /// Why the run's calls are refused now (its budget is spent, or it stopped), or None.
    fn refusal(&self) -> Option<String>;
    /// The run's next call could go past its budget, with nothing else in flight: it stops.
    fn stop_ahead_of_budget(&self);
    /// A monthly budget refused the run's slice, and its calls in flight are done: it stops, with
    /// `summary` (such as "Marketing's budget for November is spent.") in its summary.
    fn stop_for_spend(&self, summary: &str) {
        let _ = summary;
        self.stop_ahead_of_budget();
    }
}

/// Why a slice was refused: what the waiting call answers the agent, and the line for the run's
/// summary.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Refusal {
    pub message: String,
    pub summary: String,
}

/// Where a run borrows its money: the API's ledger (`POST /internal/runs/:runId/spend/borrow`).
#[async_trait]
pub trait Lender: Send + Sync {
    /// Borrows at least `min_cents`, up to `want_cents`, reporting `spent_cents` so far. Returns
    /// what was granted: never less than `min_cents`.
    async fn borrow(
        &self,
        spent_cents: f64,
        min_cents: f64,
        want_cents: f64,
    ) -> Result<f64, Refusal>;
}

/// A run that spends the workspace's money borrows it in slices of at least `slice_cents`.
#[derive(Clone)]
pub struct Lending {
    pub lender: Arc<dyn Lender>,
    pub slice_cents: f64,
}

pub struct ProxyRun {
    pub run_id: String,
    pub route: ProxyRoute,
    pub meter: Arc<dyn Meter>,
    /// The run may use the web: its webfetch rule is Allowed and the server allows the internet.
    /// Only then do the provider's web search and fetch go through.
    pub web: bool,
    /// Where the run borrows its money. None: only its own budget applies.
    pub lending: Option<Lending>,
}

#[derive(Default)]
struct Flight {
    calls: usize,
    reserved_cents: f64,
}

/// What a run borrowed from the workspace's budgets.
#[derive(Default)]
struct Credit {
    borrowed_cents: f64,
    /// A slice was refused: no call starts any more.
    refused: Option<Refusal>,
}

struct Entry {
    run: ProxyRun,
    flight: Mutex<Flight>,
    credit: Mutex<Credit>,
    /// One borrow at a time for the run.
    borrowing: tokio::sync::Mutex<()>,
    settled: Notify,
    closed: CancellationToken,
}

struct Inner {
    runs: Mutex<HashMap<String, Arc<Entry>>>,
    base: String,
    allow_private: bool,
    client: reqwest::Client,
    relay: Option<Arc<dyn McpRelay>>,
}

/// The path a remote runner's sandboxes reach the Otterflo MCP server on, through this proxy.
pub const MCP_RELAY_PATH: &str = "/mcp";

/// A remote runner's MCP relay (contracts/remote-runners.md, "The MCP relay"): sandboxes on a
/// remote runner reach this proxy and nothing else, so it also answers `/mcp` and relays the
/// call to the API with the run's lease. Server runners have none: their sandboxes reach the
/// MCP gateway.
#[async_trait]
pub trait McpRelay: Send + Sync {
    async fn relay(&self, request: Request) -> Response;
}

pub struct ModelProxy {
    inner: Arc<Inner>,
    addr: SocketAddr,
    shutdown: CancellationToken,
}

pub struct ProxyOptions {
    pub host: String,
    /// 0 picks a free port (tests).
    pub port: u16,
    /// The proxy as sandboxes reach it, such as http://models.otterflo.internal:4310. Default: where it listens.
    pub public_url: Option<String>,
    /// ALLOW_PRIVATE_MODEL_ENDPOINTS: when false, calls to private addresses are refused when connecting.
    pub allow_private: bool,
    /// A remote runner's MCP relay, answered on [`MCP_RELAY_PATH`]. None on server runners.
    pub relay: Option<Arc<dyn McpRelay>>,
}

/// A token and where to send calls with it.
pub struct Opened {
    pub token: String,
    pub base_url: String,
}

impl ModelProxy {
    pub async fn start(options: ProxyOptions) -> anyhow::Result<ModelProxy> {
        let listener = tokio::net::TcpListener::bind((options.host.as_str(), options.port)).await?;
        let addr = listener.local_addr()?;
        let mut client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(30))
            .read_timeout(IDLE);
        if !options.allow_private {
            // Checked when connecting, so a name can't point somewhere else after the check.
            client = client.dns_resolver(Arc::new(PublicOnly));
        }
        let local = format!("http://127.0.0.1:{}", addr.port());
        let base = options
            .public_url
            .unwrap_or_else(|| local.clone())
            .trim_end_matches('/')
            .to_string();
        let inner = Arc::new(Inner {
            runs: Mutex::new(HashMap::new()),
            base,
            allow_private: options.allow_private,
            client: client.build()?,
            relay: options.relay,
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
                tracing::warn!("Model proxy: {error}");
            }
        });
        Ok(ModelProxy {
            inner,
            addr,
            shutdown,
        })
    }

    /// Where the proxy listens, for tests.
    pub fn local_url(&self) -> String {
        format!("http://127.0.0.1:{}", self.addr.port())
    }

    /// Lets a run call models through the proxy. Returns its token, which the agent sends as its
    /// API key, and the base URL: the root for Anthropic (the agent adds /v1), the root plus /v1
    /// for OpenAI-style APIs.
    pub fn open(&self, run: ProxyRun) -> Opened {
        let mut bytes = [0u8; 32];
        aws_lc_rs::rand::fill(&mut bytes).expect("the system's random source works");
        let token = format!(
            "{TOKEN_PREFIX}{}",
            base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
        );
        let base_url = match run.route.api {
            Api::Anthropic => self.inner.base.clone(),
            Api::OpenAi => format!("{}/v1", self.inner.base),
        };
        let entry = Entry {
            run,
            flight: Mutex::new(Flight::default()),
            credit: Mutex::new(Credit::default()),
            borrowing: tokio::sync::Mutex::new(()),
            settled: Notify::new(),
            closed: CancellationToken::new(),
        };
        self.inner
            .runs
            .lock()
            .unwrap()
            .insert(token.clone(), Arc::new(entry));
        Opened { token, base_url }
    }

    /// Ends a run's token. Calls with it are refused from now on, and waiting ones give up.
    pub fn close(&self, token: &str) {
        if let Some(entry) = self.inner.runs.lock().unwrap().remove(token) {
            entry.closed.cancel();
        }
    }

    pub fn stop(&self) {
        let entries: Vec<Arc<Entry>> = self
            .inner
            .runs
            .lock()
            .unwrap()
            .drain()
            .map(|(_, entry)| entry)
            .collect();
        for entry in entries {
            entry.closed.cancel();
        }
        self.shutdown.cancel();
    }
}

impl Drop for ModelProxy {
    fn drop(&mut self) {
        self.shutdown.cancel();
    }
}

/// An error both SDKs read: Anthropic's shape, with `error.message` that OpenAI-style clients read too.
#[derive(Debug)]
struct ProxyError {
    status: StatusCode,
    kind: &'static str,
    message: String,
}

impl ProxyError {
    fn new(status: StatusCode, kind: &'static str, message: impl Into<String>) -> Self {
        Self {
            status,
            kind,
            message: message.into(),
        }
    }

    fn token() -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            "authentication_error",
            "This model token is not valid, or its run has ended.",
        )
    }

    fn private(host: &str) -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            "permission_error",
            private_message(host),
        )
    }
}

impl IntoResponse for ProxyError {
    fn into_response(self) -> Response {
        let body = serde_json::json!({ "type": "error", "error": { "type": self.kind, "code": self.kind, "message": self.message } });
        (
            self.status,
            [("content-type", "application/json")],
            body.to_string(),
        )
            .into_response()
    }
}

fn token_of(headers: &HeaderMap) -> Option<String> {
    if let Some(key) = headers.get("x-api-key").and_then(|v| v.to_str().ok())
        && key.starts_with(TOKEN_PREFIX)
    {
        return Some(key.trim().to_string());
    }
    let authorization = headers.get("authorization").and_then(|v| v.to_str().ok())?;
    let (scheme, token) = authorization.split_once(char::is_whitespace)?;
    let token = token.trim();
    (scheme.eq_ignore_ascii_case("bearer") && token.starts_with(TOKEN_PREFIX))
        .then(|| token.to_string())
}

/// A URL path with `.` and `..` segments resolved (also when written as `%2e`), as a URL
/// parser does, and without any leading `/v1`.
fn normalize_path(raw: &str) -> String {
    let mut segments: Vec<&str> = Vec::new();
    let parts: Vec<&str> = raw.split('/').skip(1).collect();
    let dots = |segment: &str| segment.replace("%2e", ".").replace("%2E", ".");
    let mut trailing = false;
    for (i, segment) in parts.iter().enumerate() {
        let last = i + 1 == parts.len();
        match dots(segment).as_str() {
            "." => trailing = last,
            ".." => {
                segments.pop();
                trailing = last;
            }
            _ => {
                segments.push(segment);
                trailing = false;
            }
        }
    }
    let mut path = format!("/{}", segments.join("/"));
    if trailing && !path.ends_with('/') {
        path.push('/');
    }
    // Agents add /v1 or not depending on their convention; both reach the same call.
    loop {
        if path == "/v1" {
            return "/".into();
        }
        match path.strip_prefix("/v1/") {
            Some(rest) => path = format!("/{rest}"),
            None => return path,
        }
    }
}

fn id_chars(value: &str, extra: &str) -> bool {
    !value.is_empty()
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || extra.contains(c))
}

/// What the proxy does with a call it forwards.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Forward {
    /// The shape of its body, which the proxy checks; None: it sends none.
    shape: Option<Shape>,
    /// A model call: it costs tokens, so it is reserved and counted.
    model_call: bool,
}

/// The calls the proxy forwards. Everything else is refused.
fn route(api: Api, method: &Method, path: &str) -> Option<Forward> {
    let post = method == Method::POST;
    let get = method == Method::GET;
    let plain = Forward {
        shape: None,
        model_call: false,
    };
    match api {
        Api::Anthropic => match path {
            "/messages" if post => Some(Forward {
                shape: Some(Shape::Messages),
                model_call: true,
            }),
            "/messages/count_tokens" if post => Some(Forward {
                shape: Some(Shape::Messages),
                model_call: false,
            }),
            "/models" if get => Some(plain),
            _ if get => path
                .strip_prefix("/models/")
                .filter(|id| id_chars(id, "._:-"))
                .map(|_| plain),
            _ => None,
        },
        Api::OpenAi => match path {
            "/chat/completions" if post => Some(Forward {
                shape: Some(Shape::ChatCompletions),
                model_call: true,
            }),
            "/responses" | "/responses/compact" if post => Some(Forward {
                shape: Some(Shape::Responses),
                model_call: true,
            }),
            "/models" if get => Some(plain),
            _ => {
                if let Some(rest) = path.strip_prefix("/responses/") {
                    if get && id_chars(rest, "_-") {
                        return Some(plain);
                    }
                    if post
                        && let Some(id) = rest.strip_suffix("/cancel")
                        && id_chars(id, "_-")
                    {
                        return Some(plain);
                    }
                    return None;
                }
                if get {
                    path.strip_prefix("/models/")
                        .filter(|id| id_chars(id, "._:/-"))
                        .map(|_| plain)
                } else {
                    None
                }
            }
        },
    }
}

/// A JSON object's top-level entries, in order, with their values as they were written.
struct TopLevel(Entries);

impl<'de> serde::Deserialize<'de> for TopLevel {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = TopLevel;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("a JSON object")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<TopLevel, A::Error> {
                let mut entries = Vec::new();
                while let Some((key, value)) = map.next_entry::<String, Box<RawValue>>()? {
                    entries.push((key, value));
                }
                Ok(TopLevel(entries))
            }
        }
        deserializer.deserialize_map(V)
    }
}

/// The body that goes out: the checked fields, in the agent's order, written afresh.
struct Outgoing(Vec<(String, serde_json::Value)>);

impl Outgoing {
    fn value(&self, key: &str) -> Option<&serde_json::Value> {
        self.0.iter().find(|(k, _)| k == key).map(|(_, v)| v)
    }

    fn set(&mut self, key: &str, value: serde_json::Value) {
        match self.0.iter_mut().find(|(k, _)| k == key) {
            Some(entry) => entry.1 = value,
            None => self.0.push((key.to_string(), value)),
        }
    }

    fn to_bytes(&self) -> Vec<u8> {
        let mut out = String::from("{");
        for (i, (key, value)) in self.0.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str(&serde_json::to_string(key).unwrap_or_default());
            out.push(':');
            out.push_str(&serde_json::to_string(value).unwrap_or_default());
        }
        out.push('}');
        out.into_bytes()
    }
}

/// A model call as it goes out.
struct Rewritten {
    body: Vec<u8>,
    model: String,
    max_output_tokens: u64,
    web_input_tokens: u64,
    web_searches: u64,
}

/// Checks a call (`calls.rs`), then puts the run's model in it, or its fast model for a call
/// that asks for it; OpenAI-style streams also report their usage at the end. What passes stays
/// as the agent wrote it.
fn rewrite(
    raw: &[u8],
    route: &ProxyRoute,
    path: &str,
    shape: Shape,
    allowance: Allowance,
) -> Result<Rewritten, ProxyError> {
    if raw.is_empty() {
        return Ok(Rewritten {
            body: Vec::new(),
            model: route.model.clone(),
            max_output_tokens: DEFAULT_MAX_OUTPUT_TOKENS,
            web_input_tokens: 0,
            web_searches: 0,
        });
    }
    let invalid = || {
        ProxyError::new(
            StatusCode::BAD_REQUEST,
            "invalid_request_error",
            "A model call must send a JSON object.",
        )
    };
    let parsed: TopLevel = serde_json::from_slice(raw).map_err(|_| invalid())?;
    let checked = calls::check(shape, parsed.0, allowance)
        .map_err(|why| ProxyError::new(StatusCode::BAD_REQUEST, "invalid_request_error", why))?;
    let mut call = Outgoing(checked.entries);
    let asked = call.value("model").and_then(|v| v.as_str());
    let model = match (&route.fast_model, asked) {
        (Some(fast), Some(asked)) if fast == asked => fast.clone(),
        _ => route.model.clone(),
    };
    call.set("model", serde_json::Value::String(model.clone()));
    if route.api == Api::OpenAi
        && path == "/chat/completions"
        && call.value("stream") == Some(&serde_json::Value::Bool(true))
    {
        let mut options = match call.value("stream_options") {
            Some(serde_json::Value::Object(options)) => options.clone(),
            _ => serde_json::Map::new(),
        };
        options.insert("include_usage".into(), serde_json::Value::Bool(true));
        call.set("stream_options", serde_json::Value::Object(options));
    }
    Ok(Rewritten {
        body: call.to_bytes(),
        model,
        max_output_tokens: checked
            .max_output_tokens
            .unwrap_or(DEFAULT_MAX_OUTPUT_TOKENS),
        web_input_tokens: checked.web_input_tokens,
        web_searches: checked.web_searches,
    })
}

/// A call's worst case: its estimated input (and what web tools may add to it), all the output
/// it may write, and every web search it may run, at the model's highest rates. Input is
/// reserved as if it were all written to the prompt cache for an hour, its dearest price.
fn worst_case(
    route: &ProxyRoute,
    model: &str,
    body_bytes: usize,
    call: &Rewritten,
) -> (StepUsage, Option<f64>) {
    let input = (body_bytes as u64).div_ceil(BYTES_PER_INPUT_TOKEN) + call.web_input_tokens;
    let usage = StepUsage {
        input_tokens: input,
        output_tokens: call.max_output_tokens,
        web_searches: call.web_searches,
        ..Default::default()
    };
    let write = if route.api == Api::Anthropic {
        CACHE_WRITE_1H
    } else {
        1.0
    };
    let searches = match call.web_searches {
        0 => Some(0.0),
        n => web_search_dollars(&route.provider).map(|price| n as f64 * price * 100.0),
    };
    let cents = highest_rates_with(&route.prices, &route.provider, model, chrono::Utc::now())
        .zip(searches)
        .map(|(rates, searches)| {
            (input as f64 * rates.input * write + call.max_output_tokens as f64 * rates.output)
                / 1_000_000.0
                * 100.0
                + searches
        });
    (usage, cents)
}

fn money(cents: f64) -> String {
    format!("${:.2}", (cents.max(0.0)) / 100.0)
}

/// A call in flight: its place among the run's calls, and what it reserved.
struct Ticket {
    entry: Arc<Entry>,
    reserved_cents: f64,
    worst: StepUsage,
    model: String,
    /// The call went to the provider, so it may have cost something.
    sent: bool,
    done: bool,
}

impl Ticket {
    /// Counts the call (before its reservation goes, so the run's spend never drops below
    /// it in between), then gives its place and reservation back.
    fn finish(&mut self, usage: Option<StepUsage>) {
        if self.done {
            return;
        }
        self.done = true;
        if let Some(usage) = usage {
            self.entry.run.meter.count(usage, &self.model);
        }
        {
            let mut flight = self.entry.flight.lock().unwrap();
            flight.calls = flight.calls.saturating_sub(1);
            flight.reserved_cents -= self.reserved_cents;
            if flight.calls == 0 || flight.reserved_cents < 0.0 {
                flight.reserved_cents = 0.0;
            }
        }
        self.entry.settled.notify_waiters();
    }

    /// What a finished model call counts as. A successful call without its final counts counts
    /// at its worst case, with the input it reported, if any. A provider error counts what it
    /// reported, usually nothing.
    fn charge(&self, status: StatusCode, reading: Reading) -> Option<StepUsage> {
        if reading.complete || !status.is_success() {
            return reading.usage;
        }
        let seen = reading.usage.unwrap_or_default();
        let input = if seen.input_tokens > 0 {
            seen.input_tokens
        } else {
            self.worst.input_tokens
        };
        Some(StepUsage {
            input_tokens: input,
            output_tokens: self.worst.output_tokens.max(seen.output_tokens),
            cached_input_tokens: seen.cached_input_tokens.min(input),
            cache_write_tokens: seen.cache_write_tokens,
            cache_write_1h_tokens: seen.cache_write_1h_tokens,
            web_searches: self.worst.web_searches.max(seen.web_searches),
        })
    }
}

impl Drop for Ticket {
    fn drop(&mut self) {
        // The agent hung up before the answer came: a call that went out counts at its worst case.
        let usage = self.sent.then_some(self.worst);
        self.finish(usage);
    }
}

/// What an admitted call needs next.
enum Next {
    Wait,
    /// It needs this much more than the run borrowed, from this much borrowed.
    Borrow {
        short_cents: f64,
        from_cents: f64,
    },
}

/// Waits for a place among the run's calls and for room in its budget (and in what it borrowed),
/// then reserves.
async fn admit(
    entry: &Arc<Entry>,
    reserve_cents: Option<f64>,
    worst: StepUsage,
    model: &str,
) -> Result<Ticket, ProxyError> {
    loop {
        let settled = entry.settled.notified();
        tokio::pin!(settled);
        settled.as_mut().enable();
        let mut next = Next::Wait;
        {
            let mut flight = entry.flight.lock().unwrap();
            if entry.closed.is_cancelled() {
                return Err(ProxyError::token());
            }
            let meter = &entry.run.meter;
            if let Some(reason) = meter.refusal() {
                return Err(ProxyError::new(
                    StatusCode::FORBIDDEN,
                    "permission_error",
                    reason,
                ));
            }
            if flight.calls < MAX_IN_FLIGHT {
                let ticket = |reserved_cents: f64| Ticket {
                    entry: entry.clone(),
                    reserved_cents,
                    worst,
                    model: model.to_string(),
                    sent: false,
                    done: false,
                };
                match (meter.spent_cents(), reserve_cents) {
                    (Some(spent), Some(worst_cents)) => {
                        let budget = meter.budget_cents();
                        let needed = spent + flight.reserved_cents + worst_cents;
                        if needed <= budget {
                            let credit = entry.credit.lock().unwrap();
                            match (&entry.run.lending, &credit.refused) {
                                (None, _) => {
                                    flight.calls += 1;
                                    flight.reserved_cents += worst_cents;
                                    return Ok(ticket(worst_cents));
                                }
                                // A refused slice: the calls in flight finish, and no other starts.
                                (Some(_), Some(refusal)) => {
                                    if flight.calls == 0 {
                                        let refusal = refusal.clone();
                                        drop(credit);
                                        drop(flight);
                                        meter.stop_for_spend(&refusal.summary);
                                        return Err(ProxyError::new(
                                            StatusCode::FORBIDDEN,
                                            "permission_error",
                                            refusal.message,
                                        ));
                                    }
                                }
                                (Some(_), None) if needed <= credit.borrowed_cents => {
                                    flight.calls += 1;
                                    flight.reserved_cents += worst_cents;
                                    return Ok(ticket(worst_cents));
                                }
                                (Some(_), None) => {
                                    next = Next::Borrow {
                                        short_cents: needed - credit.borrowed_cents,
                                        from_cents: credit.borrowed_cents,
                                    };
                                }
                            }
                        } else if flight.calls == 0 {
                            drop(flight);
                            meter.stop_ahead_of_budget();
                            return Err(ProxyError::new(
                                StatusCode::FORBIDDEN,
                                "permission_error",
                                format!(
                                    "This model call could cost up to {}, more than the {} left of the run's spending limit of {}, so Otterflo stopped the run.",
                                    money(worst_cents),
                                    money(budget - spent),
                                    money(budget)
                                ),
                            ));
                        }
                        // The calls in flight will settle for less than they reserved, or not.
                    }
                    _ => {
                        flight.calls += 1;
                        return Ok(ticket(0.0));
                    }
                }
            }
        }
        if let Next::Borrow {
            short_cents,
            from_cents,
        } = next
        {
            borrow(entry, short_cents, from_cents).await;
            continue;
        }
        tokio::select! {
            _ = &mut settled => {}
            _ = entry.closed.cancelled() => {}
        }
    }
}

/// Borrows what a call is short of, at least a slice, unless another call of the run borrowed
/// since `from_cents` was read. Wakes the run's waiting calls when it is done.
async fn borrow(entry: &Arc<Entry>, short_cents: f64, from_cents: f64) {
    let Some(lending) = entry.run.lending.clone() else {
        return;
    };
    let turn = tokio::select! {
        turn = entry.borrowing.lock() => turn,
        _ = entry.closed.cancelled() => return,
    };
    {
        let credit = entry.credit.lock().unwrap();
        if credit.refused.is_some() || credit.borrowed_cents > from_cents {
            return;
        }
    }
    // The API grants whole cents, rounding the least up.
    let min = short_cents.max(0.01);
    let want = min.max(lending.slice_cents);
    let spent = entry.run.meter.spent_cents().unwrap_or(0.0);
    let outcome = tokio::select! {
        outcome = lending.lender.borrow(spent, min, want) => outcome,
        _ = entry.closed.cancelled() => return,
    };
    {
        let mut credit = entry.credit.lock().unwrap();
        match outcome {
            Ok(granted) if granted >= min => credit.borrowed_cents += granted,
            Ok(_) => {
                credit.refused = Some(Refusal {
                    message: "The workspace's budgets gave this run less than its next model call could cost, so Otterflo stopped its model calls.".into(),
                    summary: "The workspace's budgets had too little left for the run's next model call.".into(),
                })
            }
            Err(refusal) => credit.refused = Some(refusal),
        }
    }
    drop(turn);
    entry.settled.notify_waiters();
}

async fn handle(State(inner): State<Arc<Inner>>, request: Request) -> Response {
    let (method, path) = (request.method().clone(), request.uri().path().to_string());
    if let Some(relay) = &inner.relay
        && path == MCP_RELAY_PATH
    {
        return relay.relay(request).await;
    }
    match forward(&inner, request).await {
        Ok(response) => response,
        Err(error) => {
            // Calls without a run's token (health checks, probes) are not worth a line.
            if error.status != StatusCode::UNAUTHORIZED {
                tracing::debug!(
                    "Model proxy: refused {method} {path} ({}): {}",
                    error.status.as_u16(),
                    error.message
                );
            }
            error.into_response()
        }
    }
}

async fn forward(inner: &Inner, request: Request) -> Result<Response, ProxyError> {
    let token = token_of(request.headers()).ok_or_else(ProxyError::token)?;
    let entry = inner
        .runs
        .lock()
        .unwrap()
        .get(&token)
        .cloned()
        .ok_or_else(ProxyError::token)?;
    let route_info = &entry.run.route;
    let path = normalize_path(request.uri().path());
    let method = request.method().clone();
    let Some(forwarded) = route(route_info.api, &method, &path) else {
        return Err(ProxyError::new(
            StatusCode::NOT_FOUND,
            "not_found_error",
            format!("Otterflo's model proxy does not forward {method} {path}."),
        ));
    };
    let allowance = Allowance {
        web: entry.run.web,
        priced_search: web_search_dollars(&route_info.provider).is_some(),
    };
    if let Some(reason) = entry.run.meter.refusal() {
        return Err(ProxyError::new(
            StatusCode::FORBIDDEN,
            "permission_error",
            reason,
        ));
    }
    let query = request
        .uri()
        .query()
        .map(|q| format!("?{q}"))
        .unwrap_or_default();
    let headers = request.headers().clone();

    let mut call = Rewritten {
        body: Vec::new(),
        model: route_info.model.clone(),
        max_output_tokens: DEFAULT_MAX_OUTPUT_TOKENS,
        web_input_tokens: 0,
        web_searches: 0,
    };
    if let Some(shape) = forwarded.shape {
        let raw = axum::body::to_bytes(request.into_body(), MAX_BODY_BYTES)
            .await
            .map_err(|_| {
                ProxyError::new(
                    StatusCode::PAYLOAD_TOO_LARGE,
                    "request_too_large",
                    format!(
                        "A model call may send at most {} MiB.",
                        MAX_BODY_BYTES / 1024 / 1024
                    ),
                )
            })?;
        call = rewrite(&raw, route_info, &path, shape, allowance)?;
    }
    let model = call.model.clone();

    let target = format!(
        "{}{}{path}{query}",
        route_info.base_url.trim_end_matches('/'),
        if route_info.api == Api::Anthropic {
            "/v1"
        } else {
            ""
        }
    );
    let url = reqwest::Url::parse(&target).map_err(|_| {
        ProxyError::new(
            StatusCode::BAD_GATEWAY,
            "api_error",
            "The model provider's address is not valid.",
        )
    })?;
    let host = url.host_str().unwrap_or("").to_string();
    if !inner.allow_private && is_private_literal(&host) == Some(true) {
        return Err(ProxyError::private(
            host.trim_start_matches('[').trim_end_matches(']'),
        ));
    }

    // Model calls wait for a place and room in the budget; others go straight through.
    let mut ticket = if forwarded.model_call {
        let (worst, cents) = worst_case(route_info, &model, call.body.len(), &call);
        Some(admit(&entry, cents, worst, &model).await?)
    } else {
        None
    };

    // Only the headers the provider needs: never the agent's own key, cookies or client headers.
    let mut outgoing = inner
        .client
        .request(method.clone(), url.clone())
        .header("accept-encoding", "identity")
        .header("user-agent", "otterflo-runner");
    match route_info.api {
        Api::Anthropic => {
            let version = calls::anthropic_version(
                headers
                    .get("anthropic-version")
                    .and_then(|v| v.to_str().ok()),
            );
            outgoing = outgoing.header("anthropic-version", version);
            let betas = headers
                .get_all("anthropic-beta")
                .iter()
                .filter_map(|v| v.to_str().ok())
                .collect::<Vec<_>>()
                .join(",");
            let kept = calls::anthropic_betas(&betas, allowance);
            if !betas.is_empty() && kept.as_deref() != Some(betas.as_str()) {
                tracing::debug!(
                    "Model proxy: sent anthropic-beta {:?} of {betas:?}",
                    kept.as_deref().unwrap_or("")
                );
            }
            if let Some(betas) = kept {
                outgoing = outgoing.header("anthropic-beta", betas);
            }
            if let Some(key) = &route_info.api_key {
                outgoing = outgoing.header("x-api-key", key);
            }
        }
        Api::OpenAi => {
            if let Some(key) = &route_info.api_key {
                outgoing = outgoing.header("authorization", format!("Bearer {key}"));
            }
        }
    }
    if forwarded.shape.is_some() {
        if !call.body.is_empty() {
            outgoing = outgoing.header("content-type", "application/json");
        }
        outgoing = outgoing.body(std::mem::take(&mut call.body));
    }

    if let Some(ticket) = ticket.as_mut() {
        ticket.sent = true;
    }
    let answer = match outgoing.send().await {
        Ok(answer) => answer,
        Err(error) => {
            // A call that never connected costs nothing. One that broke off after it went out may
            // have cost something, so it counts at its worst case.
            if let Some(mut ticket) = ticket.take() {
                let usage =
                    (!error.is_connect() && !is_private_refusal(&error)).then_some(ticket.worst);
                ticket.finish(usage);
            }
            if is_private_refusal(&error) {
                return Err(ProxyError::private(&host));
            }
            tracing::warn!(
                "Model proxy: run {}: {}",
                entry.run.run_id,
                describe(&error)
            );
            return Err(ProxyError::new(
                StatusCode::BAD_GATEWAY,
                "api_error",
                format!(
                    "The model provider at {} could not be reached: {}",
                    authority(&url),
                    describe(&error)
                ),
            ));
        }
    };

    let status = answer.status();
    let mut response = Response::builder().status(status.as_u16());
    let content_type = answer
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    for (name, value) in answer.headers() {
        if !DROPPED_RESPONSE_HEADERS.contains(&name.as_str())
            && let (Ok(name), Ok(value)) = (
                HeaderName::from_bytes(name.as_str().as_bytes()),
                HeaderValue::from_bytes(value.as_bytes()),
            )
        {
            response = response.header(name, value);
        }
    }
    let counted = Counted {
        inner: Box::pin(answer.bytes_stream()),
        reader: UsageReader::new(content_type.as_deref()),
        ticket,
        entry: entry.clone(),
        status: StatusCode::from_u16(status.as_u16()).unwrap_or(StatusCode::BAD_GATEWAY),
        finished: false,
    };
    response.body(Body::from_stream(counted)).map_err(|_| {
        ProxyError::new(
            StatusCode::BAD_GATEWAY,
            "api_error",
            "Otterflo's model proxy could not pass the answer on.",
        )
    })
}

fn authority(url: &reqwest::Url) -> String {
    match (url.host_str(), url.port()) {
        (Some(host), Some(port)) => format!("{host}:{port}"),
        (Some(host), None) => host.to_string(),
        _ => url.to_string(),
    }
}

/// The answer as it streams back to the agent, counted on the way.
struct Counted {
    inner: Pin<Box<dyn Stream<Item = reqwest::Result<Bytes>> + Send>>,
    reader: UsageReader,
    ticket: Option<Ticket>,
    entry: Arc<Entry>,
    status: StatusCode,
    finished: bool,
}

impl Counted {
    /// Counts the call once: at its end, when it breaks off, or when the agent hangs up.
    fn settle(&mut self) {
        if self.finished {
            return;
        }
        self.finished = true;
        let reading = self.reader.end();
        // Only model calls count: reading a stored response or the model list costs nothing.
        if let Some(mut ticket) = self.ticket.take() {
            let usage = ticket.charge(self.status, reading);
            if !reading.complete && self.status.is_success() {
                tracing::warn!(
                    "Model proxy: run {}: a model call ended without its usage, so it counts at its worst case",
                    self.entry.run.run_id
                );
            }
            ticket.finish(usage);
        }
    }
}

impl Stream for Counted {
    type Item = Result<Bytes, std::io::Error>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        match self.inner.as_mut().poll_next(cx) {
            Poll::Ready(Some(Ok(chunk))) => {
                self.reader.push(&chunk);
                Poll::Ready(Some(Ok(chunk)))
            }
            Poll::Ready(Some(Err(error))) => {
                self.settle();
                Poll::Ready(Some(Err(std::io::Error::other(describe(&error)))))
            }
            Poll::Ready(None) => {
                self.settle();
                Poll::Ready(None)
            }
            Poll::Pending => Poll::Pending,
        }
    }
}

impl Drop for Counted {
    fn drop(&mut self) {
        self.settle();
    }
}

fn describe(error: &reqwest::Error) -> String {
    let mut message = error.to_string();
    let mut source = std::error::Error::source(error);
    while let Some(inner) = source {
        message = format!("{message}: {inner}");
        source = inner.source();
    }
    message
        .lines()
        .next()
        .unwrap_or("")
        .chars()
        .take(300)
        .collect()
}

/// A host whose addresses include a private one (ALLOW_PRIVATE_MODEL_ENDPOINTS=false).
#[derive(Debug)]
struct PrivateHost(String);

impl fmt::Display for PrivateHost {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} is on a private network.", self.0)
    }
}

impl std::error::Error for PrivateHost {}

fn is_private_refusal(error: &reqwest::Error) -> bool {
    let mut source: Option<&(dyn std::error::Error + 'static)> = std::error::Error::source(error);
    while let Some(inner) = source {
        if inner.downcast_ref::<PrivateHost>().is_some() {
            return true;
        }
        source = inner.source();
    }
    false
}

/// A resolver that refuses names with any address on a private network.
struct PublicOnly;

impl reqwest::dns::Resolve for PublicOnly {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_string();
        Box::pin(async move {
            let found: Vec<SocketAddr> =
                tokio::net::lookup_host((host.as_str(), 0)).await?.collect();
            if found.is_empty() || found.iter().any(|address| is_private(address.ip())) {
                return Err(Box::new(PrivateHost(host)) as Box<dyn std::error::Error + Send + Sync>);
            }
            Ok(Box::new(found.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::prices::{Usage, add_step};
    use axum::extract::State as AxumState;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[derive(Clone, Debug)]
    struct Seen {
        path: String,
        headers: HeaderMap,
        body: serde_json::Value,
    }

    type Answer = Arc<dyn Fn(&Seen) -> Response + Send + Sync>;

    /// A stand-in for a model provider: it records each call and answers with a script.
    #[derive(Clone)]
    struct Upstream {
        seen: Arc<Mutex<Vec<Seen>>>,
        answer: Arc<Mutex<Answer>>,
        delay: Arc<Mutex<Duration>>,
        running: Arc<AtomicUsize>,
        most: Arc<AtomicUsize>,
    }

    impl Upstream {
        async fn start() -> (Upstream, String) {
            let upstream = Upstream {
                seen: Arc::default(),
                answer: Arc::new(Mutex::new(Arc::new(|_: &Seen| {
                    json_answer(
                        200,
                        serde_json::json!({ "usage": { "prompt_tokens": 10, "completion_tokens": 2 } }),
                    )
                }))),
                delay: Arc::new(Mutex::new(Duration::ZERO)),
                running: Arc::default(),
                most: Arc::default(),
            };
            let app = axum::Router::new()
                .fallback(upstream_handler)
                .with_state(upstream.clone());
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            (upstream, url)
        }

        fn answer(&self, answer: impl Fn(&Seen) -> Response + Send + Sync + 'static) {
            *self.answer.lock().unwrap() = Arc::new(answer);
        }

        fn seen(&self) -> Vec<Seen> {
            self.seen.lock().unwrap().clone()
        }
    }

    async fn upstream_handler(
        AxumState(upstream): AxumState<Upstream>,
        request: Request,
    ) -> Response {
        let now = upstream.running.fetch_add(1, Ordering::SeqCst) + 1;
        upstream.most.fetch_max(now, Ordering::SeqCst);
        let path = request
            .uri()
            .path_and_query()
            .map(|p| p.to_string())
            .unwrap_or_default();
        let headers = request.headers().clone();
        let bytes = axum::body::to_bytes(request.into_body(), usize::MAX)
            .await
            .unwrap();
        let body = serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null);
        let seen = Seen {
            path,
            headers,
            body,
        };
        upstream.seen.lock().unwrap().push(seen.clone());
        let delay = *upstream.delay.lock().unwrap();
        if !delay.is_zero() {
            tokio::time::sleep(delay).await;
        }
        let answer = upstream.answer.lock().unwrap().clone();
        let response = answer(&seen);
        upstream.running.fetch_sub(1, Ordering::SeqCst);
        response
    }

    fn json_answer(status: u16, body: serde_json::Value) -> Response {
        (
            StatusCode::from_u16(status).unwrap(),
            [("content-type", "application/json")],
            body.to_string(),
        )
            .into_response()
    }

    fn sse_answer(events: &[(&str, serde_json::Value)]) -> Response {
        let text: String = events
            .iter()
            .map(|(event, data)| {
                if event.is_empty() {
                    format!("data: {data}\n\n")
                } else {
                    format!("event: {event}\ndata: {data}\n\n")
                }
            })
            .collect();
        ([("content-type", "text/event-stream")], text).into_response()
    }

    /// The run's side, as a segment keeps it: spend, budget, and what was counted.
    struct TestMeter {
        provider: String,
        budget: f64,
        state: Mutex<MeterState>,
    }

    #[derive(Default)]
    struct MeterState {
        spent: Option<f64>,
        counted: Vec<(StepUsage, String)>,
        refusal: Option<String>,
        stopped_ahead: usize,
        /// What happened, in order: "count" for a counted call, "stop: <summary>" for a spend stop.
        log: Vec<String>,
    }

    impl TestMeter {
        fn new(provider: &str, budget: f64) -> Arc<TestMeter> {
            Arc::new(TestMeter {
                provider: provider.into(),
                budget,
                state: Mutex::new(MeterState {
                    spent: Some(0.0),
                    ..Default::default()
                }),
            })
        }
        fn counted(&self) -> Vec<(StepUsage, String)> {
            self.state.lock().unwrap().counted.clone()
        }
        fn spent(&self) -> Option<f64> {
            self.state.lock().unwrap().spent
        }
    }

    impl Meter for TestMeter {
        fn spent_cents(&self) -> Option<f64> {
            self.state.lock().unwrap().spent
        }
        fn budget_cents(&self) -> f64 {
            self.budget
        }
        fn count(&self, usage: StepUsage, model: &str) {
            let mut state = self.state.lock().unwrap();
            let total = Usage {
                input_tokens: 0,
                output_tokens: 0,
                cost_cents: state.spent,
            };
            state.spent =
                add_step(total, &self.provider, model, usage, chrono::Utc::now()).cost_cents;
            state.counted.push((usage, model.to_string()));
            state.log.push("count".into());
        }
        fn refusal(&self) -> Option<String> {
            let state = self.state.lock().unwrap();
            if let Some(reason) = &state.refusal {
                return Some(reason.clone());
            }
            match state.spent {
                Some(spent) if spent >= self.budget => Some(format!(
                    "This run reached its spending limit of {}, so Otterflo stopped its model calls.",
                    money(self.budget)
                )),
                _ => None,
            }
        }
        fn stop_ahead_of_budget(&self) {
            self.state.lock().unwrap().stopped_ahead += 1;
        }
        fn stop_for_spend(&self, summary: &str) {
            let mut state = self.state.lock().unwrap();
            state.refusal =
                Some("This run has stopped, so Otterflo stopped its model calls.".into());
            state.log.push(format!("stop: {summary}"));
        }
    }

    struct Setup {
        upstream: Upstream,
        upstream_url: String,
        proxy: ModelProxy,
    }

    async fn setup() -> Setup {
        let (upstream, upstream_url) = Upstream::start().await;
        let proxy = ModelProxy::start(ProxyOptions {
            host: "127.0.0.1".into(),
            port: 0,
            public_url: Some("http://models.otterflo.internal:4310".into()),
            allow_private: true,
            relay: None,
        })
        .await
        .unwrap();
        Setup {
            upstream,
            upstream_url,
            proxy,
        }
    }

    fn route_to(setup: &Setup, api: Api, provider: &str, model: &str) -> ProxyRoute {
        let base_url = if api == Api::Anthropic {
            setup.upstream_url.clone()
        } else {
            format!("{}/v1", setup.upstream_url)
        };
        ProxyRoute {
            api,
            provider: provider.into(),
            base_url,
            api_key: Some("sk-real-key".into()),
            model: model.into(),
            fast_model: None,
            prices: vec![],
        }
    }

    fn open(setup: &Setup, route: ProxyRoute, meter: Arc<TestMeter>) -> Opened {
        setup.proxy.open(ProxyRun {
            run_id: "run-1".into(),
            route,
            meter,
            web: false,
            lending: None,
        })
    }

    async fn post(
        url: String,
        token: &str,
        anthropic: bool,
        body: serde_json::Value,
    ) -> reqwest::Response {
        let request = reqwest::Client::new()
            .post(url)
            .header("content-type", "application/json")
            .body(body.to_string());
        let request = if anthropic {
            request.header("x-api-key", token)
        } else {
            request.header("authorization", format!("Bearer {token}"))
        };
        request.send().await.unwrap()
    }

    async fn error_of(response: reqwest::Response) -> (u16, serde_json::Value) {
        let status = response.status().as_u16();
        (status, response.json::<serde_json::Value>().await.unwrap())
    }

    #[tokio::test]
    async fn hands_out_a_token_and_the_base_url_each_api_expects() {
        let setup = setup().await;
        let anthropic = open(
            &setup,
            route_to(&setup, Api::Anthropic, "anthropic", "m"),
            TestMeter::new("anthropic", 500.0),
        );
        let openai = open(
            &setup,
            route_to(&setup, Api::OpenAi, "openai", "m"),
            TestMeter::new("openai", 500.0),
        );
        assert!(anthropic.token.starts_with("ofp_") && anthropic.token.len() == 47);
        assert!(
            anthropic.token[4..]
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        );
        assert_ne!(anthropic.token, openai.token);
        // Claude Code adds /v1/messages to its base; OpenAI-style clients add /chat/completions.
        assert_eq!(anthropic.base_url, "http://models.otterflo.internal:4310");
        assert_eq!(openai.base_url, "http://models.otterflo.internal:4310/v1");
    }

    #[tokio::test]
    async fn injects_the_real_key_puts_in_the_run_model_and_never_passes_the_token_on() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 500.0);
        let opened = open(
            &setup,
            route_to(&setup, Api::Anthropic, "anthropic", "run-model"),
            meter.clone(),
        );
        setup.upstream.answer(|_| {
            let mut response = json_answer(
                200,
                serde_json::json!({ "id": "msg_1", "usage": { "input_tokens": 100, "output_tokens": 20, "cache_read_input_tokens": 50, "cache_creation_input_tokens": 10 } }),
            );
            response.headers_mut().insert("request-id", HeaderValue::from_static("req_1"));
            response.headers_mut().insert("set-cookie", HeaderValue::from_static("a=b"));
            response
        });
        let response = reqwest::Client::new()
            .post(format!("{}/v1/messages", setup.proxy.local_url()))
            .header("x-api-key", &opened.token)
            .header("anthropic-version", "2023-06-01")
            .header("content-type", "application/json")
            .header("cookie", "session=1")
            .body(r#"{"model":"claude-fable-5-2","max_tokens":10,"messages":[]}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 200);
        assert_eq!(response.headers().get("request-id").unwrap(), "req_1");
        assert!(response.headers().get("set-cookie").is_none());
        let _ = response.bytes().await.unwrap();
        let seen = setup.upstream.seen();
        let call = &seen[0];
        assert_eq!(call.path, "/v1/messages");
        assert_eq!(call.headers.get("x-api-key").unwrap(), "sk-real-key");
        assert!(call.headers.get("authorization").is_none());
        assert!(call.headers.get("cookie").is_none());
        assert_eq!(call.headers.get("anthropic-version").unwrap(), "2023-06-01");
        // Whatever the agent asked for, the call uses the run's model.
        assert_eq!(
            call.body,
            serde_json::json!({ "model": "run-model", "max_tokens": 10, "messages": [] })
        );
        assert!(!format!("{:?}{}", call.headers, call.body).contains(&opened.token));
        // Cache reads and writes count as input; writes without a split count as written for an hour.
        let usage = StepUsage {
            cache_write_tokens: 10,
            cache_write_1h_tokens: 10,
            ..StepUsage::tokens(160, 20, 50)
        };
        assert_eq!(meter.counted(), vec![(usage, "run-model".into())]);
    }

    #[tokio::test]
    async fn sends_the_call_it_checked_written_afresh_with_the_run_model() {
        let setup = setup().await;
        let route = route_to(&setup, Api::Anthropic, "anthropic", "run-model");
        let allowance = Allowance {
            web: false,
            priced_search: true,
        };
        // The fields go out in the agent's order, each written from the value that was checked.
        let raw = r#"{"max_tokens":10, "model":"x","temperature":0.1,"messages":[{"role":"user","content":"hé"}]}"#;
        let rewritten = rewrite(
            raw.as_bytes(),
            &route,
            "/messages",
            Shape::Messages,
            allowance,
        )
        .unwrap();
        assert_eq!(
            String::from_utf8(rewritten.body).unwrap(),
            r#"{"max_tokens":10,"model":"run-model","temperature":0.1,"messages":[{"content":"hé","role":"user"}]}"#
        );
        assert_eq!(rewritten.max_output_tokens, 10);
        // A key repeated inside a value goes out once: the copy the check saw.
        let raw = r#"{"max_tokens":10,"messages":[],"tools":[{"type":"web_search_20250305","name":"web_search","type":"custom","input_schema":{}}]}"#;
        let rewritten = rewrite(
            raw.as_bytes(),
            &route,
            "/messages",
            Shape::Messages,
            allowance,
        )
        .unwrap();
        let body = String::from_utf8(rewritten.body).unwrap();
        assert!(!body.contains("web_search_20250305"), "{body}");
    }

    #[tokio::test]
    async fn refuses_a_call_that_names_a_field_twice_without_calling_the_provider() {
        let setup = setup().await;
        let opened = open(
            &setup,
            route_to(&setup, Api::Anthropic, "anthropic", "claude-haiku-5-5"),
            TestMeter::new("anthropic", 500.0),
        );
        // A provider that takes the last copy would run the dearest model, counted as the run's.
        let response = reqwest::Client::new()
            .post(format!("{}/v1/messages", setup.proxy.local_url()))
            .header("x-api-key", &opened.token)
            .header("content-type", "application/json")
            .body(r#"{"model":"claude-haiku-5-5","max_tokens":10,"messages":[],"model":"claude-opus-5-5"}"#)
            .send()
            .await
            .unwrap();
        let (status, error) = error_of(response).await;
        assert_eq!(status, 400);
        assert_eq!(
            error["error"]["message"],
            "A model call may name model only once."
        );
        assert!(setup.upstream.seen.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn sends_calls_for_the_fast_model_to_it_and_every_other_call_to_the_run_model() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 500.0);
        let mut route = route_to(&setup, Api::Anthropic, "anthropic", "claude-sonnet-5-5");
        route.fast_model = Some("claude-haiku-5-5".into());
        let opened = open(&setup, route, meter.clone());
        setup.upstream.answer(|_| {
            json_answer(
                200,
                serde_json::json!({ "usage": { "input_tokens": 5, "output_tokens": 1 } }),
            )
        });
        for model in ["claude-haiku-5-5", "claude-opus-5-5"] {
            let response = post(
                format!("{}/v1/messages", setup.proxy.local_url()),
                &opened.token,
                true,
                serde_json::json!({ "model": model, "max_tokens": 100, "messages": [] }),
            )
            .await;
            let _ = response.bytes().await;
        }
        let models: Vec<String> = setup
            .upstream
            .seen()
            .iter()
            .map(|seen| seen.body["model"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(models, ["claude-haiku-5-5", "claude-sonnet-5-5"]);
        // Each call is counted with the model that made it, so it is priced right.
        let counted: Vec<String> = meter
            .counted()
            .into_iter()
            .map(|(_, model)| model)
            .collect();
        assert_eq!(counted, ["claude-haiku-5-5", "claude-sonnet-5-5"]);
    }

    #[tokio::test]
    async fn accepts_anthropic_calls_with_or_without_v1_and_openai_calls_with_a_bearer_token() {
        let setup = setup().await;
        let meter = TestMeter::new("openai", 500.0);
        let anthropic = open(
            &setup,
            route_to(&setup, Api::Anthropic, "anthropic", "run-model"),
            TestMeter::new("anthropic", 500.0),
        );
        let _ = post(
            format!("{}/messages", setup.proxy.local_url()),
            &anthropic.token,
            true,
            serde_json::json!({}),
        )
        .await
        .bytes()
        .await;
        assert_eq!(setup.upstream.seen().last().unwrap().path, "/v1/messages");

        let openai = open(
            &setup,
            route_to(&setup, Api::OpenAi, "openai", "run-model"),
            meter.clone(),
        );
        setup.upstream.answer(|_| {
            json_answer(
                200,
                serde_json::json!({ "usage": { "prompt_tokens": 7, "completion_tokens": 3 } }),
            )
        });
        let response = post(
            format!("{}/v1/chat/completions?x=1", setup.proxy.local_url()),
            &openai.token,
            false,
            serde_json::json!({ "model": "gpt-anything", "messages": [] }),
        )
        .await;
        assert_eq!(response.status(), 200);
        let _ = response.bytes().await;
        let call = setup.upstream.seen().last().unwrap().clone();
        assert_eq!(call.path, "/v1/chat/completions?x=1");
        assert_eq!(
            call.headers.get("authorization").unwrap(),
            "Bearer sk-real-key"
        );
        assert!(call.headers.get("x-api-key").is_none());
        assert_eq!(
            call.body,
            serde_json::json!({ "model": "run-model", "messages": [] })
        );
        assert_eq!(
            meter.counted().last().unwrap().0,
            StepUsage::tokens(7, 3, 0)
        );
    }

    #[tokio::test]
    async fn sends_no_key_to_an_endpoint_that_takes_none() {
        let setup = setup().await;
        let mut route = route_to(&setup, Api::OpenAi, "openai-compatible", "m");
        route.api_key = None;
        let opened = open(&setup, route, TestMeter::new("openai-compatible", 500.0));
        let _ = post(
            format!("{}/v1/chat/completions", setup.proxy.local_url()),
            &opened.token,
            false,
            serde_json::json!({}),
        )
        .await
        .bytes()
        .await;
        assert!(
            setup
                .upstream
                .seen()
                .last()
                .unwrap()
                .headers
                .get("authorization")
                .is_none()
        );
    }

    #[tokio::test]
    async fn refuses_a_wrong_token_a_closed_one_and_calls_it_does_not_forward() {
        let setup = setup().await;
        let url = setup.proxy.local_url();
        let (status, body) = error_of(
            post(
                format!("{url}/v1/messages"),
                "ofp_not-a-token",
                true,
                serde_json::json!({}),
            )
            .await,
        )
        .await;
        assert_eq!(status, 401);
        assert_eq!(body["type"], "error");
        assert_eq!(body["error"]["type"], "authentication_error");
        assert!(
            body["error"]["message"]
                .as_str()
                .unwrap()
                .contains("not valid")
        );
        assert_eq!(
            post(
                format!("{url}/v1/messages"),
                "sk-real-key",
                true,
                serde_json::json!({})
            )
            .await
            .status(),
            401
        );

        let opened = open(
            &setup,
            route_to(&setup, Api::OpenAi, "openai", "m"),
            TestMeter::new("openai", 500.0),
        );
        setup.proxy.close(&opened.token);
        assert_eq!(
            post(
                format!("{url}/v1/chat/completions"),
                &opened.token,
                false,
                serde_json::json!({})
            )
            .await
            .status(),
            401
        );

        let live = open(
            &setup,
            route_to(&setup, Api::OpenAi, "openai", "m"),
            TestMeter::new("openai", 500.0),
        );
        let client = reqwest::Client::new();
        for (method, path) in [
            ("POST", "/v1/files"),
            ("POST", "/v1/embeddings"),
            ("GET", "/v1/chat/completions"),
            ("POST", "/v1/chat/completions/../../files"),
            ("POST", "/v1/chat/completions/%2e%2e/%2e%2e/files"),
        ] {
            let request = client
                .request(method.parse().unwrap(), format!("{url}{path}"))
                .header("authorization", format!("Bearer {}", live.token));
            let request = if method == "POST" {
                request.body("{}")
            } else {
                request
            };
            assert_eq!(
                request.send().await.unwrap().status(),
                404,
                "{method} {path}"
            );
        }
        assert!(setup.upstream.seen().is_empty());
    }

    #[tokio::test]
    async fn refuses_calls_once_the_budget_is_spent_without_calling_the_provider() {
        let setup = setup().await;
        let meter = TestMeter::new("openai", 50.0);
        meter.state.lock().unwrap().spent = Some(50.0);
        let opened = open(
            &setup,
            route_to(&setup, Api::OpenAi, "openai", "gpt-6.2-sol"),
            meter,
        );
        let (status, body) = error_of(
            post(
                format!("{}/v1/chat/completions", setup.proxy.local_url()),
                &opened.token,
                false,
                serde_json::json!({}),
            )
            .await,
        )
        .await;
        assert_eq!(status, 403);
        assert_eq!(body["error"]["type"], "permission_error");
        assert_eq!(
            body["error"]["message"],
            "This run reached its spending limit of $0.50, so Otterflo stopped its model calls."
        );
        assert!(setup.upstream.seen().is_empty());
    }

    #[tokio::test]
    async fn streams_anthropic_events_through_as_they_come_and_counts_their_tokens() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 500.0);
        let opened = open(
            &setup,
            route_to(&setup, Api::Anthropic, "anthropic", "run-model"),
            meter.clone(),
        );
        let (release, gate) = tokio::sync::oneshot::channel::<()>();
        let gate = Arc::new(Mutex::new(Some(gate)));
        setup.upstream.answer(move |_| {
            let gate = gate.lock().unwrap().take().unwrap();
            let first = format!(
                "event: message_start\ndata: {}\n\nevent: content_block_delta\ndata: {}\n\n",
                serde_json::json!({ "type": "message_start", "message": { "usage": { "input_tokens": 1000, "output_tokens": 1, "cache_read_input_tokens": 200, "cache_creation_input_tokens": 0 } } }),
                serde_json::json!({ "type": "content_block_delta", "delta": { "type": "text_delta", "text": "Hello" } }),
            );
            let last = format!("event: message_delta\ndata: {}\n\n", serde_json::json!({ "type": "message_delta", "usage": { "output_tokens": 40 } }));
            let stream = futures::stream::once(async move { Ok::<_, std::io::Error>(Bytes::from(first)) }).chain(futures::stream::once(async move {
                let _ = gate.await;
                Ok::<_, std::io::Error>(Bytes::from(last))
            }));
            ([("content-type", "text/event-stream")], Body::from_stream(stream)).into_response()
        });
        use futures::StreamExt;
        let response = post(
            format!("{}/v1/messages", setup.proxy.local_url()),
            &opened.token,
            true,
            serde_json::json!({ "stream": true, "max_tokens": 100 }),
        )
        .await;
        assert_eq!(
            response.headers().get("content-type").unwrap(),
            "text/event-stream"
        );
        let mut body = response.bytes_stream();
        // The first events arrive before the provider has finished.
        let mut text = String::new();
        while !text.contains("Hello") {
            text.push_str(&String::from_utf8_lossy(
                &body.next().await.unwrap().unwrap(),
            ));
        }
        assert!(meter.counted().is_empty());
        release.send(()).unwrap();
        while body.next().await.is_some() {}
        assert_eq!(
            meter.counted(),
            vec![(StepUsage::tokens(1200, 40, 200), "run-model".into())]
        );
    }

    #[tokio::test]
    async fn asks_openai_streams_for_their_usage_and_counts_chat_and_responses_streams() {
        let setup = setup().await;
        let meter = TestMeter::new("openai", 500.0);
        let opened = open(
            &setup,
            route_to(&setup, Api::OpenAi, "openai", "run-model"),
            meter.clone(),
        );
        setup.upstream.answer(|_| {
            sse_answer(&[
                ("", serde_json::json!({ "choices": [{ "delta": { "content": "Hi" } }] })),
                ("", serde_json::json!({ "choices": [], "usage": { "prompt_tokens": 1200, "completion_tokens": 40, "prompt_tokens_details": { "cached_tokens": 200 } } })),
            ])
        });
        let chat = post(
            format!("{}/v1/chat/completions", setup.proxy.local_url()),
            &opened.token,
            false,
            serde_json::json!({ "stream": true, "stream_options": { "other": 1 }, "messages": [] }),
        )
        .await;
        let _ = chat.text().await.unwrap();
        assert_eq!(
            setup.upstream.seen().last().unwrap().body["stream_options"],
            serde_json::json!({ "other": 1, "include_usage": true })
        );
        assert_eq!(
            meter.counted().last().unwrap().0,
            StepUsage::tokens(1200, 40, 200)
        );

        setup.upstream.answer(|_| {
            sse_answer(&[
                ("response.output_text.delta", serde_json::json!({ "type": "response.output_text.delta", "delta": "Hi" })),
                (
                    "response.completed",
                    serde_json::json!({ "type": "response.completed", "response": { "usage": { "input_tokens": 500, "output_tokens": 60, "input_tokens_details": { "cached_tokens": 100 } } } }),
                ),
            ])
        });
        let _ = post(
            format!("{}/v1/responses", setup.proxy.local_url()),
            &opened.token,
            false,
            serde_json::json!({ "stream": true }),
        )
        .await
        .text()
        .await;
        // Responses calls carry no stream_options.
        assert!(
            setup
                .upstream
                .seen()
                .last()
                .unwrap()
                .body
                .get("stream_options")
                .is_none()
        );
        assert_eq!(
            meter.counted().last().unwrap().0,
            StepUsage::tokens(500, 60, 100)
        );
    }

    #[tokio::test]
    async fn routes_google_through_its_openai_api_with_tool_calls_and_counts_its_thinking() {
        let setup = setup().await;
        let meter = TestMeter::new("google", 500.0);
        let route = ProxyRoute {
            api: Api::OpenAi,
            provider: "google".into(),
            base_url: format!("{}/v1beta/openai", setup.upstream_url),
            api_key: Some("sk-real-key".into()),
            model: "gemini-4-carbon".into(),
            fast_model: None,
            prices: vec![],
        };
        let opened = open(&setup, route, meter.clone());
        assert!(opened.base_url.ends_with("/v1"));
        let tool_call = serde_json::json!({ "choices": [{ "index": 0, "delta": { "role": "assistant", "tool_calls": [{ "index": 0, "id": "call_1", "type": "function", "function": { "name": "write_file", "arguments": "{\"path\":\"/Marketing/notes.md\"}" } }] } }] });
        let streamed = tool_call.clone();
        setup.upstream.answer(move |_| {
            sse_answer(&[
                ("", streamed.clone()),
                ("", serde_json::json!({ "choices": [{ "index": 0, "delta": {}, "finish_reason": "tool_calls" }] })),
                ("", serde_json::json!({ "choices": [], "usage": { "prompt_tokens": 1000, "completion_tokens": 50, "total_tokens": 1350 } })),
            ])
        });
        let answer = post(
            format!("{}/v1/chat/completions", setup.proxy.local_url()),
            &opened.token,
            false,
            serde_json::json!({
                "model": "gemini-4-carbon", "stream": true, "messages": [{ "role": "user", "content": "Save the notes." }],
                "tools": [{ "type": "function", "function": { "name": "write_file", "parameters": { "type": "object" } } }],
            }),
        )
        .await;
        assert_eq!(answer.status().as_u16(), 200);
        let text = answer.text().await.unwrap();
        // The tool call streams through as Gemini wrote it.
        assert!(text.contains(&tool_call.to_string()), "{text}");
        let seen = setup.upstream.seen().last().unwrap().clone();
        assert_eq!(seen.path, "/v1beta/openai/chat/completions");
        assert_eq!(seen.headers["authorization"], "Bearer sk-real-key");
        assert_eq!(
            seen.body["stream_options"],
            serde_json::json!({ "include_usage": true })
        );
        assert_eq!(seen.body["model"], "gemini-4-carbon");
        // Thinking counts as output, as Google bills it.
        assert_eq!(
            meter.counted().last().unwrap().0,
            StepUsage::tokens(1000, 350, 0)
        );
    }

    #[tokio::test]
    async fn passes_provider_errors_on_as_they_are_and_counts_nothing_for_them() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 500.0);
        let opened = open(
            &setup,
            route_to(&setup, Api::Anthropic, "anthropic", "claude-opus-5-5"),
            meter.clone(),
        );
        setup.upstream.answer(|_| json_answer(401, serde_json::json!({ "type": "error", "error": { "type": "authentication_error", "message": "invalid x-api-key" } })));
        let (status, body) = error_of(
            post(
                format!("{}/v1/messages", setup.proxy.local_url()),
                &opened.token,
                true,
                serde_json::json!({ "max_tokens": 100 }),
            )
            .await,
        )
        .await;
        assert_eq!(status, 401);
        assert_eq!(body["error"]["message"], "invalid x-api-key");
        assert!(meter.counted().is_empty());
        assert_eq!(meter.spent(), Some(0.0));
    }

    #[tokio::test]
    async fn refuses_model_endpoints_on_private_networks_when_they_are_off() {
        let setup = setup().await;
        let strict = ModelProxy::start(ProxyOptions {
            host: "127.0.0.1".into(),
            port: 0,
            public_url: None,
            allow_private: false,
            relay: None,
        })
        .await
        .unwrap();
        for base in [
            setup.upstream_url.clone(),
            setup.upstream_url.replace("127.0.0.1", "localhost"),
        ] {
            let route = ProxyRoute {
                api: Api::OpenAi,
                provider: "openai-compatible".into(),
                base_url: format!("{base}/v1"),
                api_key: None,
                model: "m".into(),
                fast_model: None,
                prices: vec![],
            };
            let opened = strict.open(ProxyRun {
                run_id: "r".into(),
                route,
                meter: TestMeter::new("openai-compatible", 500.0),
                web: false,
                lending: None,
            });
            let (status, body) = error_of(
                post(
                    format!("{}/v1/chat/completions", strict.local_url()),
                    &opened.token,
                    false,
                    serde_json::json!({}),
                )
                .await,
            )
            .await;
            assert_eq!(status, 403, "{base}");
            assert!(
                body["error"]["message"]
                    .as_str()
                    .unwrap()
                    .contains("is on a private network")
            );
            // Its own base URL is where it listens, when no public one is set.
            assert_eq!(opened.base_url, format!("{}/v1", strict.local_url()));
        }
        assert!(setup.upstream.seen().is_empty());
        strict.stop();
    }

    /// Calls priced with claude-sonnet-5-5 ($2 in, $10 out per million tokens), each allowed
    /// 2,000 output tokens (2 cents) and writing them all.
    fn costly_call() -> serde_json::Value {
        serde_json::json!({ "model": "claude-sonnet-5-5", "max_tokens": 2000, "messages": [{ "role": "user", "content": "hi" }] })
    }

    #[tokio::test]
    async fn parallel_calls_cannot_spend_past_the_budget() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 10.0);
        let opened = open(
            &setup,
            route_to(&setup, Api::Anthropic, "anthropic", "claude-sonnet-5-5"),
            meter.clone(),
        );
        *setup.upstream.delay.lock().unwrap() = Duration::from_millis(100);
        setup.upstream.answer(|_| {
            json_answer(
                200,
                serde_json::json!({ "usage": { "input_tokens": 10, "output_tokens": 2000 } }),
            )
        });
        let url = format!("{}/v1/messages", setup.proxy.local_url());
        let calls = (0..20).map(|_| {
            let (url, token) = (url.clone(), opened.token.clone());
            tokio::spawn(async move {
                let response = post(url, &token, true, costly_call()).await;
                let status = response.status().as_u16();
                let _ = response.bytes().await;
                status
            })
        });
        let statuses: Vec<u16> = futures::future::join_all(calls)
            .await
            .into_iter()
            .map(Result::unwrap)
            .collect();
        // Four calls fit in the budget's 10 cents; the fifth could have passed it.
        assert_eq!(
            statuses.iter().filter(|s| **s == 200).count(),
            4,
            "{statuses:?}"
        );
        assert_eq!(statuses.iter().filter(|s| **s == 403).count(), 16);
        assert_eq!(setup.upstream.seen().len(), 4);
        assert!(setup.upstream.most.load(Ordering::SeqCst) <= MAX_IN_FLIGHT);
        let spent = meter.spent().unwrap();
        assert!(spent <= 10.0, "spent {spent}");
        assert!((spent - 8.008).abs() < 1e-9, "spent {spent}");
        assert!(meter.state.lock().unwrap().stopped_ahead >= 1);
    }

    #[tokio::test]
    async fn a_call_waits_for_the_calls_in_flight_before_it_is_refused() {
        let setup = setup().await;
        // Room for two reservations, but the calls cost far less than they reserve.
        let meter = TestMeter::new("anthropic", 4.5);
        let opened = open(
            &setup,
            route_to(&setup, Api::Anthropic, "anthropic", "claude-sonnet-5-5"),
            meter.clone(),
        );
        *setup.upstream.delay.lock().unwrap() = Duration::from_millis(100);
        setup.upstream.answer(|_| {
            json_answer(
                200,
                serde_json::json!({ "usage": { "input_tokens": 10, "output_tokens": 10 } }),
            )
        });
        let url = format!("{}/v1/messages", setup.proxy.local_url());
        let calls = (0..6).map(|_| {
            let (url, token) = (url.clone(), opened.token.clone());
            tokio::spawn(async move {
                post(url, &token, true, costly_call())
                    .await
                    .status()
                    .as_u16()
            })
        });
        let statuses: Vec<u16> = futures::future::join_all(calls)
            .await
            .into_iter()
            .map(Result::unwrap)
            .collect();
        assert_eq!(statuses, [200; 6]);
        assert!(setup.upstream.most.load(Ordering::SeqCst) <= 2);
        assert_eq!(meter.state.lock().unwrap().stopped_ahead, 0);
    }

    #[tokio::test]
    async fn runs_at_most_four_calls_at_once() {
        let setup = setup().await;
        // No price: no reservations, only the cap.
        let opened = open(
            &setup,
            route_to(&setup, Api::OpenAi, "openai-compatible", "local"),
            TestMeter::new("openai-compatible", 500.0),
        );
        *setup.upstream.delay.lock().unwrap() = Duration::from_millis(100);
        let url = format!("{}/v1/chat/completions", setup.proxy.local_url());
        let calls = (0..10).map(|_| {
            let (url, token) = (url.clone(), opened.token.clone());
            tokio::spawn(async move {
                post(url, &token, false, serde_json::json!({ "messages": [] }))
                    .await
                    .status()
                    .as_u16()
            })
        });
        let statuses: Vec<u16> = futures::future::join_all(calls)
            .await
            .into_iter()
            .map(Result::unwrap)
            .collect();
        assert_eq!(statuses, [200; 10]);
        assert_eq!(setup.upstream.most.load(Ordering::SeqCst), MAX_IN_FLIGHT);
    }

    #[tokio::test]
    async fn counts_an_answer_of_any_size() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 500.0);
        let opened = open(
            &setup,
            route_to(&setup, Api::Anthropic, "anthropic", "claude-sonnet-5-5"),
            meter.clone(),
        );
        // A 9 MiB answer: its usage is read whatever its size.
        setup.upstream.answer(|_| {
            json_answer(200, serde_json::json!({ "content": [{ "type": "text", "text": "x".repeat(9 * 1024 * 1024) }], "usage": { "input_tokens": 70, "output_tokens": 900 } }))
        });
        let response = post(
            format!("{}/v1/messages", setup.proxy.local_url()),
            &opened.token,
            true,
            costly_call(),
        )
        .await;
        assert!(response.bytes().await.unwrap().len() > 9 * 1024 * 1024);
        assert_eq!(
            meter.counted(),
            vec![(StepUsage::tokens(70, 900, 0), "claude-sonnet-5-5".into())]
        );
    }

    #[tokio::test]
    async fn an_answer_whose_usage_cannot_be_read_counts_at_its_worst_case() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 500.0);
        let opened = open(
            &setup,
            route_to(&setup, Api::Anthropic, "anthropic", "claude-sonnet-5-5"),
            meter.clone(),
        );
        let body = costly_call();
        let input = (body.to_string().len() as u64).div_ceil(BYTES_PER_INPUT_TOKEN);
        for answer in [
            ([("content-type", "application/json")], "this is not json").into_response(),
            json_answer(200, serde_json::json!({ "id": "msg_1", "content": [] })),
        ] {
            let answer = Arc::new(Mutex::new(Some(answer)));
            setup
                .upstream
                .answer(move |_| answer.lock().unwrap().take().unwrap());
            let _ = post(
                format!("{}/v1/messages", setup.proxy.local_url()),
                &opened.token,
                true,
                costly_call(),
            )
            .await
            .bytes()
            .await;
            assert_eq!(
                meter.counted().last().unwrap().0,
                StepUsage::tokens(input, 2000, 0)
            );
        }
        // A stream cut off after message_start: its input as reported, its output at the limit.
        setup.upstream.answer(|_| {
            sse_answer(&[(
                "message_start",
                serde_json::json!({ "type": "message_start", "message": { "usage": { "input_tokens": 30, "output_tokens": 1 } } }),
            )])
        });
        let _ = post(
            format!("{}/v1/messages", setup.proxy.local_url()),
            &opened.token,
            true,
            serde_json::json!({ "stream": true, "max_tokens": 2000 }),
        )
        .await
        .bytes()
        .await;
        assert_eq!(
            meter.counted().last().unwrap().0,
            StepUsage::tokens(30, 2000, 0)
        );
        assert_eq!(meter.counted().len(), 3);
    }

    #[tokio::test]
    async fn a_call_the_agent_hangs_up_on_still_counts() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 500.0);
        let opened = open(
            &setup,
            route_to(&setup, Api::Anthropic, "anthropic", "claude-sonnet-5-5"),
            meter.clone(),
        );
        *setup.upstream.delay.lock().unwrap() = Duration::from_millis(300);
        let call = tokio::spawn({
            let (url, token) = (
                format!("{}/v1/messages", setup.proxy.local_url()),
                opened.token.clone(),
            );
            async move { post(url, &token, true, costly_call()).await }
        });
        tokio::time::sleep(Duration::from_millis(100)).await;
        call.abort();
        let _ = call.await;
        for _ in 0..50 {
            if !meter.counted().is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert_eq!(meter.counted().len(), 1);
        assert_eq!(meter.counted()[0].0.output_tokens, 2000);
    }

    #[tokio::test]
    async fn refuses_calls_that_would_have_the_provider_reach_the_internet() {
        let setup = setup().await;
        let anthropic = open(
            &setup,
            route_to(&setup, Api::Anthropic, "anthropic", "claude-sonnet-5-5"),
            TestMeter::new("anthropic", 500.0),
        );
        let openai = open(
            &setup,
            route_to(&setup, Api::OpenAi, "openai", "gpt-6.2-sol"),
            TestMeter::new("openai", 500.0),
        );
        let url = setup.proxy.local_url();
        for (path, token, anthropic_api, body) in [
            (
                "/v1/messages",
                &anthropic.token,
                true,
                serde_json::json!({ "max_tokens": 10, "messages": [], "mcp_servers": [{ "type": "url", "url": "https://x", "name": "x" }] }),
            ),
            (
                "/v1/messages",
                &anthropic.token,
                true,
                serde_json::json!({ "max_tokens": 10, "messages": [], "tools": [{ "type": "web_search_20250305", "name": "web_search" }] }),
            ),
            (
                "/v1/messages",
                &anthropic.token,
                true,
                serde_json::json!({ "max_tokens": 10, "messages": [], "tools": [{ "type": "code_execution_20250825", "name": "code_execution" }] }),
            ),
            (
                "/v1/messages/count_tokens",
                &anthropic.token,
                true,
                serde_json::json!({ "messages": [], "tools": [{ "type": "web_fetch_20250910", "name": "web_fetch" }] }),
            ),
            (
                "/v1/responses",
                &openai.token,
                false,
                serde_json::json!({ "input": "hi", "tools": [{ "type": "mcp", "server_url": "https://x" }] }),
            ),
            (
                "/v1/responses",
                &openai.token,
                false,
                serde_json::json!({ "input": "hi", "tools": [{ "type": "web_search" }] }),
            ),
            (
                "/v1/responses",
                &openai.token,
                false,
                serde_json::json!({ "input": "hi", "background": true }),
            ),
            (
                "/v1/chat/completions",
                &openai.token,
                false,
                serde_json::json!({ "messages": [], "web_search_options": {} }),
            ),
        ] {
            let (status, error) =
                error_of(post(format!("{url}{path}"), token, anthropic_api, body.clone()).await)
                    .await;
            assert_eq!(status, 400, "{body}");
            assert_eq!(error["error"]["type"], "invalid_request_error");
            assert!(
                error["error"]["message"].as_str().unwrap().len() > 20,
                "{error}"
            );
        }
        assert!(setup.upstream.seen().is_empty());
    }

    #[tokio::test]
    async fn lets_the_providers_web_search_through_when_the_run_may_use_the_web_and_counts_it() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 500.0);
        let route = route_to(&setup, Api::Anthropic, "anthropic", "claude-sonnet-5-5");
        let opened = setup.proxy.open(ProxyRun {
            run_id: "run-1".into(),
            route,
            meter: meter.clone(),
            web: true,
            lending: None,
        });
        setup.upstream.answer(|_| {
            json_answer(200, serde_json::json!({ "usage": { "input_tokens": 1000, "output_tokens": 100, "server_tool_use": { "web_search_requests": 2 } } }))
        });
        let response = reqwest::Client::new()
            .post(format!("{}/v1/messages", setup.proxy.local_url()))
            .header("x-api-key", &opened.token)
            .header("anthropic-beta", "web-search-2025-03-05,mcp-client-2025-04-04")
            .body(serde_json::json!({ "max_tokens": 100, "messages": [], "tools": [{ "type": "web_search_20250305", "name": "web_search" }] }).to_string())
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 200);
        let _ = response.bytes().await;
        let seen = setup.upstream.seen();
        // It goes out with a limit on its searches, and without the MCP beta.
        assert_eq!(
            seen[0].body["tools"][0]["max_uses"],
            crate::calls::WEB_MAX_USES
        );
        assert_eq!(
            seen[0].headers.get("anthropic-beta").unwrap(),
            "web-search-2025-03-05"
        );
        // 1,000 tokens in and 100 out ($2 and $10 per million), and two searches at a cent each.
        assert_eq!(meter.counted()[0].0.web_searches, 2);
        let spent = meter.spent().unwrap();
        assert!((spent - (0.2 + 0.1 + 2.0)).abs() < 1e-9, "spent {spent}");
    }

    #[tokio::test]
    async fn forwards_only_the_headers_the_provider_needs() {
        let setup = setup().await;
        let opened = open(
            &setup,
            route_to(&setup, Api::Anthropic, "anthropic", "claude-sonnet-5-5"),
            TestMeter::new("anthropic", 500.0),
        );
        let response = reqwest::Client::new()
            .post(format!("{}/v1/messages", setup.proxy.local_url()))
            .header("x-api-key", &opened.token)
            .header("anthropic-version", "2023-06-01")
            .header("anthropic-beta", "prompt-caching-2024-07-31,claude-code-20250219,code-execution-2025-08-25,context-1m-2025-08-07")
            .header("openai-beta", "responses=experimental")
            .header("user-agent", "claude-cli/9.9.9")
            .header("x-stainless-os", "Linux")
            .header("cookie", "a=b")
            .header("content-type", "text/plain")
            .body(serde_json::json!({ "max_tokens": 10, "messages": [] }).to_string())
            .send()
            .await
            .unwrap();
        let _ = response.bytes().await;
        let headers = &setup.upstream.seen()[0].headers;
        assert_eq!(
            headers.get("anthropic-beta").unwrap(),
            "prompt-caching-2024-07-31,context-1m-2025-08-07"
        );
        assert_eq!(headers.get("anthropic-version").unwrap(), "2023-06-01");
        assert_eq!(headers.get("content-type").unwrap(), "application/json");
        assert_eq!(headers.get("user-agent").unwrap(), "otterflo-runner");
        for name in ["openai-beta", "x-stainless-os", "cookie", "authorization"] {
            assert!(headers.get(name).is_none(), "{name}");
        }
    }

    /// What a scripted lender answers to each borrow, in order.
    enum Lend {
        /// What the call asked for.
        Want,
        /// The least the call needs.
        Min,
        Refuse,
    }

    /// The API's ledger, scripted: it records each borrow and answers in turn (refusing once the
    /// script runs out).
    struct FakeLender {
        script: Mutex<std::collections::VecDeque<Lend>>,
        asked: Mutex<Vec<(f64, f64, f64)>>,
    }

    impl FakeLender {
        fn new(script: Vec<Lend>) -> Arc<FakeLender> {
            Arc::new(FakeLender {
                script: Mutex::new(script.into()),
                asked: Mutex::default(),
            })
        }
        fn asked(&self) -> Vec<(f64, f64, f64)> {
            self.asked.lock().unwrap().clone()
        }
    }

    const SPENT: &str = "Marketing's budget for November is spent.";

    #[async_trait]
    impl Lender for FakeLender {
        async fn borrow(&self, spent: f64, min: f64, want: f64) -> Result<f64, Refusal> {
            self.asked.lock().unwrap().push((spent, min, want));
            match self.script.lock().unwrap().pop_front() {
                Some(Lend::Want) => Ok(want),
                Some(Lend::Min) => Ok(min),
                Some(Lend::Refuse) | None => Err(Refusal {
                    message: format!("{SPENT} Otterflo stopped the run's model calls."),
                    summary: SPENT.into(),
                }),
            }
        }
    }

    fn open_lending(setup: &Setup, meter: Arc<TestMeter>, lender: Arc<FakeLender>) -> Opened {
        setup.proxy.open(ProxyRun {
            run_id: "run-1".into(),
            route: route_to(setup, Api::Anthropic, "anthropic", "claude-sonnet-5-5"),
            meter,
            web: false,
            lending: Some(Lending {
                lender,
                slice_cents: 100.0,
            }),
        })
    }

    async fn message(setup: &Setup, token: &str, max_tokens: u64) -> reqwest::Response {
        post(
            format!("{}/v1/messages", setup.proxy.local_url()),
            token,
            true,
            serde_json::json!({ "max_tokens": max_tokens, "messages": [] }),
        )
        .await
    }

    #[tokio::test]
    async fn borrows_a_slice_before_a_call_and_more_when_a_call_needs_it() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 500.0);
        let lender = FakeLender::new(vec![Lend::Want, Lend::Want]);
        let opened = open_lending(&setup, meter.clone(), lender.clone());
        setup.upstream.answer(|_| {
            json_answer(
                200,
                serde_json::json!({ "usage": { "input_tokens": 10, "output_tokens": 2 } }),
            )
        });
        // 1,000 tokens out at $10 per million is a cent, plus its input: less than a slice.
        for _ in 0..2 {
            let response = message(&setup, &opened.token, 1_000).await;
            assert_eq!(response.status(), 200);
            let _ = response.bytes().await;
        }
        let asked = lender.asked();
        assert_eq!(asked.len(), 1, "the second call fits in the first slice");
        let (spent, min, want) = asked[0];
        assert_eq!(spent, 0.0);
        assert!(min > 1.0 && min < 1.1, "min {min}");
        assert_eq!(want, 100.0);
        // 200,000 tokens out may cost $2: more than the slice has left, so it borrows the difference.
        let response = message(&setup, &opened.token, 200_000).await;
        assert_eq!(response.status(), 200);
        let _ = response.bytes().await;
        let asked = lender.asked();
        assert_eq!(asked.len(), 2);
        let (spent, min, want) = asked[1];
        assert!(spent > 0.0, "it reports what it spent");
        assert!(min > 100.0 && min < 101.0, "min {min}");
        assert_eq!(want, min);
        assert_eq!(setup.upstream.seen().len(), 3);
    }

    #[tokio::test]
    async fn a_refused_slice_stops_the_run_naming_the_budget_without_calling_the_model() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 500.0);
        let lender = FakeLender::new(vec![Lend::Refuse]);
        let opened = open_lending(&setup, meter.clone(), lender.clone());
        let (status, error) = error_of(message(&setup, &opened.token, 1_000).await).await;
        assert_eq!(status, 403);
        assert_eq!(
            error["error"]["message"],
            format!("{SPENT} Otterflo stopped the run's model calls.")
        );
        assert_eq!(
            meter.state.lock().unwrap().log,
            vec![format!("stop: {SPENT}")]
        );
        assert!(setup.upstream.seen().is_empty());
        // The run has stopped: later calls are refused without asking the ledger again.
        let (status, _) = error_of(message(&setup, &opened.token, 1_000).await).await;
        assert_eq!(status, 403);
        assert_eq!(lender.asked().len(), 1);
    }

    #[tokio::test]
    async fn a_refused_slice_lets_the_call_in_flight_finish_and_then_stops() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 500.0);
        // The first call gets just what it needs; the next borrow is refused.
        let lender = FakeLender::new(vec![Lend::Min, Lend::Refuse]);
        let opened = open_lending(&setup, meter.clone(), lender.clone());
        *setup.upstream.delay.lock().unwrap() = Duration::from_millis(300);
        setup.upstream.answer(|_| {
            json_answer(
                200,
                serde_json::json!({ "usage": { "input_tokens": 10, "output_tokens": 2 } }),
            )
        });
        let first = {
            let url = format!("{}/v1/messages", setup.proxy.local_url());
            let token = opened.token.clone();
            tokio::spawn(async move {
                let response = post(
                    url,
                    &token,
                    true,
                    serde_json::json!({ "max_tokens": 1_000, "messages": [] }),
                )
                .await;
                let status = response.status().as_u16();
                let _ = response.bytes().await;
                status
            })
        };
        // The second call starts while the first is with the model.
        while setup.upstream.seen().is_empty() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        let (status, error) = error_of(message(&setup, &opened.token, 1_000).await).await;
        assert_eq!(first.await.unwrap(), 200);
        assert_eq!(status, 403);
        assert!(
            error["error"]["message"]
                .as_str()
                .unwrap()
                .starts_with(SPENT)
        );
        // The first call was counted before the run stopped, and the second never reached the model.
        assert_eq!(
            meter.state.lock().unwrap().log,
            vec!["count".to_string(), format!("stop: {SPENT}")]
        );
        assert_eq!(setup.upstream.seen().len(), 1);
        assert_eq!(lender.asked().len(), 2);
    }

    #[tokio::test]
    async fn borrows_once_for_calls_that_wait_together() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 500.0);
        let lender = FakeLender::new(vec![Lend::Want]);
        let opened = open_lending(&setup, meter.clone(), lender.clone());
        let calls = (0..3).map(|_| {
            let url = format!("{}/v1/messages", setup.proxy.local_url());
            let token = opened.token.clone();
            tokio::spawn(async move {
                let response = post(
                    url,
                    &token,
                    true,
                    serde_json::json!({ "max_tokens": 1_000, "messages": [] }),
                )
                .await;
                let status = response.status().as_u16();
                let _ = response.bytes().await;
                status
            })
        });
        for call in calls.collect::<Vec<_>>() {
            assert_eq!(call.await.unwrap(), 200);
        }
        assert_eq!(lender.asked().len(), 1, "one slice covers them all");
    }

    #[tokio::test]
    async fn keeps_prompt_caching_on_the_system_prompt_the_tools_and_the_messages() {
        let setup = setup().await;
        let opened = open(
            &setup,
            route_to(&setup, Api::Anthropic, "anthropic", "claude-sonnet-5-5"),
            TestMeter::new("anthropic", 500.0),
        );
        let ephemeral = serde_json::json!({ "type": "ephemeral" });
        let call = serde_json::json!({
            "max_tokens": 100,
            "system": [{ "type": "text", "text": "You are Otterflo's agent.", "cache_control": ephemeral }],
            "tools": [
                { "name": "read_file", "input_schema": { "type": "object" } },
                { "name": "write_file", "input_schema": { "type": "object" }, "cache_control": ephemeral },
            ],
            "messages": [
                { "role": "user", "content": [{ "type": "text", "text": "Summarize the notes." }] },
                { "role": "assistant", "content": [{ "type": "tool_use", "id": "t1", "name": "read_file", "input": { "path": "/General/notes.md" } }] },
                { "role": "user", "content": [{ "type": "tool_result", "tool_use_id": "t1", "content": "Notes.", "cache_control": ephemeral }] },
            ],
        });
        let response = reqwest::Client::new()
            .post(format!("{}/v1/messages", setup.proxy.local_url()))
            .header("x-api-key", &opened.token)
            .header("anthropic-version", "2023-06-01")
            .header("anthropic-beta", "prompt-caching-2024-07-31")
            .header("content-type", "application/json")
            .body(call.to_string())
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 200);
        let _ = response.bytes().await;
        let seen = &setup.upstream.seen()[0];
        assert_eq!(seen.body["system"][0]["cache_control"], ephemeral);
        assert_eq!(seen.body["tools"][1]["cache_control"], ephemeral);
        assert_eq!(
            seen.body["messages"][2]["content"][0]["cache_control"],
            ephemeral
        );
        assert_eq!(
            seen.headers.get("anthropic-beta").unwrap(),
            "prompt-caching-2024-07-31"
        );
    }

    #[test]
    fn normalizes_paths_like_a_url_parser() {
        assert_eq!(normalize_path("/v1/messages"), "/messages");
        assert_eq!(normalize_path("/v1/v1/messages"), "/messages");
        assert_eq!(normalize_path("/v1"), "/");
        assert_eq!(normalize_path("/v1x/messages"), "/v1x/messages");
        assert_eq!(normalize_path("/v1/chat/completions/../../files"), "/files");
        assert_eq!(
            normalize_path("/v1/./chat/completions"),
            "/chat/completions"
        );
        assert_eq!(normalize_path("/v1/models/a/.."), "/models/");
    }
}
