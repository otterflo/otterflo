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
//! - A call too dear for what is left goes with fewer output tokens instead, down to
//!   [`MIN_OUTPUT_TOKENS`] (contracts/spend.md, "Sizing holds"): the proxy writes the lowered
//!   limit into the call, and reserves the call as it is sent.
//! - A run that spends the workspace's money ([`Lending`]) must also have borrowed what its
//!   calls may cost from the workspace's monthly budgets: when it hasn't, it borrows the
//!   difference, at least a slice, one borrow at a time (contracts/spend.md, "Slices"). A grant
//!   that pays for less than the call asked lowers its output limit. A refusal that only waits on
//!   other runs' holds is asked again for a while; any other refused slice lets the calls in
//!   flight finish and starts no other; then the run stops, naming the budget.
//! - A run idle for a moment gives back what it borrowed and didn't spend, so it holds nothing
//!   between calls.
//! - A successful call whose final counts the proxy could not read (an answer it can't parse, a
//!   stream cut short) counts at its worst case. Nothing goes through uncounted.
//!
//! The provider can't reach the internet for the sandbox: the proxy lets through only the call
//! fields, tools and content it knows (`calls.rs`), and only the headers it needs.
//!
//! Tokens live in this process only, never in Redis or the database, and stop working when the
//! run ends.

use crate::endpoints::{is_private, is_private_literal, private_message};
use crate::prices::{
    CustomPrice, StepUsage, highest_rates_with, web_search_dollars, worst_case_write,
};
use crate::protocol::CLASSIFIER_PRICE_PROVIDER;
use async_trait::async_trait;
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use base64::Engine;
use futures::TryStreamExt;
use otterflo_model_proxy::calls::{Allowance, Shape};
use otterflo_model_proxy::usage::{Reading, UsageReader};
use otterflo_model_proxy::{body, headers, pricing, routes, stream};
use std::collections::HashMap;
use std::fmt;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;

pub const TOKEN_PREFIX: &str = "ofp_";
/// Model calls one run may have going at once. More wait for a place.
pub const MAX_IN_FLIGHT: usize = 4;
pub use otterflo_model_proxy::{
    BYTES_PER_INPUT_TOKEN, DEFAULT_MAX_OUTPUT_TOKENS, MIN_OUTPUT_TOKENS,
};
/// What a lowered output limit may add to a call's body, at most, as input it reserves: the
/// limit's field when the call named none, and a longer number.
const CAP_SLACK_BYTES: usize = 64;
const MAX_BODY_BYTES: usize = 32 * 1024 * 1024;
/// A model call that sends nothing for this long is cut off.
const IDLE: Duration = Duration::from_secs(10 * 60);

/// The API an agent speaks to its model.
pub use otterflo_model_proxy::routes::Api;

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
    /// Otterflo Cloud's model gateway (`base_url`, with the run's token as the key): its refusal
    /// of a used-up plan allowance stops the run as a spent budget does.
    pub cloud: bool,
    /// A run on Auto: the other models its router may pick (contracts/model-routing.md, "Model
    /// proxy"), each a route of its own with its `model`, its provider, key and prices, and no
    /// fast model or routes of its own. A call that names one goes there and is priced at its own
    /// price. Empty: a run on one model.
    pub routed: Vec<ProxyRoute>,
    /// Auto's classifier (contracts/model-routing.md, "Classifier"): server runners only.
    pub classifier: Option<ClassifierRoute>,
}

impl ProxyRoute {
    /// The route a call goes on: one of Auto's (`routed`), else the run's own.
    fn at(&self, routed: Option<usize>) -> &ProxyRoute {
        routed.and_then(|i| self.routed.get(i)).unwrap_or(self)
    }

    /// Whether the run is on Auto, so its calls announce the model they go to.
    fn routes(&self) -> bool {
        !self.routed.is_empty()
    }
}

/// Where Auto's classifier calls go (contracts/model-routing.md, "Classifier"): `POST /systemone`
/// with the run's token reaches `<base_url>/systemone` with the real key. Each call is priced per
/// token at `price_model`'s rates in the price table, under `CLASSIFIER_PRICE_PROVIDER`.
#[derive(Clone)]
pub struct ClassifierRoute {
    pub provider: String,
    pub model: String,
    /// The price table's id for `model` (`classifier_price_id`), such as `jev-latest`.
    pub price_model: String,
    /// The classifier's API root, such as https://api.typesafe.ai/v1.
    pub base_url: String,
    /// The real key. It never leaves this process.
    pub api_key: String,
}

impl fmt::Debug for ClassifierRoute {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ClassifierRoute")
            .field("provider", &self.provider)
            .field("model", &self.model)
            .field("base_url", &self.base_url)
            .field("price_model", &self.price_model)
            .field("api_key", &"[hidden]")
            .finish()
    }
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
            .field("cloud", &self.cloud)
            .field("routed", &self.routed)
            .field("classifier", &self.classifier)
            .finish()
    }
}

/// A finished call as it is priced: the model that made it, and its route's provider and prices.
#[derive(Clone, Copy, Debug)]
pub struct Priced<'a> {
    pub provider: &'a str,
    pub model: &'a str,
    pub prices: &'a [CustomPrice],
}

/// The run's side of the accounting: its spend so far and its budget.
pub trait Meter: Send + Sync {
    /// What the run spent so far, in cents. None once a call's model had no price: the run's
    /// cost is unknown then, and only its time budget applies.
    fn spent_cents(&self) -> Option<f64>;
    fn budget_cents(&self) -> f64;
    /// Counts a finished call, priced at the model that made it, with its route's provider and
    /// prices (a routed call's own: contracts/model-routing.md, "Model proxy").
    fn count(&self, usage: StepUsage, call: Priced<'_>);
    /// A run on Auto sent a model call on another model, or at another thinking level, than the
    /// last one it announced (contracts/model-routing.md, "In the run view"): its `model.routed` event.
    fn routed(&self, provider: &str, model: &str, thinking: Option<&str>) {
        let _ = (provider, model, thinking);
    }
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
    /// The run is stopping (a person's or Otterflo's stop, a move, its time limit): its calls in
    /// flight are cut by the stop, not by the agent, so each counts what it used, never its worst
    /// case (contracts/spend.md, "Settling").
    fn stopping(&self) -> bool {
        false
    }
}

/// Why a slice was refused: what the waiting call answers the agent, and the line for the run's
/// summary.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Refusal {
    pub message: String,
    pub summary: String,
    /// Only other runs' holds are short of it now: the call asks again for a while instead of
    /// stopping the run (contracts/spend.md, "Sizing holds").
    pub retryable: bool,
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

    /// Gives back what the run borrowed beyond `spent_cents + keep_cents`
    /// (`POST /internal/runs/:runId/spend/release`, contracts/spend.md, "Slices"). Returns what
    /// the run has borrowed after it.
    async fn release(&self, spent_cents: f64, keep_cents: f64) -> Result<f64, String> {
        Ok(spent_cents + keep_cents)
    }
}

/// A run that spends the workspace's money borrows it in slices of at least `slice_cents`.
#[derive(Clone)]
pub struct Lending {
    pub lender: Arc<dyn Lender>,
    pub slice_cents: f64,
    pub waits: SpendWaits,
}

/// How long a lent run waits, and when it gives back what it holds (contracts/spend.md,
/// "Sizing holds").
#[derive(Clone, Debug)]
pub struct SpendWaits {
    /// The waits before asking again after a refusal that only waits on other runs' holds; the
    /// last repeats.
    pub retry: Vec<Duration>,
    /// The longest a call waits on other runs' holds before the refusal stands.
    pub retry_for: Duration,
    /// How long a run has no call in flight before it gives back what it holds.
    pub idle: Duration,
}

impl Default for SpendWaits {
    fn default() -> Self {
        SpendWaits {
            retry: [1, 2, 4, 8, 15].map(Duration::from_secs).to_vec(),
            retry_for: Duration::from_secs(5 * 60),
            idle: Duration::from_secs(2),
        }
    }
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
    /// One borrow (or release) at a time for the run.
    borrowing: tokio::sync::Mutex<()>,
    /// Counts calls admitted and finished: a release waits for it to stay still while the run is idle.
    activity: AtomicU64,
    settled: Notify,
    closed: CancellationToken,
    /// A run on Auto: the provider, model and thinking level its last `model.routed` named.
    announced: Mutex<Option<(String, String, Option<String>)>>,
}

struct Inner {
    runs: Mutex<HashMap<String, Arc<Entry>>>,
    base: String,
    allow_private: bool,
    client: reqwest::Client,
    relay: Option<Arc<dyn McpRelay>>,
    /// With run host names on (run_hosts.rs): a token works only on its sandbox's own name.
    host_check: std::sync::OnceLock<crate::run_hosts::HostCheck>,
}

/// The path a remote runner's sandboxes reach the Otterflo MCP server on, through this proxy.
pub const MCP_RELAY_PATH: &str = "/mcp";

/// The largest MCP call a runner relays, on a server (`run_hosts.rs`) and a remote runner
/// (`remote/relay.rs`) alike: write_file with a binary file as base64, up to 25 MB, is about
/// 34 MB of JSON (contracts/agent-runs.md, "Files as base64"). The API's own limit for an MCP
/// request, as packages/agent-registry/tools.json has it (`limits`, checked in rules.rs).
pub const MAX_MCP_CALL_BYTES: usize = 40 * 1024 * 1024;

/// What a relay answers a larger call with.
pub fn mcp_call_too_large() -> String {
    format!(
        "This MCP call is larger than {} MiB.",
        MAX_MCP_CALL_BYTES / 1024 / 1024
    )
}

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
            activity: AtomicU64::new(0),
            settled: Notify::new(),
            closed: CancellationToken::new(),
            announced: Mutex::new(None),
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

    /// With run host names on: each token works only on its run's sandbox's own name, as the
    /// edge passes it in `check.header` (run_hosts.rs). Once only.
    pub fn check_hosts(&self, check: crate::run_hosts::HostCheck) {
        let _ = self.inner.host_check.set(check);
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
    let header = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
    routes::token_of(header("x-api-key"), header("authorization"), TOKEN_PREFIX)
}

/// A model call as it goes out.
struct Rewritten {
    body: Vec<u8>,
    /// The checked call, to lower its output limit before it goes; None for an empty body.
    call: Option<(body::Call, Shape)>,
    /// Its inline images, reserved as images, not as their base64 text.
    images: pricing::InlineImages,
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
            call: None,
            images: Default::default(),
            model: route.model.clone(),
            max_output_tokens: DEFAULT_MAX_OUTPUT_TOKENS,
            web_input_tokens: 0,
            web_searches: 0,
        });
    }
    let mut call = body::parse(raw, shape, allowance)
        .map_err(|why| ProxyError::new(StatusCode::BAD_REQUEST, "invalid_request_error", why))?;
    let model = match (&route.fast_model, call.model()) {
        (Some(fast), Some(asked)) if fast == asked => fast.clone(),
        _ => route.model.clone(),
    };
    call.set_model(&model);
    call.ask_for_stream_usage(route.api, path);
    Ok(Rewritten {
        body: call.to_bytes(),
        images: call.inline_images(),
        model,
        max_output_tokens: call.max_output_tokens,
        web_input_tokens: call.web_input_tokens,
        web_searches: call.web_searches,
        call: Some((call, shape)),
    })
}

impl Rewritten {
    /// Lowers the call's output limit to `tokens` and writes its body again
    /// (contracts/spend.md, "Sizing holds").
    fn cap(&mut self, tokens: u64, route: &ProxyRoute) {
        if let Some((call, shape)) = self.call.as_mut() {
            // OpenAI's own models take `max_completion_tokens`; other OpenAI-style servers `max_tokens`.
            call.cap_output_tokens(*shape, tokens, route.provider == "openai");
            self.max_output_tokens = call.max_output_tokens;
            self.body = call.to_bytes();
        }
    }
}

/// A call's worst case as a line in its output tokens: what its input and web searches may
/// cost, and each output token, in cents (contracts/spend.md, "Sizing holds").
#[derive(Clone, Copy, Debug)]
struct Price {
    fixed_cents: f64,
    per_output_cents: f64,
    /// What [`CAP_SLACK_BYTES`] more of input may cost: kept back whenever the call is lowered.
    slack_cents: f64,
    asked_output: u64,
    /// The least its output may be lowered to: the ask when it can't be lowered.
    floor_output: u64,
}

impl Price {
    fn cents(&self, output: u64) -> f64 {
        self.fixed_cents + output as f64 * self.per_output_cents
    }

    /// Its worst case as asked.
    fn full(&self) -> f64 {
        self.cents(self.asked_output)
    }

    /// The least a call lowered to its floor needs reserved.
    fn least(&self) -> f64 {
        if self.floor_output < self.asked_output {
            self.cents(self.floor_output) + self.slack_cents
        } else {
            self.full()
        }
    }

    /// Whether `cents` pays for the call at its floor.
    fn fits_floor(&self, cents: f64) -> bool {
        self.floor_output < self.asked_output && cents >= self.least()
    }

    /// The most output `cents` pays for, lowered, at most the ask.
    fn output_for(&self, cents: f64) -> u64 {
        if self.per_output_cents <= 0.0 {
            return self.asked_output;
        }
        let tokens =
            ((cents - self.slack_cents - self.fixed_cents) / self.per_output_cents).floor();
        if tokens.is_finite() && tokens > 0.0 {
            (tokens as u64).min(self.asked_output)
        } else {
            0
        }
    }
}

/// A call's worst case with `output` tokens out: its estimated input (and what web tools may add
/// to it), all that output, and every web search it may run, at the model's highest rates.
/// Input is reserved as if it were all written to the prompt cache for an hour, its dearest price,
/// on a provider whose API writes the cache at a price (packages/model-prices/prices.json).
fn worst_case(
    route: &ProxyRoute,
    model: &str,
    body_bytes: usize,
    call: &Rewritten,
    output: u64,
) -> (StepUsage, Option<f64>) {
    let usage = pricing::worst_case_usage_with_images(
        body_bytes,
        call.images,
        output,
        call.web_input_tokens,
        call.web_searches,
    );
    let write = worst_case_write(&route.provider);
    let searches = match call.web_searches {
        0 => Some(0.0),
        n => web_search_dollars(&route.provider).map(|price| n as f64 * price * 100.0),
    };
    let cents = highest_rates_with(&route.prices, &route.provider, model, chrono::Utc::now())
        .zip(searches)
        .map(|(rates, searches)| pricing::worst_case_cents(rates, write, usage, searches));
    (usage, cents)
}

/// The call's worst case as a line in its output tokens ([`Price`]); None when its model or its
/// web searches have no price.
fn price_of(route: &ProxyRoute, model: &str, call: &Rewritten) -> Option<Price> {
    let bytes = call.body.len();
    let fixed_cents = worst_case(route, model, bytes, call, 0).1?;
    let slack_cents = worst_case(route, model, bytes + CAP_SLACK_BYTES, call, 0).1? - fixed_cents;
    let million = worst_case(route, model, bytes, call, 1_000_000).1?;
    let asked_output = call.max_output_tokens;
    let floor_output = match &call.call {
        Some((checked, _)) => checked.floor_output_tokens(),
        None => asked_output,
    };
    Some(Price {
        fixed_cents,
        per_output_cents: (million - fixed_cents) / 1_000_000.0,
        slack_cents: slack_cents.max(0.0),
        asked_output,
        floor_output,
    })
}

fn money(cents: f64) -> String {
    format!("${:.2}", (cents.max(0.0)) / 100.0)
}

/// How a call counts once it is done: at its model's price on its route (the run's own, or one of
/// Auto's), or at a fixed price (Auto's classifier).
#[derive(Clone, Debug)]
enum Counted {
    Model {
        routed: Option<usize>,
        model: String,
    },
    /// Auto's classifier: priced at its price table model, under `CLASSIFIER_PRICE_PROVIDER`.
    Classifier { price_model: String },
}

impl Counted {
    fn name(&self) -> &str {
        match self {
            Counted::Model { model, .. } => model,
            Counted::Classifier { .. } => "The classifier",
        }
    }
}

/// A call in flight: its place among the run's calls, and what it reserved.
struct Ticket {
    entry: Arc<Entry>,
    reserved_cents: f64,
    worst: StepUsage,
    counted: Counted,
    /// The call went to the provider, so it may have cost something.
    sent: bool,
    done: bool,
}

impl Ticket {
    /// Counts the call (before its reservation goes, so the run's spend never drops below
    /// it in between), then gives its place and reservation back. A lent run left with no call
    /// in flight gives back what it holds a moment later.
    fn finish(&mut self, usage: Option<StepUsage>) {
        if self.done {
            return;
        }
        self.done = true;
        if let Some(usage) = usage {
            match &self.counted {
                Counted::Model { routed, model } => {
                    let route = self.entry.run.route.at(*routed);
                    self.entry.run.meter.count(
                        usage,
                        Priced {
                            provider: &route.provider,
                            model,
                            prices: &route.prices,
                        },
                    );
                }
                Counted::Classifier { price_model } => self.entry.run.meter.count(
                    usage,
                    Priced {
                        provider: CLASSIFIER_PRICE_PROVIDER,
                        model: price_model,
                        prices: &[],
                    },
                ),
            }
        }
        let idle = {
            let mut flight = self.entry.flight.lock().unwrap();
            flight.calls = flight.calls.saturating_sub(1);
            flight.reserved_cents -= self.reserved_cents;
            if flight.calls == 0 || flight.reserved_cents < 0.0 {
                flight.reserved_cents = 0.0;
            }
            flight.calls == 0
        };
        let mark = self.entry.activity.fetch_add(1, AtomicOrdering::SeqCst) + 1;
        if idle {
            release_when_idle(&self.entry, mark);
        }
        self.entry.settled.notify_waiters();
    }

    /// Lowers what the call reserved to its worst case as it is sent (after its output limit was
    /// lowered to fit what it reserved).
    fn shrink(&mut self, cents: f64, worst: StepUsage) {
        let cents = cents.min(self.reserved_cents);
        let mut flight = self.entry.flight.lock().unwrap();
        flight.reserved_cents = (flight.reserved_cents - (self.reserved_cents - cents)).max(0.0);
        self.reserved_cents = cents;
        self.worst = worst;
    }

    /// What a finished model call counts as. A successful call without its final counts counts
    /// at its worst case, with the input it reported, if any. A provider error counts what it
    /// reported, usually nothing.
    fn charge(&self, status: StatusCode, reading: Reading) -> Option<StepUsage> {
        if self.cut_by_stop() && status.is_success() {
            return Some(stream::charge_cut(self.worst, Some(reading)));
        }
        stream::charge(self.worst, status.is_success(), reading)
    }

    /// The run is stopping, so a call that didn't end was cut by the stop.
    fn cut_by_stop(&self) -> bool {
        self.entry.run.meter.stopping()
    }

    /// What a call that went out and got no answer counts as: its worst case, or, cut by the
    /// run's stop, its input alone.
    fn unanswered(&self) -> StepUsage {
        if self.cut_by_stop() {
            stream::charge_cut(self.worst, None)
        } else {
            self.worst
        }
    }
}

impl Drop for Ticket {
    fn drop(&mut self) {
        // The agent hung up before the answer came: a call that went out counts at its worst
        // case, unless the run's stop cut it (contracts/spend.md, "Settling").
        let usage = self.sent.then(|| self.unanswered());
        self.finish(usage);
    }
}

/// What an admitted call needs next.
enum Next {
    Wait,
    /// It needs at least `min_cents` more than the run borrowed and hasn't reserved, and would
    /// like `want_cents`, from this much borrowed.
    Borrow {
        min_cents: f64,
        want_cents: f64,
        from_cents: f64,
        /// What the run borrowed already pays for the call lowered to its floor: a refusal
        /// lowers the call to that instead of stopping the run (contracts/spend.md, "Sizing holds").
        soft: bool,
    },
}

/// Why a call of a run whose cost can't be counted is refused while a budget charges the run.
const UNKNOWN_COST: &str = "This run's cost can't be counted (its model has no price), and a spending budget charges it, so Otterflo can't keep its calls inside it. An owner or admin can set the model's price under model providers.";

/// An admitted call: its ticket, and the output limit it goes with when it had to be lowered.
struct Admitted {
    ticket: Ticket,
    lowered: Option<u64>,
}

/// Waits for a place among the run's calls and for room in its budget (and in what it borrowed),
/// then reserves. A call whose worst case doesn't fit goes with fewer output tokens when its floor
/// fits (contracts/spend.md, "Sizing holds").
async fn admit(
    entry: &Arc<Entry>,
    price: Option<Price>,
    worst: StepUsage,
    counted: Counted,
) -> Result<Admitted, ProxyError> {
    let model = counted.name().to_string();
    // This call's own borrow got a grant: it may go with what that pays for.
    let mut granted = false;
    let mut retries = 0usize;
    let mut waited = Duration::ZERO;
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
            // A model without a price can't be kept inside a budget that charges the run: the API
            // refuses such a start (`model_unpriced`, contracts/spend.md), and so does the proxy,
            // whatever model a call ends up on. Without one, only the run's time limit applies.
            if price.is_none() && entry.run.lending.is_some() {
                return Err(ProxyError::new(
                    StatusCode::FORBIDDEN,
                    "permission_error",
                    format!(
                        "{model} has no price, and a spending budget charges this run, so Otterflo can't keep it inside it. An owner or admin can set its price under model providers."
                    ),
                ));
            }
            // Nor can a run whose cost is unknown (it started on a model with no price, such as an
            // Auto run's default), whatever this call's own price: a priced call would go with
            // nothing held and nothing added to a known cost (contracts/model-routing.md, "Spend").
            // The classifier's calls are held here too.
            if meter.spent_cents().is_none() && entry.run.lending.is_some() {
                return Err(ProxyError::new(
                    StatusCode::FORBIDDEN,
                    "permission_error",
                    UNKNOWN_COST,
                ));
            }
            if flight.calls < MAX_IN_FLIGHT {
                let take = |flight: &mut Flight, cents: f64, price: &Price| {
                    flight.calls += 1;
                    flight.reserved_cents += cents;
                    entry.activity.fetch_add(1, AtomicOrdering::SeqCst);
                    let lowered = (cents < price.full()).then(|| price.output_for(cents));
                    Admitted {
                        ticket: Ticket {
                            entry: entry.clone(),
                            reserved_cents: cents,
                            worst,
                            counted: counted.clone(),
                            sent: false,
                            done: false,
                        },
                        lowered,
                    }
                };
                match (meter.spent_cents(), price) {
                    (Some(spent), Some(price)) => {
                        let budget = meter.budget_cents();
                        let room = budget - spent - flight.reserved_cents;
                        let full = price.full();
                        // What the run's own limit lets the call reserve: all it asks, or, with no
                        // other call in flight, what is left when that pays for its floor.
                        let target = if full <= room {
                            Some(full)
                        } else if flight.calls == 0 && price.fits_floor(room) {
                            Some(room)
                        } else if flight.calls == 0 {
                            drop(flight);
                            meter.stop_ahead_of_budget();
                            return Err(ProxyError::new(
                                StatusCode::FORBIDDEN,
                                "permission_error",
                                format!(
                                    "This model call could cost up to {}, more than the {} left of the run's spending limit of {}, so Otterflo stopped the run.",
                                    money(full),
                                    money(budget - spent),
                                    money(budget)
                                ),
                            ));
                        } else {
                            // The calls in flight will settle for less than they reserved, or not.
                            None
                        };
                        if let Some(target) = target {
                            let credit = entry.credit.lock().unwrap();
                            match (&entry.run.lending, &credit.refused) {
                                (None, _) => return Ok(take(&mut flight, target, &price)),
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
                                (Some(_), None) => {
                                    let free =
                                        credit.borrowed_cents - spent - flight.reserved_cents;
                                    if target <= free {
                                        return Ok(take(&mut flight, target, &price));
                                    }
                                    // What a grant paid for: the call goes lowered to it.
                                    if granted && price.fits_floor(free) {
                                        return Ok(take(&mut flight, free, &price));
                                    }
                                    next = Next::Borrow {
                                        min_cents: price.least().min(target) - free,
                                        want_cents: target - free,
                                        from_cents: credit.borrowed_cents,
                                        soft: price.fits_floor(free),
                                    };
                                }
                            }
                        }
                    }
                    _ => {
                        flight.calls += 1;
                        entry.activity.fetch_add(1, AtomicOrdering::SeqCst);
                        return Ok(Admitted {
                            ticket: Ticket {
                                entry: entry.clone(),
                                reserved_cents: 0.0,
                                worst,
                                counted: counted.clone(),
                                sent: false,
                                done: false,
                            },
                            lowered: None,
                        });
                    }
                }
            }
        }
        if let Next::Borrow {
            min_cents,
            want_cents,
            from_cents,
            soft,
        } = next
        {
            match borrow(entry, min_cents, want_cents, from_cents, soft).await {
                // Granted, or refused while what the run holds pays for the call lowered: it goes with what it has.
                Borrowed::Granted | Borrowed::Short => granted = true,
                Borrowed::Retry(refusal) => {
                    wait_for_holds(entry, refusal, &mut retries, &mut waited).await?;
                }
                Borrowed::Other => {}
            }
            continue;
        }
        tokio::select! {
            _ = &mut settled => {}
            _ = entry.closed.cancelled() => {}
        }
    }
}

/// A refusal that only waits on other runs' holds: waits before the call asks again, or, past
/// [`SpendWaits::retry_for`], lets the refusal stand (contracts/spend.md, "Sizing holds").
async fn wait_for_holds(
    entry: &Arc<Entry>,
    refusal: Refusal,
    retries: &mut usize,
    waited: &mut Duration,
) -> Result<(), ProxyError> {
    let Some(lending) = &entry.run.lending else {
        return Ok(());
    };
    let waits = &lending.waits;
    let delay = waits
        .retry
        .get(*retries)
        .or(waits.retry.last())
        .copied()
        .unwrap_or(Duration::from_secs(15));
    if *waited + delay > waits.retry_for {
        let mut credit = entry.credit.lock().unwrap();
        credit.refused.get_or_insert(Refusal {
            retryable: false,
            ..refusal
        });
        drop(credit);
        entry.settled.notify_waiters();
        return Ok(());
    }
    *retries += 1;
    *waited += delay;
    tokio::select! {
        _ = tokio::time::sleep(delay) => Ok(()),
        _ = entry.closed.cancelled() => Err(ProxyError::token()),
    }
}

/// What came of a borrow.
enum Borrowed {
    /// This call's borrow got a grant.
    Granted,
    /// Only other runs' holds are short of it now: ask again later.
    Retry(Refusal),
    /// Refused for good, borrowed by another call of the run, or the run ended.
    Other,
    /// Refused, but what the run borrowed already pays for the call lowered to its floor: nothing
    /// is recorded, and the call goes with that.
    Short,
}

/// Borrows at least `min_cents` and up to `want_cents` (at least a slice) for a call, unless
/// another call of the run borrowed since `from_cents` was read. Wakes the run's waiting calls
/// when it is done. `soft`: the run's credit already pays for the call lowered to its floor, so a
/// refusal is no stop.
async fn borrow(
    entry: &Arc<Entry>,
    min_cents: f64,
    want_cents: f64,
    from_cents: f64,
    soft: bool,
) -> Borrowed {
    let Some(lending) = entry.run.lending.clone() else {
        return Borrowed::Other;
    };
    let turn = tokio::select! {
        turn = entry.borrowing.lock() => turn,
        _ = entry.closed.cancelled() => return Borrowed::Other,
    };
    {
        let credit = entry.credit.lock().unwrap();
        if credit.refused.is_some() || credit.borrowed_cents > from_cents {
            return Borrowed::Other;
        }
    }
    // The API grants whole cents, rounding the least up.
    let min = min_cents.max(0.01);
    let want = want_cents.max(min).max(lending.slice_cents);
    let spent = entry.run.meter.spent_cents().unwrap_or(0.0);
    let outcome = tokio::select! {
        outcome = lending.lender.borrow(spent, min, want) => outcome,
        _ = entry.closed.cancelled() => return Borrowed::Other,
    };
    let borrowed = {
        let mut credit = entry.credit.lock().unwrap();
        match outcome {
            Ok(granted) if granted >= min => {
                credit.borrowed_cents += granted;
                Borrowed::Granted
            }
            // The budgets have no more for it, but the call can go lowered with what the run holds.
            Ok(granted) if soft => {
                credit.borrowed_cents += granted.max(0.0);
                Borrowed::Short
            }
            Err(_) if soft => Borrowed::Short,
            Ok(_) => {
                credit.refused = Some(Refusal {
                    message: "The workspace's budgets gave this run less than its next model call could cost, so Otterflo stopped its model calls.".into(),
                    summary: "The workspace's budgets had too little left for the run's next model call.".into(),
                    retryable: false,
                });
                Borrowed::Other
            }
            Err(refusal) if refusal.retryable => Borrowed::Retry(refusal),
            Err(refusal) => {
                credit.refused = Some(refusal);
                Borrowed::Other
            }
        }
    };
    drop(turn);
    entry.settled.notify_waiters();
    borrowed
}

/// A lent run with no call in flight: once it has stayed so for [`SpendWaits::idle`] (`mark`
/// unchanged), it gives back what it borrowed and didn't spend (contracts/spend.md, "Sizing
/// holds"), so it holds nothing between calls.
fn release_when_idle(entry: &Arc<Entry>, mark: u64) {
    let Some(lending) = &entry.run.lending else {
        return;
    };
    let Ok(runtime) = tokio::runtime::Handle::try_current() else {
        return;
    };
    let (entry, idle) = (entry.clone(), lending.waits.idle);
    runtime.spawn(async move {
        tokio::select! {
            _ = tokio::time::sleep(idle) => {}
            _ = entry.closed.cancelled() => return,
        }
        if entry.activity.load(AtomicOrdering::SeqCst) == mark {
            release(&entry).await;
        }
    });
}

/// Gives back what the run borrowed beyond what it spent and what its calls in flight reserved.
/// Its credit is lowered first, so no call counts on money that is going back; a release that
/// fails leaves the rest to the run's settling.
async fn release(entry: &Arc<Entry>) {
    let Some(lending) = entry.run.lending.clone() else {
        return;
    };
    let turn = tokio::select! {
        turn = entry.borrowing.lock() => turn,
        _ = entry.closed.cancelled() => return,
    };
    let (spent, keep) = {
        let flight = entry.flight.lock().unwrap();
        let mut credit = entry.credit.lock().unwrap();
        let Some(spent) = entry.run.meter.spent_cents() else {
            return;
        };
        let keep = flight.reserved_cents;
        if credit.refused.is_some() || credit.borrowed_cents - spent - keep < 0.01 {
            return;
        }
        credit.borrowed_cents = spent + keep;
        (spent, keep)
    };
    let outcome = tokio::select! {
        outcome = lending.lender.release(spent, keep) => outcome,
        _ = entry.closed.cancelled() => return,
    };
    if let Err(error) = outcome {
        tracing::warn!(
            "Model proxy: run {}: could not give back what it held: {error}",
            entry.run.run_id
        );
    }
    drop(turn);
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
    // A token planted in another run's sandbox works only from its own (run_hosts.rs).
    crate::run_hosts::allowed(inner.host_check.get(), &entry.run.run_id, request.headers())
        .map_err(|message| ProxyError::new(StatusCode::FORBIDDEN, "permission_error", message))?;
    let run_route = &entry.run.route;
    let path = routes::normalize_path(request.uri().path());
    let method = request.method().clone();
    // Auto's classifier (contracts/model-routing.md, "Classifier").
    if path == CLASSIFIER_PATH
        && let Some(classifier) = &run_route.classifier
    {
        return classify(inner, &entry, classifier, request).await;
    }
    // The path's API: the run's own, else that of one of Auto's models.
    let not_forwarded = || {
        ProxyError::new(
            StatusCode::NOT_FOUND,
            "not_found_error",
            format!("Otterflo's model proxy does not forward {method} {path}."),
        )
    };
    let (api, forwarded) = match routes::route(run_route.api, method.as_str(), &path) {
        Some(forwarded) => (run_route.api, forwarded),
        None => run_route
            .routed
            .iter()
            .map(|route| route.api)
            .find(|api| *api != run_route.api)
            .and_then(|api| routes::route(api, method.as_str(), &path).map(|f| (api, f)))
            .ok_or_else(not_forwarded)?,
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
    let raw = match forwarded.shape {
        Some(_) => Some(
            axum::body::to_bytes(request.into_body(), MAX_BODY_BYTES)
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
                })?,
        ),
        None => None,
    };
    // Which route the call goes on: one of Auto's models when it names one, else the run's own.
    // Only a run on Auto reads the call twice.
    let asked = match &raw {
        Some(raw) if run_route.routes() => peek(raw),
        _ => Asked::default(),
    };
    let routed = pick_route(run_route, api, asked.model.as_deref(), forwarded.model_call)?;
    let route_info = run_route.at(routed);
    let allowance = Allowance {
        web: entry.run.web,
        priced_search: web_search_dollars(&route_info.provider).is_some(),
    };

    let mut call = Rewritten {
        body: Vec::new(),
        call: None,
        images: Default::default(),
        model: route_info.model.clone(),
        max_output_tokens: DEFAULT_MAX_OUTPUT_TOKENS,
        web_input_tokens: 0,
        web_searches: 0,
    };
    if let (Some(shape), Some(raw)) = (forwarded.shape, &raw) {
        call = rewrite(raw, route_info, &path, shape, allowance)?;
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
        let (worst, _) = worst_case(
            route_info,
            &model,
            call.body.len(),
            &call,
            call.max_output_tokens,
        );
        let admitted = admit(
            &entry,
            price_of(route_info, &model, &call),
            worst,
            Counted::Model {
                routed,
                model: model.clone(),
            },
        )
        .await?;
        let mut ticket = admitted.ticket;
        // Too dear for what is left: it goes with the output its reservation pays for, and
        // reserves what it costs at most as it is sent (contracts/spend.md, "Sizing holds").
        if let Some(tokens) = admitted.lowered {
            call.cap(tokens, route_info);
            let (worst, cents) = worst_case(
                route_info,
                &model,
                call.body.len(),
                &call,
                call.max_output_tokens,
            );
            ticket.shrink(cents.unwrap_or(ticket.reserved_cents), worst);
            tracing::debug!(
                "Model proxy: run {}: lowered a call's output limit to {} tokens to fit what is left",
                entry.run.run_id,
                call.max_output_tokens
            );
        }
        Some(ticket)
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
            let sent = headers::anthropic_headers(
                headers
                    .get("anthropic-version")
                    .and_then(|v| v.to_str().ok()),
                headers
                    .get_all("anthropic-beta")
                    .iter()
                    .filter_map(|v| v.to_str().ok()),
                allowance,
            );
            outgoing = outgoing.header("anthropic-version", sent.version);
            let betas = sent.asked;
            let kept = sent.betas;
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
        if run_route.routes() {
            announce(
                &entry,
                &route_info.provider,
                &model,
                asked.thinking.as_deref(),
            );
        }
    }
    let answer = match outgoing.send().await {
        Ok(answer) => answer,
        Err(error) => {
            // A call that never connected costs nothing. One that broke off after it went out may
            // have cost something, so it counts at its worst case.
            if let Some(mut ticket) = ticket.take() {
                let usage = (!error.is_connect() && !is_private_refusal(&error))
                    .then(|| ticket.unanswered());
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
        if headers::passes_back(name.as_str())
            && let (Ok(name), Ok(value)) = (
                HeaderName::from_bytes(name.as_str().as_bytes()),
                HeaderValue::from_bytes(value.as_bytes()),
            )
        {
            response = response.header(name, value);
        }
    }
    let status = StatusCode::from_u16(status.as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let run_id = entry.run.run_id.clone();
    // Otterflo Cloud's gateway refuses in the provider's own error shape. A used-up plan
    // allowance (`plan_limit`) stops the run as a spent budget does, with the gateway's words
    // (contracts/cloud-services.md, "The gateway"); the agent gets the refusal as it came.
    if route_info.cloud && status == StatusCode::FORBIDDEN {
        let body = answer.bytes().await.unwrap_or_default();
        settle(ticket, status, Reading::default(), &run_id);
        if let Some(message) = plan_limit_message(&body) {
            entry.run.meter.stop_for_spend(&message);
        }
        return response.body(Body::from(body)).map_err(|_| {
            ProxyError::new(
                StatusCode::BAD_GATEWAY,
                "api_error",
                "Otterflo's model proxy could not pass the answer on.",
            )
        });
    }
    // The call is counted once: at its end, when it breaks off, or when the agent hangs up.
    let counted = stream::Metered::new(
        answer.bytes_stream(),
        UsageReader::new(content_type.as_deref()),
        move |reading| settle(ticket, status, reading, &run_id),
    )
    .map_err(|error| std::io::Error::other(describe(&error)));
    response.body(Body::from_stream(counted)).map_err(|_| {
        ProxyError::new(
            StatusCode::BAD_GATEWAY,
            "api_error",
            "Otterflo's model proxy could not pass the answer on.",
        )
    })
}

/// Auto's classifier's path (contracts/model-routing.md, "Classifier"), with or without `/v1`.
const CLASSIFIER_PATH: &str = "/systemone";
/// The most a classifier call may send.
const MAX_CLASSIFIER_BYTES: usize = 1024 * 1024;

/// What the proxy reads of a call before it picks its route: the model it names, and the thinking
/// level it asks for (Anthropic's `output_config.effort`, Chat Completions' `reasoning_effort`, the
/// Responses API's `reasoning.effort`), for `model.routed`.
#[derive(Debug, Default, PartialEq, Eq)]
struct Asked {
    model: Option<String>,
    thinking: Option<String>,
}

/// Reads a call's model and thinking level without keeping the rest. A body it can't read names
/// neither: the checks after it say what is wrong.
fn peek(raw: &[u8]) -> Asked {
    #[derive(serde::Deserialize)]
    struct Peek {
        #[serde(default)]
        model: Option<serde_json::Value>,
        #[serde(default)]
        output_config: Option<serde_json::Value>,
        #[serde(default)]
        reasoning_effort: Option<serde_json::Value>,
        #[serde(default)]
        reasoning: Option<serde_json::Value>,
    }
    let Ok(peek) = serde_json::from_slice::<Peek>(raw) else {
        return Asked::default();
    };
    let text = |value: Option<&serde_json::Value>| {
        value
            .and_then(serde_json::Value::as_str)
            .map(|text| text.chars().take(40).collect::<String>())
    };
    let effort =
        |value: &Option<serde_json::Value>| text(value.as_ref().and_then(|v| v.get("effort")));
    Asked {
        model: text(peek.model.as_ref()),
        thinking: effort(&peek.output_config)
            .or_else(|| text(peek.reasoning_effort.as_ref()))
            .or_else(|| effort(&peek.reasoning)),
    }
}

/// The route a call on `api` goes on (contracts/model-routing.md, "Model proxy"): None for the
/// run's own, Some for one of Auto's. On the run's own API, a call that names one of Auto's models
/// goes there and any other is the run's, as before. On another API (one only Auto's models speak),
/// a model call must name one of them; anything else goes to the first of them on that API.
fn pick_route(
    run: &ProxyRoute,
    api: Api,
    asked: Option<&str>,
    model_call: bool,
) -> Result<Option<usize>, ProxyError> {
    let own = api == run.api
        && asked
            .is_some_and(|asked| asked == run.model || run.fast_model.as_deref() == Some(asked));
    if own {
        return Ok(None);
    }
    if let Some(asked) = asked
        && let Some(index) = run
            .routed
            .iter()
            .position(|route| route.api == api && route.model == asked)
    {
        return Ok(Some(index));
    }
    if api == run.api {
        return Ok(None);
    }
    if model_call {
        return Err(ProxyError::new(
            StatusCode::BAD_REQUEST,
            "invalid_request_error",
            format!(
                "{} isn't one of the models this run may use.",
                asked.unwrap_or("A call without a model")
            ),
        ));
    }
    Ok(run.routed.iter().position(|route| route.api == api))
}

/// Sends `model.routed` when a run on Auto's call goes to another model or thinking level than the
/// last one it announced (contracts/model-routing.md, "In the run view").
fn announce(entry: &Entry, provider: &str, model: &str, thinking: Option<&str>) {
    let now = (
        provider.to_string(),
        model.to_string(),
        thinking.map(str::to_string),
    );
    {
        let mut announced = entry.announced.lock().unwrap();
        if announced.as_ref() == Some(&now) {
            return;
        }
        *announced = Some(now);
    }
    entry.run.meter.routed(provider, model, thinking);
}

/// Auto's classifier call (contracts/model-routing.md, "Classifier"): `POST /systemone` with the
/// run's token goes to the deployment's classifier with its real key, as JSON of at most 1 MiB,
/// with the classifier's model in it. It is priced per token at the price table's rates, inside the
/// run's budget and what it borrowed, as any model call: it holds its input estimated from its size
/// (`classifier_input_estimate`; System One's output is free), and counts the answer's
/// `usage.input_tokens` and `usage.output_tokens`, or the estimate when the answer has none. Its key
/// is never logged.
async fn classify(
    inner: &Inner,
    entry: &Arc<Entry>,
    classifier: &ClassifierRoute,
    request: Request,
) -> Result<Response, ProxyError> {
    if request.method() != axum::http::Method::POST {
        return Err(ProxyError::new(
            StatusCode::NOT_FOUND,
            "not_found_error",
            format!(
                "Otterflo's model proxy does not forward {} {CLASSIFIER_PATH}.",
                request.method()
            ),
        ));
    }
    if let Some(reason) = entry.run.meter.refusal() {
        return Err(ProxyError::new(
            StatusCode::FORBIDDEN,
            "permission_error",
            reason,
        ));
    }
    // TypeSafe takes images only with its opt-in header: the one header of the agent's that goes on.
    let images = request
        .headers()
        .get(CLASSIFIER_IMAGES_HEADER)
        .and_then(|v| v.to_str().ok())
        == Some("true");
    let raw = axum::body::to_bytes(request.into_body(), MAX_CLASSIFIER_BYTES)
        .await
        .map_err(|_| {
            ProxyError::new(
                StatusCode::PAYLOAD_TOO_LARGE,
                "request_too_large",
                "A classifier call may send at most 1 MiB.",
            )
        })?;
    let mut body = match serde_json::from_slice::<serde_json::Value>(&raw) {
        Ok(serde_json::Value::Object(body)) => body,
        _ => {
            return Err(ProxyError::new(
                StatusCode::BAD_REQUEST,
                "invalid_request_error",
                "A classifier call must send a JSON object.",
            ));
        }
    };
    body.insert(
        "model".into(),
        serde_json::Value::String(classifier.model.clone()),
    );
    let target = format!(
        "{}{CLASSIFIER_PATH}",
        classifier.base_url.trim_end_matches('/')
    );
    let url = reqwest::Url::parse(&target).map_err(|_| {
        ProxyError::new(
            StatusCode::BAD_GATEWAY,
            "api_error",
            "The classifier's address is not valid.",
        )
    })?;
    let host = url.host_str().unwrap_or("").to_string();
    if !inner.allow_private && is_private_literal(&host) == Some(true) {
        return Err(ProxyError::private(
            host.trim_start_matches('[').trim_end_matches(']'),
        ));
    }
    let sent = serde_json::Value::Object(body).to_string();
    let worst = StepUsage::tokens(classifier_input_estimate(sent.len()), 0, 0);
    let price = crate::prices::rates_for(
        CLASSIFIER_PRICE_PROVIDER,
        &classifier.price_model,
        worst.input_tokens,
        chrono::Utc::now(),
    )
    .and_then(|rates| pricing::cost_cents(rates, worst, None))
    .map(|cents| Price {
        fixed_cents: cents,
        per_output_cents: 0.0,
        slack_cents: 0.0,
        asked_output: 0,
        floor_output: 0,
    });
    let counted = Counted::Classifier {
        price_model: classifier.price_model.clone(),
    };
    let mut ticket = admit(entry, price, worst, counted).await?.ticket;
    let mut outgoing = inner
        .client
        .post(url.clone())
        .header("accept-encoding", "identity")
        .header("user-agent", "otterflo-runner")
        .header("content-type", "application/json")
        .header("authorization", format!("Bearer {}", classifier.api_key));
    if images {
        outgoing = outgoing.header(CLASSIFIER_IMAGES_HEADER, "true");
    }
    ticket.sent = true;
    let answer = match outgoing.body(sent).send().await {
        Ok(answer) => answer,
        Err(error) => {
            // One that never connected costs nothing; one that broke off counts its price.
            let usage =
                (!error.is_connect() && !is_private_refusal(&error)).then(|| ticket.unanswered());
            ticket.finish(usage);
            if is_private_refusal(&error) {
                return Err(ProxyError::private(&host));
            }
            tracing::warn!(
                "Model proxy: run {}: the classifier: {}",
                entry.run.run_id,
                describe(&error)
            );
            return Err(ProxyError::new(
                StatusCode::BAD_GATEWAY,
                "api_error",
                format!(
                    "The classifier at {} could not be reached: {}",
                    authority(&url),
                    describe(&error)
                ),
            ));
        }
    };
    let status = StatusCode::from_u16(answer.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let content_type = answer
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/json")
        .to_string();
    let bytes = answer.bytes().await;
    // A refused call (its status says so) costs nothing; an answer counts its own usage, or the
    // estimate when it reports none; one that broke off counts the estimate.
    ticket.finish(match (&bytes, status.is_success()) {
        (Ok(answer), true) => Some(classifier_usage(answer).unwrap_or(worst)),
        (Err(_), _) => Some(worst),
        (Ok(_), false) => None,
    });
    let bytes = bytes.map_err(|error| {
        ProxyError::new(
            StatusCode::BAD_GATEWAY,
            "api_error",
            format!("The classifier's answer broke off: {}", describe(&error)),
        )
    })?;
    Response::builder()
        .status(status)
        .header("content-type", content_type)
        .body(Body::from(bytes))
        .map_err(|_| {
            ProxyError::new(
                StatusCode::BAD_GATEWAY,
                "api_error",
                "Otterflo's model proxy could not pass the answer on.",
            )
        })
}

/// TypeSafe's opt-in header for images in a classifier call.
const CLASSIFIER_IMAGES_HEADER: &str = "typesafe-danger-zone-images";

/// A classifier call's input tokens before it goes (contracts/model-routing.md, "Classifier"): its
/// body's bytes divided by 4, rounded up, images' base64 included, which is at least what System One
/// counts for its text and images. What the call holds; and what it counts when the answer reports
/// no usage.
pub fn classifier_input_estimate(body_bytes: usize) -> u64 {
    (body_bytes as u64).div_ceil(BYTES_PER_INPUT_TOKEN)
}

/// The usage a System One answer reports: `usage.input_tokens` and `usage.output_tokens`
/// (TypeSafe's docs, and OpenRouter's System One endpoint, read 2026-12-10). None when it has
/// none, or no input count.
fn classifier_usage(answer: &[u8]) -> Option<StepUsage> {
    let value: serde_json::Value = serde_json::from_slice(answer).ok()?;
    let usage = value.get("usage")?;
    let input = usage.get("input_tokens")?.as_u64()?;
    let output = usage
        .get("output_tokens")
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);
    Some(StepUsage::tokens(input, output, 0))
}

fn authority(url: &reqwest::Url) -> String {
    match (url.host_str(), url.port()) {
        (Some(host), Some(port)) => format!("{host}:{port}"),
        (Some(host), None) => host.to_string(),
        _ => url.to_string(),
    }
}

/// The gateway's words when a cloud run's plan allowance is used up: `error.code` is `plan_limit`
/// in both the Anthropic and the OpenAI error shape.
fn plan_limit_message(body: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let error = value.get("error")?;
    (error.get("code")?.as_str()? == "plan_limit").then(|| {
        error
            .get("message")
            .and_then(|m| m.as_str())
            .filter(|m| !m.trim().is_empty())
            .unwrap_or("This month's Otterflo Cloud model allowance is used up.")
            .chars()
            .take(500)
            .collect()
    })
}

/// Counts a finished call. Only model calls count: reading a stored response or the model list
/// costs nothing.
fn settle(ticket: Option<Ticket>, status: StatusCode, reading: Reading, run_id: &str) {
    if let Some(mut ticket) = ticket {
        let usage = ticket.charge(status, reading);
        if !reading.complete && status.is_success() && !ticket.cut_by_stop() {
            tracing::warn!(
                "Model proxy: run {run_id}: a model call ended without its usage, so it counts at its worst case"
            );
        }
        ticket.finish(usage);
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
    use crate::prices::{Usage, add_step_with};
    use axum::body::Bytes;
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
        /// The run is stopping: a person's stop, a move.
        stopping: bool,
        /// What happened, in order: "count" for a counted call, "stop: <summary>" for a spend stop.
        log: Vec<String>,
        /// Each `model.routed`, as "provider/model · thinking".
        routed: Vec<String>,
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
        /// A run whose model has no price: its cost is unknown from the start, as a segment's is.
        fn unpriced(provider: &str, budget: f64) -> Arc<TestMeter> {
            Arc::new(TestMeter {
                provider: provider.into(),
                budget,
                state: Mutex::new(MeterState::default()),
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
        fn count(&self, usage: StepUsage, call: Priced<'_>) {
            let mut state = self.state.lock().unwrap();
            let total = Usage {
                input_tokens: 0,
                output_tokens: 0,
                cost_cents: state.spent,
            };
            state.spent = add_step_with(
                call.prices,
                total,
                call.provider,
                call.model,
                usage,
                chrono::Utc::now(),
            )
            .cost_cents;
            state.counted.push((usage, call.model.to_string()));
            // A call on another provider than the run's: one of Auto's models.
            if call.provider != self.provider {
                state
                    .log
                    .push(format!("count on {}/{}", call.provider, call.model));
            } else {
                state.log.push("count".into());
            }
        }
        fn routed(&self, provider: &str, model: &str, thinking: Option<&str>) {
            self.state.lock().unwrap().routed.push(format!(
                "{provider}/{model}{}",
                thinking.map(|t| format!(" · {t}")).unwrap_or_default()
            ));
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
        fn stopping(&self) -> bool {
            self.state.lock().unwrap().stopping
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
            cloud: false,
            routed: Vec::new(),
            classifier: None,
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

    /// A run on Claude Sonnet whose router may also pick Claude Haiku and GPT-6.2 Sol, each with
    /// its own key (contracts/model-routing.md, "Model proxy").
    fn auto_route(setup: &Setup) -> ProxyRoute {
        let mut run = route_to(setup, Api::Anthropic, "anthropic", "claude-sonnet-5-5");
        let mut haiku = route_to(setup, Api::Anthropic, "anthropic", "claude-haiku-5-5");
        haiku.api_key = Some("sk-haiku-key".into());
        let mut sol = route_to(setup, Api::OpenAi, "openai", "gpt-6.2-sol");
        sol.api_key = Some("sk-openai-key".into());
        run.routed = vec![haiku, sol];
        run
    }

    #[tokio::test]
    async fn sends_a_call_for_one_of_autos_models_to_its_provider_at_its_own_price() {
        let setup = setup().await;
        setup.upstream.answer(|seen| {
            if seen.path.ends_with("/messages") {
                json_answer(200, serde_json::json!({ "usage": { "input_tokens": 100_000, "output_tokens": 0 } }))
            } else {
                json_answer(200, serde_json::json!({ "usage": { "prompt_tokens": 100_000, "completion_tokens": 0 } }))
            }
        });
        let meter = TestMeter::new("anthropic", 500.0);
        let opened = open(&setup, auto_route(&setup), meter.clone());
        let messages = format!("{}/v1/messages", setup.proxy.local_url());
        let chat = format!("{}/v1/chat/completions", setup.proxy.local_url());
        let call =
            |model: &str| serde_json::json!({ "model": model, "max_tokens": 100, "messages": [] });
        // Haiku, on the run's own API, with its own key and at adaptive thinking's effort.
        let mut haiku = call("claude-haiku-5-5");
        haiku["thinking"] = serde_json::json!({ "type": "adaptive" });
        haiku["output_config"] = serde_json::json!({ "effort": "high" });
        assert_eq!(
            post(messages.clone(), &opened.token, true, haiku.clone())
                .await
                .status(),
            200
        );
        // Again: nothing new to announce.
        assert_eq!(
            post(messages.clone(), &opened.token, true, haiku)
                .await
                .status(),
            200
        );
        // GPT-6.2 Sol, on an API only Auto's models speak.
        let mut sol = call("gpt-6.2-sol");
        sol["reasoning_effort"] = serde_json::json!("medium");
        assert_eq!(
            post(chat.clone(), &opened.token, false, sol).await.status(),
            200
        );
        // A model the run may not use on that API is refused; on the run's own API, it gets the run's model.
        let (status, error) =
            error_of(post(chat, &opened.token, false, call("gpt-6-luna")).await).await;
        assert_eq!(status, 400, "{error}");
        assert!(
            error["error"]["message"]
                .as_str()
                .unwrap()
                .contains("gpt-6-luna isn't one of the models")
        );
        assert_eq!(
            post(messages, &opened.token, true, call("claude-anything"))
                .await
                .status(),
            200
        );

        let seen = setup.upstream.seen();
        let sent: Vec<(String, String, String)> = seen
            .iter()
            .map(|s| {
                let key = s
                    .headers
                    .get("x-api-key")
                    .or_else(|| s.headers.get("authorization"))
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .to_string();
                (
                    s.path.clone(),
                    s.body["model"].as_str().unwrap_or("").to_string(),
                    key,
                )
            })
            .collect();
        assert_eq!(
            sent,
            [
                (
                    "/v1/messages".into(),
                    "claude-haiku-5-5".into(),
                    "sk-haiku-key".into()
                ),
                (
                    "/v1/messages".into(),
                    "claude-haiku-5-5".into(),
                    "sk-haiku-key".into()
                ),
                (
                    "/v1/chat/completions".into(),
                    "gpt-6.2-sol".into(),
                    "Bearer sk-openai-key".into()
                ),
                (
                    "/v1/messages".into(),
                    "claude-sonnet-5-5".into(),
                    "sk-real-key".into()
                ),
            ]
        );
        // Adaptive thinking and its effort reach the provider.
        assert_eq!(
            seen[0].body["output_config"],
            serde_json::json!({ "effort": "high" })
        );
        // Each call counted at its own model's price, on its own provider.
        let at = |provider: &str, model: &str| {
            crate::prices::step_cost_cents(
                provider,
                model,
                StepUsage::tokens(100_000, 0, 0),
                chrono::Utc::now(),
            )
            .unwrap()
        };
        let expected = 2.0 * at("anthropic", "claude-haiku-5-5")
            + at("openai", "gpt-6.2-sol")
            + at("anthropic", "claude-sonnet-5-5");
        assert!(
            (meter.spent().unwrap() - expected).abs() < 1e-9,
            "{:?} vs {expected}",
            meter.spent()
        );
        let state = meter.state.lock().unwrap();
        assert!(
            state
                .log
                .contains(&"count on openai/gpt-6.2-sol".to_string()),
            "{:?}",
            state.log
        );
        // model.routed at each change of model or thinking level.
        assert_eq!(
            state.routed,
            [
                "anthropic/claude-haiku-5-5 · high",
                "openai/gpt-6.2-sol · medium",
                "anthropic/claude-sonnet-5-5"
            ]
        );
    }

    #[tokio::test]
    async fn announces_nothing_for_a_run_on_one_model() {
        let setup = setup().await;
        let meter = TestMeter::new("openai", 500.0);
        let opened = open(
            &setup,
            route_to(&setup, Api::OpenAi, "openai", "gpt-6.2-sol"),
            meter.clone(),
        );
        let body = serde_json::json!({ "model": "gpt-6.2-sol", "max_tokens": 10, "messages": [], "reasoning_effort": "high" });
        assert_eq!(
            post(
                format!("{}/v1/chat/completions", setup.proxy.local_url()),
                &opened.token,
                false,
                body
            )
            .await
            .status(),
            200
        );
        assert!(meter.state.lock().unwrap().routed.is_empty());
        // And no classifier: its path isn't forwarded.
        let (status, _) = error_of(
            post(
                format!("{}/systemone", setup.proxy.local_url()),
                &opened.token,
                false,
                serde_json::json!({}),
            )
            .await,
        )
        .await;
        assert_eq!(status, 404);
    }

    fn with_classifier(setup: &Setup) -> ProxyRoute {
        let mut route = auto_route(setup);
        route.classifier = Some(ClassifierRoute {
            provider: "typesafe".into(),
            model: "jev-latest".into(),
            price_model: "jev-latest".into(),
            base_url: format!("{}/v1", setup.upstream_url),
            api_key: "ts-real-key".into(),
        });
        route
    }

    #[tokio::test]
    async fn forwards_autos_classifier_calls_with_its_key_and_counts_their_tokens() {
        let setup = setup().await;
        setup.upstream.answer(|seen| {
            if seen.body["state"]["fail"] == true {
                json_answer(500, serde_json::json!({ "error": "busy" }))
            } else if seen.body["state"]["quiet"] == true {
                // An answer without its usage counts the call's estimate.
                json_answer(200, serde_json::json!({ "answers": {} }))
            } else {
                json_answer(
                    200,
                    serde_json::json!({
                        "model": "jev-1.14.0",
                        "answers": { "class": { "type": "choice", "choice": "analysis" } },
                        "usage": { "input_tokens": 1000, "output_tokens": 50 }
                    }),
                )
            }
        });
        let meter = TestMeter::new("anthropic", 500.0);
        let opened = open(&setup, with_classifier(&setup), meter.clone());
        let url = format!("{}/v1/systemone", setup.proxy.local_url());
        let ask = serde_json::json!({ "model": "anything", "state": { "prompt": "Compare Q3 and Q4" }, "questions": {} });
        let answer = reqwest::Client::new()
            .post(&url)
            .bearer_auth(&opened.token)
            .header("typesafe-danger-zone-images", "true")
            .header("x-other", "no")
            .body(ask.to_string())
            .send()
            .await
            .unwrap();
        assert_eq!(answer.status(), 200);
        let body: serde_json::Value = answer.json().await.unwrap();
        assert_eq!(body["answers"]["class"]["choice"], "analysis");
        let seen = setup.upstream.seen();
        assert_eq!(seen[0].path, "/v1/systemone");
        assert_eq!(seen[0].body["model"], "jev-latest");
        assert_eq!(seen[0].body["state"]["prompt"], "Compare Q3 and Q4");
        assert_eq!(seen[0].headers["authorization"], "Bearer ts-real-key");
        assert_eq!(seen[0].headers["typesafe-danger-zone-images"], "true");
        assert!(seen[0].headers.get("x-other").is_none());
        // A refused call costs nothing; a body that isn't an object never goes.
        let failed = serde_json::json!({ "state": { "fail": true }, "questions": {} });
        assert_eq!(
            post(url.clone(), &opened.token, false, failed)
                .await
                .status(),
            500
        );
        let (status, _) =
            error_of(post(url.clone(), &opened.token, false, serde_json::json!(["x"])).await).await;
        assert_eq!(status, 400);
        assert_eq!(setup.upstream.seen().len(), 2);
        let quiet = serde_json::json!({ "state": { "quiet": true }, "questions": {} });
        assert_eq!(post(url, &opened.token, false, quiet).await.status(), 200);
        let sent = setup.upstream.seen()[2].body.to_string().len();
        // Counted at Jev's price per token, as TypeSafe's (provider `typesafe`): the answer's own
        // 1,000 input tokens, then the quiet answer's estimate, its body's bytes / 4.
        let counted = meter.counted();
        assert_eq!(
            counted
                .iter()
                .map(|(usage, model)| (usage.input_tokens, usage.output_tokens, model.as_str()))
                .collect::<Vec<_>>(),
            [
                (1000, 50, "jev-latest"),
                (classifier_input_estimate(sent), 0, "jev-latest")
            ]
        );
        let state = meter.state.lock().unwrap();
        assert_eq!(
            state.log,
            [
                "count on typesafe/jev-latest",
                "count on typesafe/jev-latest"
            ]
        );
        // Classifier calls are never announced as the run's model.
        assert!(state.routed.is_empty());
    }

    #[test]
    fn reads_a_system_one_answers_usage_and_estimates_a_calls_input() {
        let usage = |body: serde_json::Value| classifier_usage(body.to_string().as_bytes());
        let read = usage(serde_json::json!({ "answers": {}, "usage": { "input_tokens": 428, "output_tokens": 73 } })).unwrap();
        assert_eq!((read.input_tokens, read.output_tokens), (428, 73));
        let input_only = usage(serde_json::json!({ "usage": { "input_tokens": 12 } })).unwrap();
        assert_eq!((input_only.input_tokens, input_only.output_tokens), (12, 0));
        assert!(usage(serde_json::json!({ "answers": {} })).is_none());
        assert!(usage(serde_json::json!({ "usage": { "output_tokens": 3 } })).is_none());
        assert!(classifier_usage(b"not json").is_none());
        // Bytes / 4, rounded up.
        assert_eq!(classifier_input_estimate(0), 0);
        assert_eq!(classifier_input_estimate(9), 3);
        assert_eq!(classifier_input_estimate(1_048_576), 262_144);
        // At $0.042 a million input tokens, output free: 1,000 tokens cost 0.0042 cents.
        let rates =
            crate::prices::rates_for("typesafe", "jev-latest", 1000, chrono::Utc::now()).unwrap();
        let cents = pricing::cost_cents(rates, StepUsage::tokens(1000, 50, 0), None).unwrap();
        assert!((cents - 0.0042).abs() < 1e-12, "{cents}");
    }

    #[tokio::test]
    async fn keeps_classifier_calls_inside_the_runs_budget() {
        let setup = setup().await;
        // Less than the call's estimated input could cost at Jev's price.
        let meter = TestMeter::new("anthropic", 0.000_001);
        let opened = open(&setup, with_classifier(&setup), meter.clone());
        let ask = serde_json::json!({ "state": {}, "questions": {} });
        let (status, error) = error_of(
            post(
                format!("{}/v1/systemone", setup.proxy.local_url()),
                &opened.token,
                false,
                ask,
            )
            .await,
        )
        .await;
        assert_eq!(status, 403, "{error}");
        assert!(setup.upstream.seen().is_empty());
        assert_eq!(meter.state.lock().unwrap().stopped_ahead, 1);
    }

    #[test]
    fn reads_the_model_and_thinking_level_a_call_asks_for() {
        let asked = |body: serde_json::Value| peek(body.to_string().as_bytes());
        assert_eq!(
            asked(
                serde_json::json!({ "model": "claude-opus-5-5", "output_config": { "effort": "max" } })
            ),
            Asked {
                model: Some("claude-opus-5-5".into()),
                thinking: Some("max".into())
            }
        );
        assert_eq!(
            asked(serde_json::json!({ "model": "gpt-6.2-sol", "reasoning_effort": "xhigh" }))
                .thinking
                .as_deref(),
            Some("xhigh")
        );
        assert_eq!(
            asked(serde_json::json!({ "model": "gpt-6.2-sol", "reasoning": { "effort": "low" } }))
                .thinking
                .as_deref(),
            Some("low")
        );
        assert_eq!(
            asked(serde_json::json!({ "model": 7, "reasoning": "x" })),
            Asked::default()
        );
        assert_eq!(peek(b"not json"), Asked::default());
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
    async fn sends_a_cloud_runs_calls_to_the_gateway_with_its_token_and_stops_at_a_used_up_allowance()
     {
        let setup = setup().await;
        // Anthropic: the gateway's base for the provider, then /v1/messages; the run's token as x-api-key.
        let meter = TestMeter::new("anthropic", 500.0);
        let mut route = route_to(&setup, Api::Anthropic, "anthropic", "claude-sonnet-5-5");
        route.base_url = format!("{}/models/anthropic", setup.upstream_url);
        route.api_key = Some("ofcm_run_token".into());
        route.cloud = true;
        let opened = open(&setup, route, meter.clone());
        let ok = reqwest::Client::new()
            .post(format!("{}/v1/messages", setup.proxy.local_url()))
            .header("x-api-key", &opened.token)
            .header("content-type", "application/json")
            .body(r#"{"model":"x","max_tokens":10,"messages":[]}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(ok.status(), 200);
        let _ = ok.bytes().await.unwrap();
        let call = setup.upstream.seen().last().unwrap().clone();
        assert_eq!(call.path, "/models/anthropic/v1/messages");
        assert_eq!(call.headers.get("x-api-key").unwrap(), "ofcm_run_token");
        assert_eq!(call.body["model"], "claude-sonnet-5-5");

        // OpenAI: the gateway's /models/openai/v1 base; the token as a bearer.
        let mut openai = route_to(&setup, Api::OpenAi, "openai", "gpt-6.2-sol");
        openai.base_url = format!("{}/models/openai/v1", setup.upstream_url);
        openai.api_key = Some("ofcm_run_token".into());
        openai.cloud = true;
        let second = open(&setup, openai, TestMeter::new("openai", 500.0));
        let ok = post(
            format!("{}/v1/chat/completions", setup.proxy.local_url()),
            &second.token,
            false,
            serde_json::json!({ "messages": [] }),
        )
        .await;
        assert_eq!(ok.status(), 200);
        let _ = ok.bytes().await.unwrap();
        let call = setup.upstream.seen().last().unwrap().clone();
        assert_eq!(call.path, "/models/openai/v1/chat/completions");
        assert_eq!(
            call.headers.get("authorization").unwrap(),
            "Bearer ofcm_run_token"
        );

        // The gateway refuses: the plan's allowance is used up. The agent gets the refusal as it
        // came, and the run stops as for a spent budget, with the gateway's words.
        let words = "This month's Otterflo Cloud model allowance is used up. A server admin can change the plan on app.otterflo.com, or add a model provider of the workspace's own.";
        setup.upstream.answer(move |_| {
            json_answer(
                403,
                serde_json::json!({ "type": "error", "error": { "type": "permission_error", "code": "plan_limit", "message": words } }),
            )
        });
        let refused = reqwest::Client::new()
            .post(format!("{}/v1/messages", setup.proxy.local_url()))
            .header("x-api-key", &opened.token)
            .header("content-type", "application/json")
            .body(r#"{"model":"x","max_tokens":10,"messages":[]}"#)
            .send()
            .await
            .unwrap();
        let (status, body) = error_of(refused).await;
        assert_eq!(status, 403);
        assert_eq!(body["error"]["code"], "plan_limit");
        assert_eq!(
            meter.state.lock().unwrap().log.last().unwrap(),
            &format!("stop: {words}")
        );
        assert!(meter.refusal().is_some());

        // Another refusal of the gateway's (a model the token doesn't name) stops nothing.
        let other = TestMeter::new("anthropic", 500.0);
        let mut route = route_to(&setup, Api::Anthropic, "anthropic", "claude-sonnet-5-5");
        route.base_url = format!("{}/models/anthropic", setup.upstream_url);
        route.cloud = true;
        let third = open(&setup, route, other.clone());
        setup.upstream.answer(|_| {
            json_answer(
                403,
                serde_json::json!({ "type": "error", "error": { "type": "permission_error", "code": "model_not_allowed", "message": "No." } }),
            )
        });
        let refused = reqwest::Client::new()
            .post(format!("{}/v1/messages", setup.proxy.local_url()))
            .header("x-api-key", &third.token)
            .header("content-type", "application/json")
            .body(r#"{"model":"x","max_tokens":10,"messages":[]}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(refused.status(), 403);
        assert!(other.refusal().is_none());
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
            cloud: false,
            routed: Vec::new(),
            classifier: None,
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
                cloud: false,
                routed: Vec::new(),
                classifier: None,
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

    /// The QA's Stop all: a helper stopped in the middle of a call was charged that call's worst
    /// case, its whole slice. A call the run's stop cuts counts what it used (contracts/spend.md,
    /// "Settling").
    #[tokio::test]
    async fn a_call_the_runs_stop_cuts_counts_what_it_used_not_its_worst_case() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 500.0);
        let opened = open(
            &setup,
            route_to(&setup, Api::Anthropic, "anthropic", "claude-sonnet-5-5"),
            meter.clone(),
        );
        let body = costly_call();
        let input = (body.to_string().len() as u64).div_ceil(BYTES_PER_INPUT_TOKEN);
        // Cut before its answer came: its input, nothing out.
        *setup.upstream.delay.lock().unwrap() = Duration::from_millis(300);
        let call = tokio::spawn({
            let (url, token) = (
                format!("{}/v1/messages", setup.proxy.local_url()),
                opened.token.clone(),
            );
            async move { post(url, &token, true, costly_call()).await }
        });
        tokio::time::sleep(Duration::from_millis(100)).await;
        meter.state.lock().unwrap().stopping = true;
        call.abort();
        let _ = call.await;
        for _ in 0..50 {
            if !meter.counted().is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert_eq!(
            meter.counted(),
            vec![(StepUsage::tokens(input, 0, 0), "claude-sonnet-5-5".into())]
        );

        // Cut while streaming: the input it reported and what it wrote, not its 2,000 tokens.
        *setup.upstream.delay.lock().unwrap() = Duration::ZERO;
        setup.upstream.answer(|_| {
            sse_answer(&[
                (
                    "message_start",
                    serde_json::json!({ "type": "message_start", "message": { "usage": { "input_tokens": 30, "output_tokens": 1 } } }),
                ),
                (
                    "content_block_delta",
                    serde_json::json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "text_delta", "text": "Reading the brief now." } }),
                ),
            ])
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
            StepUsage::tokens(30, 8, 0)
        );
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
            otterflo_model_proxy::calls::WEB_MAX_USES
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
        /// This much, whatever was asked.
        Cents(f64),
        Refuse,
        /// Refused while other runs hold the money (`retryable`).
        Busy,
    }

    /// The API's ledger, scripted: it records each borrow and answers in turn (refusing once the
    /// script runs out).
    struct FakeLender {
        script: Mutex<std::collections::VecDeque<Lend>>,
        asked: Mutex<Vec<(f64, f64, f64)>>,
        released: Mutex<Vec<(f64, f64)>>,
    }

    impl FakeLender {
        fn new(script: Vec<Lend>) -> Arc<FakeLender> {
            Arc::new(FakeLender {
                script: Mutex::new(script.into()),
                asked: Mutex::default(),
                released: Mutex::default(),
            })
        }
        fn asked(&self) -> Vec<(f64, f64, f64)> {
            self.asked.lock().unwrap().clone()
        }
        fn released(&self) -> Vec<(f64, f64)> {
            self.released.lock().unwrap().clone()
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
                Some(Lend::Cents(cents)) => Ok(cents),
                Some(Lend::Busy) => Err(Refusal {
                    message: format!("{INCLUDED} Add your own key in Settings."),
                    summary: INCLUDED.into(),
                    retryable: true,
                }),
                Some(Lend::Refuse) | None => Err(Refusal {
                    message: format!("{SPENT} Otterflo stopped the run's model calls."),
                    summary: SPENT.into(),
                    retryable: false,
                }),
            }
        }
        async fn release(&self, spent: f64, keep: f64) -> Result<f64, String> {
            self.released.lock().unwrap().push((spent, keep));
            Ok(spent + keep)
        }
    }

    const INCLUDED: &str = "This month's included AI is used up.";

    /// A lent run on claude-opus-5-5 ($4 in, $20 out per million tokens) with short waits.
    fn open_opus(
        setup: &Setup,
        meter: Arc<TestMeter>,
        lender: Arc<FakeLender>,
        waits: SpendWaits,
    ) -> Opened {
        setup.proxy.open(ProxyRun {
            run_id: "run-1".into(),
            route: route_to(setup, Api::Anthropic, "anthropic", "claude-opus-5-5"),
            meter,
            web: false,
            lending: Some(Lending {
                lender,
                slice_cents: 100.0,
                waits,
            }),
        })
    }

    fn quick() -> SpendWaits {
        SpendWaits {
            retry: vec![Duration::from_millis(10)],
            retry_for: Duration::from_secs(60),
            idle: Duration::from_secs(60),
        }
    }

    /// An agent's call on claude-opus-5-5: 64,000 tokens out and about 30,000 in (120,000 bytes),
    /// as Claude Code sends one, with `extra` fields. Its worst case is about $1.52: $1.28 out and
    /// $0.24 in, written to the cache for an hour.
    fn agents_call(extra: serde_json::Value) -> serde_json::Value {
        let mut call = serde_json::json!({
            "model": "claude-opus-5-5",
            "max_tokens": 64_000,
            "messages": [{ "role": "user", "content": "x".repeat(120_000) }],
        });
        for (key, value) in extra.as_object().unwrap() {
            call[key] = value.clone();
        }
        call
    }

    /// What a call as the provider saw it could cost at most on claude-opus-5-5, in cents.
    fn opus_worst(seen: &Seen) -> f64 {
        let input = (seen.body.to_string().len() as f64 / 4.0).ceil();
        let output = seen.body["max_tokens"].as_f64().unwrap();
        (input * 4.0 * 2.0 + output * 20.0) / 1_000_000.0 * 100.0
    }

    fn opus_answer(setup: &Setup) {
        setup.upstream.answer(|_| {
            json_answer(
                200,
                serde_json::json!({ "usage": { "input_tokens": 30_000, "output_tokens": 500 } }),
            )
        });
    }

    /// The alpha's QA (contracts/spend.md, "Sizing holds"): a helper with a $1.31 slice stopped at
    /// its first call, which could cost about $1.52. Now the call goes with fewer output tokens.
    #[tokio::test]
    async fn lowers_a_calls_output_to_what_the_runs_limit_pays_for() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 131.0);
        let opened = open(
            &setup,
            route_to(&setup, Api::Anthropic, "anthropic", "claude-opus-5-5"),
            meter.clone(),
        );
        opus_answer(&setup);
        let url = format!("{}/v1/messages", setup.proxy.local_url());
        let response = post(url, &opened.token, true, agents_call(serde_json::json!({}))).await;
        assert_eq!(response.status(), 200);
        let _ = response.bytes().await;
        let seen = &setup.upstream.seen()[0];
        let sent = seen.body["max_tokens"].as_u64().unwrap();
        assert!(
            (MIN_OUTPUT_TOKENS..64_000).contains(&sent),
            "max_tokens {sent}"
        );
        assert!(sent > 50_000, "it keeps all the limit pays for: {sent}");
        let worst = opus_worst(seen);
        assert!(worst <= 131.0, "worst {worst}");
        assert_eq!(meter.state.lock().unwrap().stopped_ahead, 0);
        assert_eq!(meter.counted().len(), 1);
    }

    #[tokio::test]
    async fn lowers_a_thinking_budget_that_would_not_fit_under_the_lowered_limit() {
        let setup = setup().await;
        let opened = open(
            &setup,
            route_to(&setup, Api::Anthropic, "anthropic", "claude-opus-5-5"),
            TestMeter::new("anthropic", 100.0),
        );
        opus_answer(&setup);
        let call = agents_call(
            serde_json::json!({ "thinking": { "type": "enabled", "budget_tokens": 60_000 } }),
        );
        let url = format!("{}/v1/messages", setup.proxy.local_url());
        let response = post(url, &opened.token, true, call).await;
        assert_eq!(response.status(), 200);
        let _ = response.bytes().await;
        let seen = &setup.upstream.seen()[0];
        let sent = seen.body["max_tokens"].as_u64().unwrap();
        assert!(sent < 60_000, "max_tokens {sent}");
        assert_eq!(
            seen.body["thinking"]["budget_tokens"].as_u64().unwrap(),
            sent / 2
        );
        assert!(opus_worst(seen) <= 100.0);
    }

    #[tokio::test]
    async fn still_stops_when_even_the_floor_does_not_fit() {
        let setup = setup().await;
        // 20 cents: the call's input alone may cost 24.
        let meter = TestMeter::new("anthropic", 20.0);
        let opened = open(
            &setup,
            route_to(&setup, Api::Anthropic, "anthropic", "claude-opus-5-5"),
            meter.clone(),
        );
        let url = format!("{}/v1/messages", setup.proxy.local_url());
        let (status, error) =
            error_of(post(url, &opened.token, true, agents_call(serde_json::json!({}))).await)
                .await;
        assert_eq!(status, 403);
        assert!(
            error["error"]["message"]
                .as_str()
                .unwrap()
                .starts_with("This model call could cost up to $1.5"),
            "{error}"
        );
        assert_eq!(meter.state.lock().unwrap().stopped_ahead, 1);
        assert!(setup.upstream.seen().is_empty());
    }

    #[tokio::test]
    async fn a_grant_short_of_the_ask_lowers_the_call_to_what_it_pays_for() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 500.0);
        let lender = FakeLender::new(vec![Lend::Cents(60.0)]);
        let opened = open_opus(&setup, meter.clone(), lender.clone(), quick());
        opus_answer(&setup);
        let response = message(&setup, &opened.token, 64_000).await;
        assert_eq!(response.status(), 200);
        let _ = response.bytes().await;
        let (_, min, want) = lender.asked()[0];
        // The least: 4,096 tokens out, about 8 cents; the want: 64,000, about $1.28.
        assert!(min > 8.0 && min < 9.0, "min {min}");
        assert!(want > 128.0 && want < 129.0, "want {want}");
        let seen = &setup.upstream.seen()[0];
        let sent = seen.body["max_tokens"].as_u64().unwrap();
        assert!(
            (MIN_OUTPUT_TOKENS..30_000).contains(&sent),
            "max_tokens {sent}"
        );
        assert!(sent > 29_000, "max_tokens {sent}");
        assert!(opus_worst(seen) <= 60.0);
        assert_eq!(lender.asked().len(), 1);
    }

    /// The QA on 0.21.2: a lead with $1.31 of the allowance left borrowed it all for its first
    /// call, which cost $0.13; its next call asked for more, the allowance had none, and the run
    /// stopped "used up" though it still held $1.18. Now a refusal while what the run holds pays
    /// for the call lowered to its floor lowers the call instead (contracts/spend.md, "Sizing holds").
    #[tokio::test]
    async fn goes_lowered_with_what_it_holds_when_the_budgets_have_no_more() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 500.0);
        let lender = FakeLender::new(vec![Lend::Cents(131.0), Lend::Refuse]);
        let opened = open_opus(&setup, meter.clone(), lender.clone(), quick());
        opus_answer(&setup);
        for _ in 0..2 {
            let response = message(&setup, &opened.token, 64_000).await;
            assert_eq!(response.status(), 200);
            let _ = response.bytes().await;
        }
        assert_eq!(lender.asked().len(), 2);
        let seen = setup.upstream.seen();
        assert_eq!(seen[0].body["max_tokens"], 64_000);
        // Lowered to what the $1.18 it still holds pays for.
        let sent = seen[1].body["max_tokens"].as_u64().unwrap();
        assert!(
            (MIN_OUTPUT_TOKENS..64_000).contains(&sent),
            "max_tokens {sent}"
        );
        assert!(opus_worst(&seen[1]) <= 118.5);
        assert_eq!(
            meter.state.lock().unwrap().log,
            vec!["count".to_string(), "count".to_string()]
        );
        // Once what it holds can't pay for its floor, the refusal stands.
        let lender = FakeLender::new(vec![Lend::Cents(9.0), Lend::Refuse]);
        let opened = open_opus(&setup, meter.clone(), lender.clone(), quick());
        let _ = message(&setup, &opened.token, 64_000).await.bytes().await;
        let (status, _) = error_of(message(&setup, &opened.token, 64_000).await).await;
        assert_eq!(status, 403);
    }

    #[tokio::test]
    async fn waits_while_other_runs_hold_the_money_then_goes() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 500.0);
        let lender = FakeLender::new(vec![Lend::Busy, Lend::Busy, Lend::Want]);
        let opened = open_opus(&setup, meter.clone(), lender.clone(), quick());
        opus_answer(&setup);
        let response = message(&setup, &opened.token, 1_000).await;
        assert_eq!(response.status(), 200);
        let _ = response.bytes().await;
        assert_eq!(lender.asked().len(), 3);
        assert_eq!(setup.upstream.seen().len(), 1);
        assert_eq!(meter.state.lock().unwrap().log, vec!["count".to_string()]);
    }

    #[tokio::test]
    async fn stops_once_others_hold_the_money_for_too_long() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 500.0);
        let lender = FakeLender::new((0..100).map(|_| Lend::Busy).collect());
        let waits = SpendWaits {
            retry: vec![Duration::from_millis(10)],
            retry_for: Duration::from_millis(35),
            idle: Duration::from_secs(60),
        };
        let opened = open_opus(&setup, meter.clone(), lender.clone(), waits);
        let (status, error) = error_of(message(&setup, &opened.token, 1_000).await).await;
        assert_eq!(status, 403);
        assert_eq!(
            error["error"]["message"],
            format!("{INCLUDED} Add your own key in Settings.")
        );
        assert_eq!(lender.asked().len(), 4);
        assert_eq!(
            meter.state.lock().unwrap().log,
            vec![format!("stop: {INCLUDED}")]
        );
        assert!(setup.upstream.seen().is_empty());
    }

    #[tokio::test]
    async fn gives_back_what_it_holds_once_idle_and_borrows_again_for_its_next_call() {
        let setup = setup().await;
        let meter = TestMeter::new("anthropic", 500.0);
        let lender = FakeLender::new(vec![Lend::Want, Lend::Want]);
        let waits = SpendWaits {
            idle: Duration::from_millis(30),
            ..quick()
        };
        let opened = open_opus(&setup, meter.clone(), lender.clone(), waits);
        opus_answer(&setup);
        let response = message(&setup, &opened.token, 1_000).await;
        assert_eq!(response.status(), 200);
        let _ = response.bytes().await;
        // Two calls close together share the slice; only idle time gives it back.
        let response = message(&setup, &opened.token, 1_000).await;
        let _ = response.bytes().await;
        assert_eq!(lender.asked().len(), 1);
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        while lender.released().is_empty() && tokio::time::Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        let spent = meter.spent().unwrap();
        assert_eq!(lender.released(), vec![(spent, 0.0)]);
        let response = message(&setup, &opened.token, 1_000).await;
        assert_eq!(response.status(), 200);
        let _ = response.bytes().await;
        assert_eq!(lender.asked().len(), 2, "its next call borrows again");
        assert_eq!(lender.asked()[1].0, spent);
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
                waits: SpendWaits::default(),
            }),
        })
    }

    #[tokio::test]
    async fn takes_a_token_only_on_its_own_sandboxs_name_with_run_host_names() {
        let setup = setup().await;
        setup.proxy.check_hosts(crate::run_hosts::tests::check());
        let open_run = |run_id: &str| {
            setup.proxy.open(ProxyRun {
                run_id: run_id.into(),
                route: route_to(&setup, Api::Anthropic, "anthropic", "run-model"),
                meter: TestMeter::new("anthropic", 500.0),
                web: false,
                lending: None,
            })
        };
        let (mine, theirs) = (open_run("run-hosts-proxy-1"), open_run("run-hosts-proxy-2"));
        crate::run_hosts::bind("run-hosts-proxy-1", "labelmine");
        crate::run_hosts::bind("run-hosts-proxy-2", "labeltheirs");
        setup.upstream.answer(|_| {
            json_answer(
                200,
                serde_json::json!({ "usage": { "input_tokens": 1, "output_tokens": 1 } }),
            )
        });
        let call = |token: &str, reached: Option<&str>| {
            let mut request = reqwest::Client::new()
                .post(format!("{}/v1/messages", setup.proxy.local_url()))
                .header("x-api-key", token)
                .header("content-type", "application/json")
                .body(r#"{"max_tokens":10,"messages":[]}"#);
            if let Some(reached) = reached {
                request = request.header(crate::run_hosts::DEFAULT_HEADER, reached);
            }
            request.send()
        };
        let mine_host = "labelmine.models.run.otterflo.example";
        // The run's own token on its sandbox's name goes through.
        let response = call(&mine.token, Some(mine_host)).await.unwrap();
        assert_eq!(response.status(), 200);
        let _ = response.bytes().await;
        // A token planted from another run, used on this sandbox's name: refused, never sent.
        let (status, error) = error_of(call(&theirs.token, Some(mine_host)).await.unwrap()).await;
        assert_eq!(status, 403);
        assert_eq!(
            error["error"]["message"],
            "This run token belongs to another sandbox, so this one can't use it."
        );
        // The shared name, or none at all: refused too.
        for reached in [Some("models.run.otterflo.example"), None] {
            let (status, _) = error_of(call(&mine.token, reached).await.unwrap()).await;
            assert_eq!(status, 403, "{reached:?}");
        }
        assert_eq!(setup.upstream.seen().len(), 1);
        crate::run_hosts::forget("run-hosts-proxy-1");
        crate::run_hosts::forget("run-hosts-proxy-2");
    }

    /// contracts/agent-runs.md, "Images in a run", "Spend": an inline image reaches the model as
    /// it was sent, and is reserved as 10,000 input tokens, not as its base64 text.
    #[tokio::test]
    async fn passes_an_inline_image_on_and_reserves_it_as_an_image() {
        let setup = setup().await;
        // 50 cents: an Opus call with a 4 MB screenshot counted by its size would reserve about
        // a million input tokens written to the cache for an hour, $8; as an image, about 11 cents.
        let meter = TestMeter::new("anthropic", 50.0);
        let opened = open(
            &setup,
            route_to(&setup, Api::Anthropic, "anthropic", "claude-opus-5-5"),
            meter.clone(),
        );
        setup.upstream.answer(|_| {
            json_answer(
                200,
                serde_json::json!({ "usage": { "input_tokens": 1_600, "output_tokens": 20 } }),
            )
        });
        let data = "iVBORw0K".repeat(500_000);
        let response = post(
            format!("{}/v1/messages", setup.proxy.local_url()),
            &opened.token,
            true,
            serde_json::json!({ "max_tokens": 1_000, "messages": [{ "role": "user", "content": [
                { "type": "text", "text": "What does this screenshot show?" },
                { "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": data } },
            ] }] }),
        )
        .await;
        assert_eq!(response.status(), 200);
        let _ = response.bytes().await;
        let seen = setup.upstream.seen();
        let block = &seen[0].body["messages"][0]["content"][1];
        assert_eq!(block["type"], "image");
        assert_eq!(block["source"]["media_type"], "image/png");
        assert_eq!(block["source"]["data"].as_str().unwrap().len(), data.len());
        // Counted as the provider reported it, image tokens included.
        assert_eq!(meter.counted()[0].0.input_tokens, 1_600);
    }

    #[tokio::test]
    async fn refuses_a_model_without_a_price_when_a_budget_charges_the_run() {
        let setup = setup().await;
        let lender = FakeLender::new(vec![Lend::Want]);
        let opened = setup.proxy.open(ProxyRun {
            run_id: "run-1".into(),
            route: route_to(&setup, Api::OpenAi, "openai-compatible", "local-model"),
            meter: TestMeter::new("openai-compatible", 500.0),
            web: false,
            lending: Some(Lending {
                lender: lender.clone(),
                slice_cents: 100.0,
                waits: SpendWaits::default(),
            }),
        });
        let url = format!("{}/v1/chat/completions", setup.proxy.local_url());
        let (status, error) = error_of(
            post(
                url,
                &opened.token,
                false,
                serde_json::json!({ "messages": [] }),
            )
            .await,
        )
        .await;
        assert_eq!(status, 403);
        assert!(
            error["error"]["message"]
                .as_str()
                .unwrap()
                .starts_with("local-model has no price, and a spending budget charges this run"),
            "{error}"
        );
        assert!(setup.upstream.seen().is_empty());
        assert!(lender.asked().is_empty());
    }

    /// A lent run on `route` with short waits.
    fn open_lent(
        setup: &Setup,
        route: ProxyRoute,
        meter: Arc<TestMeter>,
        lender: Arc<FakeLender>,
    ) -> Opened {
        setup.proxy.open(ProxyRun {
            run_id: "run-1".into(),
            route,
            meter,
            web: false,
            lending: Some(Lending {
                lender,
                slice_cents: 100.0,
                waits: quick(),
            }),
        })
    }

    /// A run on Haiku whose router picked Opus (contracts/model-routing.md, "Model proxy"): the
    /// call is held and borrowed for at Opus's worst case, and counted at Opus's rates, never at
    /// the run's own model's.
    #[tokio::test]
    async fn holds_and_counts_a_routed_call_at_its_own_models_rates() {
        let setup = setup().await;
        opus_answer(&setup);
        let meter = TestMeter::new("anthropic", 500.0);
        let lender = FakeLender::new(vec![Lend::Want]);
        let mut run = route_to(&setup, Api::Anthropic, "anthropic", "claude-haiku-5-5");
        run.routed = vec![route_to(
            &setup,
            Api::Anthropic,
            "anthropic",
            "claude-opus-5-5",
        )];
        let opened = open_lent(&setup, run, meter.clone(), lender.clone());
        let response = post(
            format!("{}/v1/messages", setup.proxy.local_url()),
            &opened.token,
            true,
            agents_call(serde_json::json!({})),
        )
        .await;
        assert_eq!(response.status(), 200);
        let _ = response.bytes().await;
        let seen = setup.upstream.seen();
        assert_eq!(seen[0].body["model"], "claude-opus-5-5");
        // Not lowered: it borrowed all of Opus's worst case (about $1.52), past the $1 slice. At
        // Haiku's rates the same call could cost under 4 cents.
        assert_eq!(seen[0].body["max_tokens"], 64_000);
        let (_, _, want) = lender.asked()[0];
        let worst = opus_worst(&seen[0]);
        assert!(worst > 140.0, "Opus's worst {worst}");
        assert!(
            (want - worst).abs() < 1.0,
            "borrowed {want}, Opus's worst {worst}"
        );
        // Counted at Opus's rates: 30,000 in and 500 out.
        let at_opus = crate::prices::step_cost_cents(
            "anthropic",
            "claude-opus-5-5",
            StepUsage::tokens(30_000, 500, 0),
            chrono::Utc::now(),
        )
        .unwrap();
        assert!(
            (meter.spent().unwrap() - at_opus).abs() < 1e-9,
            "{:?} vs {at_opus}",
            meter.spent()
        );
        assert_eq!(meter.counted()[0].1, "claude-opus-5-5");
    }

    /// One of Auto's models without a price, while the run borrows: refused before anything goes,
    /// as the run's own model would be.
    #[tokio::test]
    async fn refuses_an_unpriced_routed_model_while_the_run_borrows() {
        let setup = setup().await;
        let lender = FakeLender::new(vec![Lend::Want]);
        let mut run = route_to(&setup, Api::Anthropic, "anthropic", "claude-sonnet-5-5");
        run.routed = vec![route_to(
            &setup,
            Api::OpenAi,
            "openai-compatible",
            "local-model",
        )];
        let opened = open_lent(
            &setup,
            run,
            TestMeter::new("anthropic", 500.0),
            lender.clone(),
        );
        let (status, error) = error_of(
            post(
                format!("{}/v1/chat/completions", setup.proxy.local_url()),
                &opened.token,
                false,
                serde_json::json!({ "model": "local-model", "messages": [] }),
            )
            .await,
        )
        .await;
        assert_eq!(status, 403, "{error}");
        assert!(
            error["error"]["message"]
                .as_str()
                .unwrap()
                .starts_with("local-model has no price, and a spending budget charges this run"),
            "{error}"
        );
        assert!(setup.upstream.seen().is_empty());
        assert!(lender.asked().is_empty());
    }

    /// An Auto run whose default has no price: its cost is unknown from the start, so while it
    /// borrows, a priced routed call and a classifier call are refused too, with nothing held,
    /// sent or counted. Without a budget charging the run, they go, as before.
    #[tokio::test]
    async fn refuses_every_call_of_a_run_whose_cost_is_unknown_while_it_borrows() {
        let setup = setup().await;
        let auto_on_local = || {
            let mut run = route_to(&setup, Api::OpenAi, "openai-compatible", "local-model");
            run.routed = vec![route_to(
                &setup,
                Api::Anthropic,
                "anthropic",
                "claude-opus-5-5",
            )];
            run.classifier = Some(ClassifierRoute {
                provider: "typesafe".into(),
                model: "jev-latest".into(),
                price_model: "jev-latest".into(),
                base_url: format!("{}/v1", setup.upstream_url),
                api_key: "ts-real-key".into(),
            });
            run
        };
        let messages = format!("{}/v1/messages", setup.proxy.local_url());
        let systemone = format!("{}/v1/systemone", setup.proxy.local_url());
        let routed_call = |token: String| {
            let url = messages.clone();
            async move {
                post(
                    url,
                    &token,
                    true,
                    serde_json::json!({ "model": "claude-opus-5-5", "max_tokens": 100, "messages": [] }),
                )
                .await
            }
        };
        let classify = |token: String| {
            let url = systemone.clone();
            async move {
                post(
                    url,
                    &token,
                    false,
                    serde_json::json!({ "state": {}, "questions": {} }),
                )
                .await
            }
        };
        let lender = FakeLender::new(vec![Lend::Want, Lend::Want]);
        let meter = TestMeter::unpriced("openai-compatible", 500.0);
        let opened = open_lent(&setup, auto_on_local(), meter.clone(), lender.clone());
        for response in [
            routed_call(opened.token.clone()).await,
            classify(opened.token.clone()).await,
        ] {
            let (status, error) = error_of(response).await;
            assert_eq!(status, 403, "{error}");
            assert_eq!(error["error"]["message"], UNKNOWN_COST);
        }
        assert!(setup.upstream.seen().is_empty());
        assert!(lender.asked().is_empty());
        assert!(meter.counted().is_empty());
        assert_eq!(meter.spent(), None);

        // No budget charges the run: only its time limit applies, as for any unpriced run.
        let free = open(
            &setup,
            auto_on_local(),
            TestMeter::unpriced("openai-compatible", 500.0),
        );
        assert_eq!(routed_call(free.token.clone()).await.status(), 200);
        assert_eq!(classify(free.token.clone()).await.status(), 200);
        assert_eq!(setup.upstream.seen().len(), 2);
    }

    /// A routed call lowered to what the run's limit pays for gets its own provider's output
    /// field: OpenAI's own models `max_completion_tokens`, every other OpenAI-style provider
    /// `max_tokens`, whatever the run's own provider.
    #[tokio::test]
    async fn lowers_a_routed_call_with_its_own_providers_output_field() {
        let setup = setup().await;
        let chat = format!("{}/v1/chat/completions", setup.proxy.local_url());
        for (provider, model, budget, field, other) in [
            (
                "openai",
                "gpt-6.2-astra",
                100.0,
                "max_completion_tokens",
                "max_tokens",
            ),
            (
                "google",
                "gemini-4-carbon",
                100.0,
                "max_tokens",
                "max_completion_tokens",
            ),
            (
                "mistral",
                "mistral-large-4",
                10.0,
                "max_tokens",
                "max_completion_tokens",
            ),
        ] {
            let mut run = route_to(&setup, Api::Anthropic, "anthropic", "claude-sonnet-5-5");
            run.routed = vec![route_to(&setup, Api::OpenAi, provider, model)];
            let meter = TestMeter::new("anthropic", budget);
            let opened = open(&setup, run, meter.clone());
            // No output limit: its worst case is 128,000 tokens out, more than the run's limit pays for.
            let response = post(
                chat.clone(),
                &opened.token,
                false,
                serde_json::json!({ "model": model, "messages": [] }),
            )
            .await;
            assert_eq!(response.status(), 200, "{model}");
            let _ = response.bytes().await;
            let seen = setup.upstream.seen().pop().unwrap();
            assert_eq!(seen.body["model"], model);
            let lowered = seen.body[field].as_u64().unwrap_or(0);
            assert!(
                (MIN_OUTPUT_TOKENS..DEFAULT_MAX_OUTPUT_TOKENS).contains(&lowered),
                "{model}: {field} {lowered}"
            );
            assert!(seen.body.get(other).is_none(), "{model}: {other} sent too");
            assert_eq!(meter.state.lock().unwrap().stopped_ahead, 0, "{model}");
        }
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
        // 200,000 tokens out may cost $2: more than the slice has left, so it asks for the
        // difference. What is left of the slice pays for its floor already (contracts/spend.md,
        // "Sizing holds"), so the least it needs is any cent.
        let response = message(&setup, &opened.token, 200_000).await;
        assert_eq!(response.status(), 200);
        let _ = response.bytes().await;
        let asked = lender.asked();
        assert_eq!(asked.len(), 2);
        let (spent, min, want) = asked[1];
        assert!(spent > 0.0, "it reports what it spent");
        assert_eq!(min, 0.01);
        assert!(want > 100.0 && want < 101.0, "want {want}");
        assert_eq!(setup.upstream.seen().len(), 3);
        // Granted in full, it went as asked.
        assert_eq!(setup.upstream.seen()[2].body["max_tokens"], 200_000);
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
}
