//! A host name per sandbox for the runner's run-token proxies (the security review's H1;
//! contracts/agent-runs.md, "Run host names").
//!
//! Without it, every E2B sandbox may reach the same public names (`models.run…`, `git.run…`,
//! `view.run…`), and the proxies take any live run token: a token planted in a document one
//! run's agent reads works from that sandbox too, so its files could leave through another
//! run's model endpoint or repo. With `RUN_HOST_NAMES=on`:
//!
//! - each sandbox gets a random label, and may reach only `<label>.<name>` for those proxies
//!   (E2B's `allowOut`, matched on the TLS server name, which the agent can't change past it);
//! - each run in it is bound to that label (`bind`), and the URLs it is given carry it
//!   (`relabel`); the MCP server is reached through the model proxy's `/mcp` (`McpRelay`), so it
//!   is checked the same way;
//! - the edge in front of the proxies passes the server name it was reached on in a header
//!   (`RUN_HOST_HEADER`, default `x-otterflo-server-name`, nginx's `$ssl_server_name`), and each
//!   proxy refuses a token whose run's label isn't that name's first label (`check`).
//!
//! A server's run, whose sandbox is on its own server, is checked with its run id as the label
//! (its `gitProxyUrl` names `<run id>.git.run…`).

use axum::http::HeaderMap;
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex, RwLock};

/// The header the edge sets to the TLS server name a request came in on.
pub const DEFAULT_HEADER: &str = "x-otterflo-server-name";

/// How run host names are set up: off (the default), or on with the public names they label.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Settings {
    pub on: bool,
    /// The header that carries the server name, lowercase.
    pub header: String,
    /// The public host names to label: the model, git and storage proxies'.
    pub hosts: Vec<String>,
}

/// The public host names labeled in a bound run's URLs (`configure`).
static HOSTS: LazyLock<RwLock<Vec<String>>> = LazyLock::new(Default::default);
/// Run id → its sandbox's label.
static BOUND: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Default::default);
/// A run's MCP token (`ofr_…`) → its run id, for the model proxy's `/mcp` (`McpRelay`).
static MCP_TOKENS: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Default::default);

/// `RUN_HOST_NAMES` (`on` or `off`, default off) and `RUN_HOST_HEADER`.
pub fn from_vars(
    var: &dyn Fn(&str) -> Option<String>,
    hosts: Vec<String>,
) -> Result<Settings, String> {
    let value = |name: &str| {
        var(name)
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
    };
    let on = match value("RUN_HOST_NAMES")
        .map(|v| v.to_ascii_lowercase())
        .as_deref()
    {
        None | Some("off") => false,
        Some("on") => true,
        Some(_) => return Err("RUN_HOST_NAMES: must be on or off".into()),
    };
    let header = value("RUN_HOST_HEADER")
        .unwrap_or_else(|| DEFAULT_HEADER.into())
        .to_ascii_lowercase();
    if axum::http::HeaderName::from_bytes(header.as_bytes()).is_err() {
        return Err("RUN_HOST_HEADER: must be an HTTP header name".into());
    }
    let mut unique: Vec<String> = Vec::new();
    for host in hosts {
        let host = host.to_ascii_lowercase();
        if !host.is_empty() && !unique.contains(&host) {
            unique.push(host);
        }
    }
    Ok(Settings {
        on,
        header,
        hosts: unique,
    })
}

impl Settings {
    /// The proxies' check, while host names are on.
    pub fn check(&self) -> Option<HostCheck> {
        self.on.then(|| HostCheck {
            header: self.header.clone(),
        })
    }
}

/// The public names a bound run's URLs are labeled in, for this process.
pub fn configure(settings: &Settings) {
    *HOSTS.write().unwrap() = if settings.on {
        settings.hosts.clone()
    } else {
        Vec::new()
    };
}

/// The public host names that get a sandbox's label.
pub fn hosts() -> Vec<String> {
    HOSTS.read().unwrap().clone()
}

/// A new sandbox's label: 16 random lowercase letters and digits.
pub fn new_label() -> String {
    const ALPHABET: &[u8] = b"abcdefghijklmnopqrstuvwxyz0123456789";
    let mut bytes = [0u8; 16];
    aws_lc_rs::rand::fill(&mut bytes).expect("the system's random source works");
    bytes
        .iter()
        .map(|b| ALPHABET[(*b as usize) % ALPHABET.len()] as char)
        .collect()
}

/// Whether `label` can be one: what `new_label` makes, or a run id.
pub fn plain_label(label: &str) -> bool {
    !label.is_empty()
        && label.len() <= 63
        && label
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// `host` with `label` before it.
pub fn labeled_host(host: &str, label: &str) -> String {
    format!("{label}.{host}")
}

/// Binds a run to its sandbox's label, from when its sandbox is known until `forget`.
pub fn bind(run_id: &str, label: &str) {
    BOUND
        .lock()
        .unwrap()
        .insert(run_id.to_string(), label.to_string());
}

pub fn forget(run_id: &str) {
    BOUND.lock().unwrap().remove(run_id);
    MCP_TOKENS.lock().unwrap().retain(|_, run| run != run_id);
}

/// A run's MCP token, so the model proxy's `/mcp` knows whose it is, until `forget`.
pub fn register_mcp(run_id: &str, token: &str) {
    MCP_TOKENS
        .lock()
        .unwrap()
        .insert(token.to_string(), run_id.to_string());
}

fn run_of_mcp(token: &str) -> Option<String> {
    MCP_TOKENS.lock().unwrap().get(token).cloned()
}

pub fn label_of(run_id: &str) -> Option<String> {
    BOUND.lock().unwrap().get(run_id).cloned()
}

/// `text` with every public proxy address in it given the run's label (`//host` becomes
/// `//<label>.host`). Unchanged while host names are off, or before the run is bound.
pub fn relabel(run_id: &str, text: &str) -> String {
    match label_of(run_id) {
        Some(label) => relabel_with(text, &label, &hosts()),
        None => text.to_string(),
    }
}

/// A run as its agent gets it: its model's base URL and its MCP servers' addresses relabeled.
pub fn relabel_run(mut run: crate::harness::HarnessRun) -> crate::harness::HarnessRun {
    if label_of(&run.run_id).is_none() {
        return run;
    }
    if let Some(base) = &run.model.base_url {
        run.model.base_url = Some(relabel(&run.run_id, base));
    }
    for server in &mut run.mcp_servers {
        server.url = relabel(&run.run_id, &server.url);
    }
    run
}

/// `relabel` with the label and hosts given.
pub fn relabel_with(text: &str, label: &str, hosts: &[String]) -> String {
    let mut out = text.to_string();
    for host in hosts {
        out = out.replace(&format!("//{host}"), &format!("//{label}.{host}"));
    }
    out
}

/// A proxy's check of the name it was reached on, while host names are on.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HostCheck {
    /// The header that carries the server name, lowercase.
    pub header: String,
}

impl HostCheck {
    /// The first label of the server name the edge says the request came in on.
    pub fn reached_label(&self, headers: &HeaderMap) -> Option<String> {
        let value = headers
            .get(self.header.as_str())?
            .to_str()
            .ok()?
            .trim()
            .to_ascii_lowercase();
        let label = value.split('.').next()?.to_string();
        plain_label(&label).then_some(label)
    }

    /// Whether a request with a token of `run_id` may go on: only when it came in on the name of
    /// that run's sandbox. Err says why not, plainly.
    pub fn check(&self, run_id: &str, headers: &HeaderMap) -> Result<(), String> {
        match label_of(run_id) {
            Some(label) => self.check_label(&label, headers),
            None => Err("This run token isn't for a sandbox here.".into()),
        }
    }

    /// As `check`, for a label known otherwise (a server's run: its run id).
    pub fn check_label(&self, expected: &str, headers: &HeaderMap) -> Result<(), String> {
        match self.reached_label(headers) {
            Some(label) if label == expected.to_ascii_lowercase() => Ok(()),
            Some(_) => {
                Err("This run token belongs to another sandbox, so this one can't use it.".into())
            }
            None => Err("This proxy is reached only on a sandbox's own name.".into()),
        }
    }
}

/// `check` when there is one; Ok when host names are off.
pub fn allowed(check: Option<&HostCheck>, run_id: &str, headers: &HeaderMap) -> Result<(), String> {
    check.map_or(Ok(()), |check| check.check(run_id, headers))
}

/// The Otterflo MCP server through the model proxy's `/mcp`, on a server runner with run host
/// names: a call with a run's MCP token (`Bearer ofr_…`) that came in on that run's sandbox's own
/// name goes on to the API's `/internal/mcp`, as the MCP gateway would send it. Anything else is
/// refused, so a token planted in another sandbox reaches nothing.
pub struct McpRelay {
    url: String,
    check: HostCheck,
    http: reqwest::Client,
}

/// Request headers passed on, besides the authorization; answer headers passed back.
const PASSED: [&str; 5] = [
    "content-type",
    "accept",
    "mcp-session-id",
    "mcp-protocol-version",
    "last-event-id",
];
const RETURNED: [&str; 3] = ["content-type", "mcp-session-id", "cache-control"];
/// The largest MCP call relayed: write_file with a binary file as base64 (up to 25 MB, about 34 MB
/// of JSON; contracts/agent-runs.md, "Files as base64").
const MAX_MCP_BYTES: usize = 40 * 1024 * 1024;

impl McpRelay {
    /// `api_url`: the API as this runner reaches it (`API_INTERNAL_URL`).
    pub fn new(api_url: &str, check: HostCheck) -> anyhow::Result<McpRelay> {
        Ok(McpRelay {
            url: format!("{}/internal/mcp", api_url.trim_end_matches('/')),
            check,
            http: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(std::time::Duration::from_secs(15))
                // A call held for an approval waits up to 9 minutes at the API.
                .timeout(std::time::Duration::from_secs(11 * 60))
                .build()?,
        })
    }
}

fn mcp_refused(status: axum::http::StatusCode, message: &str) -> axum::response::Response {
    use axum::response::IntoResponse;
    let code = if status == axum::http::StatusCode::UNAUTHORIZED {
        "unauthorized"
    } else if status == axum::http::StatusCode::FORBIDDEN {
        "forbidden"
    } else {
        "unavailable"
    };
    (
        status,
        [("content-type", "application/json")],
        serde_json::json!({ "error": { "code": code, "message": message } }).to_string(),
    )
        .into_response()
}

#[async_trait::async_trait]
impl crate::proxy::McpRelay for McpRelay {
    async fn relay(&self, request: axum::extract::Request) -> axum::response::Response {
        use axum::http::StatusCode;
        let token = request
            .headers()
            .get("authorization")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.split_once(char::is_whitespace))
            .filter(|(scheme, token)| {
                scheme.eq_ignore_ascii_case("bearer") && token.trim().starts_with("ofr_")
            })
            .map(|(_, token)| token.trim().to_string());
        let Some(run_id) = token.as_deref().and_then(run_of_mcp) else {
            return mcp_refused(
                StatusCode::UNAUTHORIZED,
                "Send the run's token: Authorization: Bearer ofr_…",
            );
        };
        if let Err(message) = self.check.check(&run_id, request.headers()) {
            return mcp_refused(StatusCode::FORBIDDEN, &message);
        }
        let query = request
            .uri()
            .query()
            .map(|q| format!("?{q}"))
            .unwrap_or_default();
        let mut upstream = self
            .http
            .request(request.method().clone(), format!("{}{query}", self.url))
            .header(
                "authorization",
                format!("Bearer {}", token.unwrap_or_default()),
            );
        for name in PASSED {
            if let Some(value) = request.headers().get(name) {
                upstream = upstream.header(name, value.clone());
            }
        }
        let Ok(body) = axum::body::to_bytes(request.into_body(), MAX_MCP_BYTES).await else {
            return mcp_refused(
                StatusCode::PAYLOAD_TOO_LARGE,
                "This MCP call is larger than 40 MiB.",
            );
        };
        let answer = match upstream.body(body).send().await {
            Ok(answer) => answer,
            Err(error) => {
                tracing::warn!("Run {run_id}: the MCP relay could not reach the API: {error}");
                return mcp_refused(
                    StatusCode::BAD_GATEWAY,
                    "The runner could not reach Otterflo's MCP server. Try again shortly.",
                );
            }
        };
        let status =
            StatusCode::from_u16(answer.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
        let mut response = axum::response::Response::builder().status(status);
        for name in RETURNED {
            if let Some(value) = answer.headers().get(name)
                && let Ok(value) = axum::http::HeaderValue::from_bytes(value.as_bytes())
            {
                response = response.header(name, value);
            }
        }
        response
            .body(axum::body::Body::from_stream(answer.bytes_stream()))
            .unwrap_or_else(|_| {
                mcp_refused(
                    StatusCode::BAD_GATEWAY,
                    "The MCP server's answer could not be passed on.",
                )
            })
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use axum::http::HeaderValue;

    pub fn check() -> HostCheck {
        HostCheck {
            header: DEFAULT_HEADER.into(),
        }
    }

    pub fn reached(name: &str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(DEFAULT_HEADER, HeaderValue::from_str(name).unwrap());
        headers
    }

    #[test]
    fn reads_its_settings() {
        let none = |_: &str| None;
        assert!(!from_vars(&none, vec![]).unwrap().on);
        let on = |name: &str| (name == "RUN_HOST_NAMES").then(|| "on".to_string());
        let settings = from_vars(
            &on,
            vec![
                "Models.run.otterflo.example".into(),
                "models.run.otterflo.example".into(),
            ],
        )
        .unwrap();
        assert!(settings.on);
        assert_eq!(settings.header, DEFAULT_HEADER);
        assert_eq!(settings.hosts, ["models.run.otterflo.example"]);
        let bad = |name: &str| (name == "RUN_HOST_NAMES").then(|| "yes".to_string());
        assert!(from_vars(&bad, vec![]).is_err());
        let header = |name: &str| (name == "RUN_HOST_HEADER").then(|| "X-Served-As".to_string());
        assert_eq!(from_vars(&header, vec![]).unwrap().header, "x-served-as");
    }

    #[test]
    fn labels_are_plain_and_new_each_time() {
        let (a, b) = (new_label(), new_label());
        assert_eq!(a.len(), 16);
        assert!(plain_label(&a) && a != b);
        assert!(plain_label("6a1b2c3d-0000-4000-8000-000000000001"));
        assert!(!plain_label("Evil.example") && !plain_label(""));
    }

    #[test]
    fn gives_the_runs_urls_its_label() {
        let hosts = vec![
            "models.run.otterflo.example".to_string(),
            "git.run.otterflo.example".to_string(),
        ];
        assert_eq!(
            relabel_with(
                r#"{"baseURL":"https://models.run.otterflo.example/v1","git":"https://git.run.otterflo.example/acme/app.git","other":"https://registry.run.otterflo.example"}"#,
                "abc123",
                &hosts
            ),
            r#"{"baseURL":"https://abc123.models.run.otterflo.example/v1","git":"https://abc123.git.run.otterflo.example/acme/app.git","other":"https://registry.run.otterflo.example"}"#
        );
    }

    #[test]
    fn takes_a_token_only_on_its_own_sandboxs_name() {
        let check = check();
        bind("run-own", "sbxlabelone00000");
        let own = reached("sbxlabelone00000.models.run.otterflo.example");
        assert_eq!(check.check("run-own", &own), Ok(()));
        // Another sandbox's name, the shared name, no name, an unbound run.
        assert!(
            check
                .check(
                    "run-own",
                    &reached("sbxlabeltwo00000.models.run.otterflo.example")
                )
                .unwrap_err()
                .contains("another sandbox")
        );
        assert!(
            check
                .check("run-own", &reached("models.run.otterflo.example"))
                .is_err()
        );
        assert!(
            check
                .check("run-own", &HeaderMap::new())
                .unwrap_err()
                .contains("own name")
        );
        assert!(check.check("run-unbound", &own).is_err());
        // Off: anything goes, as before.
        assert_eq!(allowed(None, "run-unbound", &HeaderMap::new()), Ok(()));
        // A server's run: its run id is its label.
        assert_eq!(
            check.check_label(
                "6a1b2c3d-0000-4000-8000-000000000001",
                &reached("6a1b2c3d-0000-4000-8000-000000000001.git.run.otterflo.example")
            ),
            Ok(())
        );
        forget("run-own");
        assert!(check.check("run-own", &own).is_err());
    }

    /// A stand-in for the API's `/internal/mcp`: what it saw, and an answer with a session.
    async fn fake_api() -> (String, std::sync::Arc<Mutex<Vec<(String, String, String)>>>) {
        let seen: std::sync::Arc<Mutex<Vec<(String, String, String)>>> = Default::default();
        let log = seen.clone();
        let app = axum::Router::new().fallback(move |request: axum::extract::Request| {
            let log = log.clone();
            async move {
                let auth = request
                    .headers()
                    .get("authorization")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or_default()
                    .to_string();
                let uri = request.uri().to_string();
                let body = axum::body::to_bytes(request.into_body(), 1 << 20)
                    .await
                    .unwrap();
                log.lock()
                    .unwrap()
                    .push((uri, auth, String::from_utf8_lossy(&body).into()));
                (
                    [
                        ("content-type", "application/json"),
                        ("mcp-session-id", "s-1"),
                        ("set-cookie", "a=b"),
                    ],
                    r#"{"jsonrpc":"2.0","id":1,"result":{}}"#,
                )
            }
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (url, seen)
    }

    #[tokio::test]
    async fn relays_mcp_calls_only_from_the_runs_own_sandbox() {
        let (api, seen) = fake_api().await;
        let relay = McpRelay::new(&api, check()).unwrap();
        let proxy = crate::proxy::ModelProxy::start(crate::proxy::ProxyOptions {
            host: "127.0.0.1".into(),
            port: 0,
            public_url: None,
            allow_private: true,
            relay: Some(std::sync::Arc::new(relay)),
        })
        .await
        .unwrap();
        register_mcp("run-mcp-1", "ofr_mine");
        bind("run-mcp-1", "mcplabelmine0000");
        register_mcp("run-mcp-2", "ofr_theirs");
        bind("run-mcp-2", "mcplabeltheirs00");
        let call = |token: &str, reached: Option<&str>| {
            let mut request = reqwest::Client::new()
                .post(format!("{}/mcp?x=1", proxy.local_url()))
                .header("authorization", format!("Bearer {token}"))
                .header("content-type", "application/json")
                .header("mcp-session-id", "s-1")
                .header("cookie", "session=1")
                .body(r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#);
            if let Some(reached) = reached {
                request = request.header(DEFAULT_HEADER, reached);
            }
            request.send()
        };
        let mine = "mcplabelmine0000.models.run.otterflo.example";
        let answer = call("ofr_mine", Some(mine)).await.unwrap();
        assert_eq!(answer.status(), 200);
        assert_eq!(answer.headers().get("mcp-session-id").unwrap(), "s-1");
        assert!(answer.headers().get("set-cookie").is_none());
        assert_eq!(
            answer.text().await.unwrap(),
            r#"{"jsonrpc":"2.0","id":1,"result":{}}"#
        );
        // Another run's token on this sandbox's name, the shared name, an unknown token: refused.
        assert_eq!(call("ofr_theirs", Some(mine)).await.unwrap().status(), 403);
        assert_eq!(
            call("ofr_mine", Some("models.run.otterflo.example"))
                .await
                .unwrap()
                .status(),
            403
        );
        assert_eq!(call("ofr_mine", None).await.unwrap().status(), 403);
        assert_eq!(call("ofr_unknown", Some(mine)).await.unwrap().status(), 401);
        assert_eq!(
            call("pk_workspacekey", Some(mine)).await.unwrap().status(),
            401
        );
        let seen = seen.lock().unwrap().clone();
        assert_eq!(seen.len(), 1, "{seen:?}");
        assert_eq!(seen[0].0, "/internal/mcp?x=1");
        assert_eq!(seen[0].1, "Bearer ofr_mine");
        assert!(seen[0].2.contains("tools/list"));
        // Once the run ends, its token reaches nothing.
        forget("run-mcp-1");
        forget("run-mcp-2");
        assert_eq!(call("ofr_mine", Some(mine)).await.unwrap().status(), 401);
    }
}
