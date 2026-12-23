//! The registry proxy (contracts/agent-runs.md, "Registry proxy"): a sandbox without the internet
//! (`internal`) installs packages from the public registries through it, and reaches nothing
//! else.
//!
//! - **`CONNECT` only, to listed hosts on 443.** It opens a tunnel and copies bytes both ways; it
//!   never reads inside one, so TLS goes from the package manager to the registry, end to end.
//! - **A token per run and per dependency cache build** (`ofi_…`), in the proxy address's user
//!   info, so package managers send it as `Proxy-Authorization: Basic`. It stops when its run or
//!   build ends, and the tunnels it opened close.
//! - **Refusals are kept** by token, so the run's summary and a failed cache build can say which host
//!   the sandbox could not reach, and why.
//! - **A token may reach a few more names**, on 443 too: a server's run reaches the deployment's
//!   git proxy this way (contracts/run-locations.md, "Repos on a server").

use base64::Engine;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::net::{IpAddr, SocketAddr};
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::task::{Context, Poll};
use std::time::{Duration, Instant};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, ReadBuf};
use tokio::net::{TcpListener, TcpStream};
use tokio_util::sync::CancellationToken;

/// The default port, beside the storage proxy's 4312.
pub const DEFAULT_PORT: u16 = 4313;
/// A token's prefix.
pub const TOKEN_PREFIX: &str = "ofi_";
/// The user name in the proxy's address. Any is taken: the token is what counts.
pub const PROXY_USER: &str = "otterflo";
/// The public registries, by name, on port 443 only (contracts/agent-runs.md, "Registry proxy").
/// The founder's list (2026-11-28): a new host is a decision, not a fix. `registry.yarnpkg.com`
/// (Yarn's name for the npm registry) joined it the same day, so Yarn 1 lockfiles install as they
/// are: Yarn 1 fetches each package from the URL its `yarn.lock` names.
pub const HOSTS: [&str; 11] = [
    "registry.npmjs.org",
    "registry.yarnpkg.com",
    "pypi.org",
    "files.pythonhosted.org",
    "index.crates.io",
    "static.crates.io",
    "crates.io",
    "proxy.golang.org",
    "sum.golang.org",
    "rubygems.org",
    "index.rubygems.org",
];
/// The one port a tunnel may go to.
const PORT: u16 = 443;
/// Tunnels a token may have open at once. An install must stay well below it: a package manager
/// that is refused a tunnel waits up to a minute and tries again, or fails. Two of pnpm's at once
/// fit, with `PNPM_DOWNLOADS`.
pub const MAX_TUNNELS: usize = 128;
/// What pnpm downloads at once. From 12 on its own default opens over 100 tunnels for one large
/// install; with this it opens 30 to 60 and takes no longer (measured 2026-12-22, 874 packages).
const PNPM_DOWNLOADS: &str = "16";
/// A tunnel with no bytes either way for this long closes.
pub const IDLE: Duration = Duration::from_secs(5 * 60);
/// The most a request's head may hold.
const HEAD_LIMIT: usize = 16 * 1024;
/// How long a client has to send its request, and the proxy to reach a registry.
const HEAD_WAIT: Duration = Duration::from_secs(10);
const CONNECT_WAIT: Duration = Duration::from_secs(10);
/// Hosts kept per token, refused.
const MAX_REFUSED: usize = 50;

/// Whether `host` (any letter case, maybe with a trailing dot) is a registry the proxy reaches.
pub fn allowed(host: &str) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    HOSTS.contains(&host.as_str())
}

// --- Settings ----------------------------------------------------------------------------------

/// The port `REGISTRY_PROXY_PORT` says (default 4313), or None when it is off or unreadable: a
/// runner on its server's host relays it to sandboxes beside the model proxy's.
pub fn port_from(var: &dyn Fn(&str) -> Option<String>) -> Option<u16> {
    match var("REGISTRY_PROXY_PORT").filter(|v| !v.trim().is_empty()) {
        None => Some(DEFAULT_PORT),
        Some(value) => value.trim().parse::<u16>().ok().filter(|port| *port != 0),
    }
}

/// How sandboxes reach the registry proxy.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reach<'a> {
    /// Docker networks: the runner's container, as the model proxy's host (`MODEL_PROXY_URL`).
    Docker { model_proxy_url: &'a str },
    /// E2B: sandboxes reach allowed hosts by name on port 443 only, so the proxy is at
    /// `REGISTRY_PROXY_PUBLIC_URL`, TLS in front of it, which joins the hosts an internal E2B
    /// sandbox may reach.
    E2b { public_url: Option<&'a str> },
}

/// Where the proxy listens, where sandboxes reach it, and what they never send through it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RegistryProxyOptions {
    pub host: String,
    /// 0 picks a free port (tests).
    pub port: u16,
    /// The proxy as sandboxes reach it, without a token: `http://…:4313` or `https://…`.
    pub public_url: String,
    /// Hosts sandboxes reach directly, never through the proxy: the runner's own.
    pub no_proxy: Vec<String>,
    /// Tests: where a listed host is, instead of DNS (and without the public-address check).
    pub connect_to: HashMap<String, SocketAddr>,
}

impl RegistryProxyOptions {
    /// From the environment: `REGISTRY_PROXY_PORT` (default 4313; `0` turns it off),
    /// `REGISTRY_PROXY_HOST` (default: the model proxy's), `REGISTRY_PROXY_URL` (default: the
    /// model proxy's URL with this port; on E2B, `REGISTRY_PROXY_PUBLIC_URL` instead). Err:
    /// settings that can't work, said plainly; None: the proxy is off.
    pub fn from_vars(
        var: &dyn Fn(&str) -> Option<String>,
        model_proxy_host: &str,
        reach: Reach<'_>,
        no_proxy: Vec<String>,
    ) -> Result<Option<RegistryProxyOptions>, String> {
        let var = |name: &str| var(name).filter(|value| !value.trim().is_empty());
        let port = match var("REGISTRY_PROXY_PORT") {
            None => DEFAULT_PORT,
            Some(value) => value.trim().parse::<u16>().map_err(|_| {
                "REGISTRY_PROXY_PORT: must be a port number, or 0 to turn the registry proxy off"
                    .to_string()
            })?,
        };
        if port == 0 {
            return Ok(None);
        }
        let public_url = match reach {
            Reach::E2b { public_url: None } => return Ok(None),
            Reach::E2b {
                public_url: Some(url),
            } => url.trim().trim_end_matches('/').to_string(),
            Reach::Docker { model_proxy_url } => match var("REGISTRY_PROXY_URL") {
                Some(url) => url.trim().trim_end_matches('/').to_string(),
                None => with_port(model_proxy_url, port).ok_or_else(|| {
                    "REGISTRY_PROXY_URL: set it to where sandboxes reach the registry proxy"
                        .to_string()
                })?,
            },
        };
        match reqwest::Url::parse(&public_url) {
            Ok(url)
                if matches!(url.scheme(), "http" | "https")
                    && url.host_str().is_some_and(|h| !h.is_empty())
                    && url.username().is_empty()
                    && url.path().trim_matches('/').is_empty() => {}
            _ => {
                return Err(format!(
                    "{}: must be an http(s) address with no path, such as http://models.otterflo.internal:4313",
                    if matches!(reach, Reach::E2b { .. }) {
                        "REGISTRY_PROXY_PUBLIC_URL"
                    } else {
                        "REGISTRY_PROXY_URL"
                    }
                ));
            }
        }
        Ok(Some(RegistryProxyOptions {
            host: var("REGISTRY_PROXY_HOST").unwrap_or_else(|| model_proxy_host.to_string()),
            port,
            public_url,
            no_proxy,
            connect_to: HashMap::new(),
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

/// The hosts of these addresses, for `NO_PROXY`, without repeats.
pub fn hosts_of<'a>(urls: impl IntoIterator<Item = &'a str>) -> Vec<String> {
    let mut hosts: Vec<String> = Vec::new();
    for url in urls {
        if let Some(host) = reqwest::Url::parse(url).ok().and_then(|u| {
            u.host_str()
                .map(|h| h.trim_matches(['[', ']']).to_lowercase())
        }) && !hosts.contains(&host)
        {
            hosts.push(host);
        }
    }
    hosts
}

/// The registry proxy for a server runner, from its settings: on Docker beside the model proxy,
/// on E2B at `REGISTRY_PROXY_PUBLIC_URL`. None, with a line in the log, when it is off.
pub async fn start_from_config(
    config: &crate::config::Config,
    var: &dyn Fn(&str) -> Option<String>,
) -> anyhow::Result<Option<Arc<RegistryProxy>>> {
    let public = config.e2b.as_ref().and_then(|e2b| e2b.public.as_ref());
    let reach = match &config.e2b {
        Some(_) => Reach::E2b {
            public_url: public.and_then(|urls| urls.registry_proxy.as_deref()),
        },
        None => Reach::Docker {
            model_proxy_url: &config.proxy_url,
        },
    };
    // The runner's own addresses, which tools in a sandbox reach directly.
    let mut own: Vec<String> = vec![config.proxy_url.clone()];
    own.extend(config.mcp_url.clone());
    for name in ["GIT_PROXY_URL", "STORAGE_PROXY_URL"] {
        own.extend(var(name).filter(|v| !v.trim().is_empty()));
    }
    let mut no_proxy = hosts_of(own.iter().map(String::as_str));
    for host in public.map(|urls| urls.hosts()).unwrap_or_default() {
        if !no_proxy.contains(&host) {
            no_proxy.push(host);
        }
    }
    match RegistryProxyOptions::from_vars(var, &config.proxy_host, reach, no_proxy) {
        Ok(Some(options)) => Ok(Some(Arc::new(RegistryProxy::start(options).await?))),
        Ok(None) => {
            tracing::info!(
                "The registry proxy is off ({}), so sandboxes without the internet reach no package registry",
                if matches!(reach, Reach::E2b { .. }) {
                    "REGISTRY_PROXY_PUBLIC_URL is not set"
                } else {
                    "REGISTRY_PROXY_PORT=0"
                }
            );
            Ok(None)
        }
        Err(problem) => anyhow::bail!("{problem}"),
    }
}

// --- The proxy ---------------------------------------------------------------------------------

/// One token's grant: its tunnels and what it was refused.
struct Grant {
    owner: String,
    /// Names beyond the registries this token reaches, lowercased.
    hosts: Vec<String>,
    open: AtomicUsize,
    /// It was refused a tunnel for having too many: said once in the log.
    crowded: AtomicBool,
    refused: Mutex<BTreeSet<String>>,
    /// Closes the grant's tunnels.
    closed: CancellationToken,
}

#[derive(Default)]
struct Grants {
    by_token: HashMap<String, Arc<Grant>>,
    /// Owner (a run's id, or `build:<cache id>`) → its token.
    by_owner: HashMap<String, String>,
}

struct Inner {
    options: RegistryProxyOptions,
    grants: Mutex<Grants>,
}

/// What a run or a build gets: its token, and the variables that point its tools at the proxy.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Opened {
    pub token: String,
    /// The proxy's address with the token as its user info.
    pub proxy_url: String,
    pub env: BTreeMap<String, String>,
}

pub struct RegistryProxy {
    inner: Arc<Inner>,
    addr: SocketAddr,
    stop: CancellationToken,
}

impl RegistryProxy {
    /// Listens on `host:port` and serves until `stop`.
    pub async fn start(options: RegistryProxyOptions) -> anyhow::Result<RegistryProxy> {
        let listener = TcpListener::bind((options.host.as_str(), options.port)).await?;
        let addr = listener.local_addr()?;
        let inner = Arc::new(Inner {
            options,
            grants: Mutex::default(),
        });
        let stop = CancellationToken::new();
        let serving = inner.clone();
        let stopping = stop.clone();
        tokio::spawn(async move {
            loop {
                let accepted = tokio::select! {
                    _ = stopping.cancelled() => return,
                    accepted = listener.accept() => accepted,
                };
                match accepted {
                    Ok((stream, _)) => {
                        let inner = serving.clone();
                        let stop = stopping.clone();
                        tokio::spawn(async move {
                            let _ = serve(inner, stream, stop).await;
                        });
                    }
                    Err(error) => {
                        tracing::warn!("Registry proxy: accept failed: {error}");
                        tokio::time::sleep(Duration::from_millis(100)).await;
                    }
                }
            }
        });
        tracing::info!(
            "Registry proxy on {addr}: sandboxes reach it at {}",
            inner.options.public_url
        );
        Ok(RegistryProxy { inner, addr, stop })
    }

    /// Where it listens (tests).
    pub fn local_addr(&self) -> SocketAddr {
        self.addr
    }

    /// The proxy as sandboxes reach it, without a token.
    pub fn url(&self) -> &str {
        &self.inner.options.public_url
    }

    /// A token for a run or a build, with the variables for its sandbox's tools. Opening an
    /// owner again replaces its token.
    pub fn open(&self, owner: &str) -> Opened {
        self.open_with_hosts(owner, &[])
    }

    /// As `open`, the token also reaching `hosts` (names, on 443): a server's run's git proxy.
    pub fn open_with_hosts(&self, owner: &str, hosts: &[String]) -> Opened {
        self.close(owner);
        let mut bytes = [0u8; 32];
        aws_lc_rs::rand::fill(&mut bytes).expect("the system's random source works");
        let token = format!(
            "{TOKEN_PREFIX}{}",
            base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
        );
        let grant = Arc::new(Grant {
            owner: owner.to_string(),
            hosts: hosts
                .iter()
                .map(|host| host.trim_end_matches('.').to_ascii_lowercase())
                .filter(|host| !host.is_empty() && host.parse::<IpAddr>().is_err())
                .collect(),
            open: AtomicUsize::new(0),
            crowded: AtomicBool::new(false),
            refused: Mutex::default(),
            closed: CancellationToken::new(),
        });
        {
            let mut grants = self.inner.grants.lock().unwrap();
            grants.by_token.insert(token.clone(), grant);
            grants.by_owner.insert(owner.to_string(), token.clone());
        }
        let proxy_url = with_user(&self.inner.options.public_url, &token);
        let env = env(&proxy_url, &self.inner.options.no_proxy);
        Opened {
            token,
            proxy_url,
            env,
        }
    }

    /// Ends an owner's token: it stops working and its tunnels close.
    pub fn close(&self, owner: &str) {
        let grant = {
            let mut grants = self.inner.grants.lock().unwrap();
            grants
                .by_owner
                .remove(owner)
                .and_then(|token| grants.by_token.remove(&token))
        };
        if let Some(grant) = grant {
            grant.closed.cancel();
        }
    }

    /// The hosts an owner's token was refused so far, sorted.
    pub fn refused(&self, owner: &str) -> Vec<String> {
        let grants = self.inner.grants.lock().unwrap();
        grants
            .by_owner
            .get(owner)
            .and_then(|token| grants.by_token.get(token))
            .map(|grant| grant.refused.lock().unwrap().iter().cloned().collect())
            .unwrap_or_default()
    }

    pub fn stop(&self) {
        self.stop.cancel();
        let grants = std::mem::take(&mut *self.inner.grants.lock().unwrap());
        for grant in grants.by_token.values() {
            grant.closed.cancel();
        }
    }
}

impl Drop for RegistryProxy {
    fn drop(&mut self) {
        self.stop.cancel();
    }
}

/// `http://host:4313` with `otterflo:<token>@` before its host.
fn with_user(url: &str, token: &str) -> String {
    match url.split_once("://") {
        Some((scheme, rest)) => format!("{scheme}://{PROXY_USER}:{token}@{rest}"),
        None => url.to_string(),
    }
}

/// The variables that point a sandbox's tools at the proxy (contracts/agent-runs.md, "Registry
/// proxy", "Which sandboxes").
pub fn env(proxy_url: &str, no_proxy: &[String]) -> BTreeMap<String, String> {
    let mut skip: Vec<String> = no_proxy.to_vec();
    for local in ["localhost", "127.0.0.1", "::1"] {
        if !skip.iter().any(|host| host == local) {
            skip.push(local.into());
        }
    }
    let skip = skip.join(",");
    [
        ("HTTPS_PROXY", proxy_url),
        ("https_proxy", proxy_url),
        ("npm_config_https_proxy", proxy_url),
        ("YARN_HTTPS_PROXY", proxy_url),
        ("pnpm_config_network_concurrency", PNPM_DOWNLOADS),
        ("NO_PROXY", skip.as_str()),
        ("no_proxy", skip.as_str()),
        // Node's own fetch and http (Corepack's downloads) follow the variables above only so.
        ("NODE_USE_ENV_PROXY", "1"),
    ]
    .into_iter()
    .map(|(name, value)| (name.to_string(), value.to_string()))
    .collect()
}

// --- Runs' variables ---------------------------------------------------------------------------

/// Each run's variables for the proxy, for the harness (the agent's process) and the run's
/// installs to find, like the run's secrets (`secrets.rs`).
static RUNS: LazyLock<Mutex<HashMap<String, BTreeMap<String, String>>>> =
    LazyLock::new(Default::default);

pub fn register(run_id: &str, env: BTreeMap<String, String>) {
    RUNS.lock().unwrap().insert(run_id.to_string(), env);
}

pub fn forget(run_id: &str) {
    RUNS.lock().unwrap().remove(run_id);
}

/// The run's variables for the proxy: none when its sandbox has none (`egress`, or no proxy).
pub fn env_for(run_id: &str) -> BTreeMap<String, String> {
    RUNS.lock()
        .unwrap()
        .get(run_id)
        .cloned()
        .unwrap_or_default()
}

/// Whether the run's sandbox reaches the registries through the proxy.
pub fn has(run_id: &str) -> bool {
    RUNS.lock().unwrap().contains_key(run_id)
}

/// Adds the run's variables to its agent's process environment. They replace what the agent's
/// own settings say about proxies, never anything else.
pub fn add_env(run_id: &str, env: &mut BTreeMap<String, String>) {
    for (name, value) in env_for(run_id) {
        env.insert(name, value);
    }
}

/// What the run's summary says when its sandbox was refused hosts (contracts/agent-runs.md,
/// "How a person sees a refusal"). None when it wasn't.
pub fn refused_note(hosts: &[String]) -> Option<String> {
    if hosts.is_empty() {
        return None;
    }
    Some(format!(
        "This run's sandbox reaches package registries only, so it could not reach {}.",
        list(hosts)
    ))
}

/// What an install's step adds when the proxy refused hosts during it.
pub fn install_note(hosts: &[String]) -> Option<String> {
    if hosts.is_empty() {
        return None;
    }
    let one = hosts.len() == 1;
    Some(format!(
        "The sandbox reaches package registries only, and {} {}: git dependencies and private registries need the web for this run (Sandbox internet access, Allowed).",
        list(hosts),
        if one { "isn't one" } else { "aren't" }
    ))
}

/// At most three hosts, and how many more.
fn list(hosts: &[String]) -> String {
    let shown: Vec<&str> = hosts.iter().take(3).map(String::as_str).collect();
    match hosts.len() {
        n if n > 3 => format!("{} and {} more", shown.join(", "), n - 3),
        _ => shown.join(", "),
    }
}

// --- One connection ----------------------------------------------------------------------------

/// What the client asked for.
struct Head {
    method: String,
    target: String,
    token: Option<String>,
    /// Bytes after the head: the start of the tunnel's traffic.
    rest: Vec<u8>,
}

/// Reads a request's head: the request line and headers, up to the blank line.
async fn read_head(stream: &mut TcpStream) -> Option<Head> {
    let mut buf = Vec::with_capacity(1024);
    let end = loop {
        if let Some(end) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break end;
        }
        if buf.len() > HEAD_LIMIT {
            return None;
        }
        let mut chunk = [0u8; 2048];
        let n = stream.read(&mut chunk).await.ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
    };
    let text = std::str::from_utf8(&buf[..end]).ok()?;
    let mut lines = text.split("\r\n");
    let mut first = lines.next()?.split(' ');
    let method = first.next()?.to_string();
    let target = first.next()?.to_string();
    let mut token = None;
    for line in lines {
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        if name.trim().eq_ignore_ascii_case("proxy-authorization") {
            token = basic_password(value.trim());
        }
    }
    Some(Head {
        method,
        target,
        token,
        rest: buf[end + 4..].to_vec(),
    })
}

/// The password of `Basic <base64(user:password)>`.
fn basic_password(value: &str) -> Option<String> {
    let (scheme, encoded) = value.split_once(' ')?;
    if !scheme.eq_ignore_ascii_case("basic") {
        return None;
    }
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(encoded.trim())
        .ok()?;
    let text = String::from_utf8(decoded).ok()?;
    let (_, password) = text.split_once(':')?;
    // Clients percent-encode user info; tokens are URL-safe, so this only undoes what a client did.
    Some(percent_decode(password))
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let Some(hex) = text.get(i + 1..i + 3)
            && let Ok(byte) = u8::from_str_radix(hex, 16)
        {
            out.push(byte);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// `host:port` of a `CONNECT` target, the host lowercased. None: not one.
fn connect_target(target: &str) -> Option<(String, u16)> {
    let (host, port) = if let Some(rest) = target.strip_prefix('[') {
        let (host, port) = rest.split_once("]:")?;
        (host, port)
    } else {
        target.rsplit_once(':')?
    };
    let port = port.parse::<u16>().ok()?;
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    (!host.is_empty()).then_some((host, port))
}

/// The host of an absolute-form target (`http://example.com/`), for the refusal's record.
fn absolute_host(target: &str) -> Option<String> {
    reqwest::Url::parse(target)
        .ok()
        .and_then(|url| url.host_str().map(str::to_ascii_lowercase))
}

async fn answer(stream: &mut TcpStream, status: u16, reason: &str, extra: &str) {
    let body = format!("{reason}\n");
    let response = format!(
        "HTTP/1.1 {status} {reason}\r\n{extra}Content-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes()).await;
    let _ = stream.shutdown().await;
}

/// Serves one client connection: one `CONNECT`, then its tunnel.
async fn serve(inner: Arc<Inner>, mut stream: TcpStream, stop: CancellationToken) -> Option<()> {
    let _ = stream.set_nodelay(true);
    let head = match tokio::time::timeout(HEAD_WAIT, read_head(&mut stream)).await {
        Ok(Some(head)) => head,
        _ => {
            answer(&mut stream, 400, "Bad Request", "").await;
            return None;
        }
    };
    let grant = head
        .token
        .as_ref()
        .and_then(|token| inner.grants.lock().unwrap().by_token.get(token).cloned());
    let Some(grant) = grant else {
        answer(
            &mut stream,
            407,
            "Proxy Authentication Required",
            "Proxy-Authenticate: Basic realm=\"otterflo\"\r\n",
        )
        .await;
        return None;
    };
    let refuse = |host: &str| {
        let mut refused = grant.refused.lock().unwrap();
        if refused.len() < MAX_REFUSED {
            refused.insert(host.to_string());
        }
    };
    if !head.method.eq_ignore_ascii_case("CONNECT") {
        if let Some(host) = absolute_host(&head.target) {
            refuse(&host);
        }
        answer(
            &mut stream,
            403,
            "Otterflo: this proxy only opens tunnels to package registries",
            "",
        )
        .await;
        return None;
    }
    let Some((host, port)) = connect_target(&head.target) else {
        answer(&mut stream, 400, "Bad Request", "").await;
        return None;
    };
    let literal = host.parse::<IpAddr>().is_ok() || host.contains(':');
    let listed = allowed(&host) || grant.hosts.contains(&host);
    if literal || port != PORT || !listed {
        refuse(&host);
        tracing::info!("Registry proxy: refused {host}:{port} for {}", grant.owner);
        let reason = if literal {
            format!("Otterflo: {host} is an address, not a package registry this sandbox can reach")
        } else if listed {
            format!("Otterflo: {host} is reachable on port 443 only")
        } else {
            format!("Otterflo: {host} is not a package registry this sandbox can reach")
        };
        answer(&mut stream, 403, &reason, "").await;
        return None;
    }
    if grant.open.fetch_add(1, Ordering::SeqCst) >= MAX_TUNNELS {
        grant.open.fetch_sub(1, Ordering::SeqCst);
        if !grant.crowded.swap(true, Ordering::SeqCst) {
            tracing::warn!(
                "Registry proxy: {} has {MAX_TUNNELS} tunnels open, so one to {host} was refused",
                grant.owner
            );
        }
        answer(
            &mut stream,
            503,
            "Otterflo: too many tunnels open at once for this sandbox",
            "",
        )
        .await;
        return None;
    }
    // A name the token was given (a server's git proxy) may be on a private network: the API named it.
    let own = !allowed(&host);
    let tunneled = tunnel(&inner, &grant, &host, own, head.rest, stream, &stop).await;
    grant.open.fetch_sub(1, Ordering::SeqCst);
    tunneled
}

/// Connects to the registry (a public address only), says `200`, and copies bytes both ways
/// until either side closes, the tunnel is idle for `IDLE`, or its grant closes.
async fn tunnel(
    inner: &Inner,
    grant: &Grant,
    host: &str,
    own: bool,
    early: Vec<u8>,
    mut client: TcpStream,
    stop: &CancellationToken,
) -> Option<()> {
    let upstream = match inner.options.connect_to.get(host) {
        Some(address) => tokio::time::timeout(CONNECT_WAIT, TcpStream::connect(address))
            .await
            .ok()
            .and_then(Result::ok),
        None => connect_public(host, own).await,
    };
    let Some(mut upstream) = upstream else {
        answer(
            &mut client,
            502,
            &format!("Otterflo: {host} could not be reached"),
            "",
        )
        .await;
        return None;
    };
    let _ = upstream.set_nodelay(true);
    if client
        .write_all(b"HTTP/1.1 200 Connection established\r\n\r\n")
        .await
        .is_err()
    {
        return None;
    }
    if !early.is_empty() && upstream.write_all(&early).await.is_err() {
        return None;
    }
    let started = Instant::now();
    let last = Arc::new(AtomicI64::new(0));
    let mut client = Activity::new(client, last.clone(), started);
    let mut upstream = Activity::new(upstream, last.clone(), started);
    let idle = async {
        loop {
            tokio::time::sleep(Duration::from_secs(15).min(IDLE)).await;
            let quiet = started.elapsed().as_millis() as i64 - last.load(Ordering::Relaxed);
            if quiet >= IDLE.as_millis() as i64 {
                return;
            }
        }
    };
    tokio::select! {
        _ = tokio::io::copy_bidirectional(&mut client, &mut upstream) => {}
        _ = idle => {}
        _ = grant.closed.cancelled() => {}
        _ = stop.cancelled() => {}
    }
    Some(())
}

/// Connects to the first public address of `host`, on 443; to any of its addresses when `any`.
async fn connect_public(host: &str, any: bool) -> Option<TcpStream> {
    let found = tokio::time::timeout(CONNECT_WAIT, tokio::net::lookup_host((host, PORT)))
        .await
        .ok()?
        .ok()?;
    for address in found.filter(|a| any || !crate::endpoints::is_private(a.ip())) {
        if let Ok(Ok(stream)) =
            tokio::time::timeout(CONNECT_WAIT, TcpStream::connect(address)).await
        {
            return Some(stream);
        }
    }
    None
}

/// A stream that notes when bytes last went through it, for the tunnel's idle timeout.
struct Activity<S> {
    inner: S,
    last: Arc<AtomicI64>,
    started: Instant,
}

impl<S> Activity<S> {
    fn new(inner: S, last: Arc<AtomicI64>, started: Instant) -> Self {
        Activity {
            inner,
            last,
            started,
        }
    }

    fn touch(&self) {
        self.last
            .store(self.started.elapsed().as_millis() as i64, Ordering::Relaxed);
    }
}

impl<S: AsyncRead + Unpin> AsyncRead for Activity<S> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        let before = buf.filled().len();
        let polled = Pin::new(&mut self.inner).poll_read(cx, buf);
        if buf.filled().len() > before {
            self.touch();
        }
        polled
    }
}

impl<S: AsyncWrite + Unpin> AsyncWrite for Activity<S> {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        data: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        Pin::new(&mut self.inner).poll_write(cx, data)
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A stand-in registry: echoes what it gets, after a greeting.
    async fn echo() -> SocketAddr {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let _ = stream.write_all(b"hello ").await;
                    let mut buf = [0u8; 1024];
                    while let Ok(n) = stream.read(&mut buf).await {
                        if n == 0 || stream.write_all(&buf[..n]).await.is_err() {
                            break;
                        }
                    }
                });
            }
        });
        addr
    }

    async fn proxy() -> RegistryProxy {
        let registry = echo().await;
        RegistryProxy::start(RegistryProxyOptions {
            host: "127.0.0.1".into(),
            port: 0,
            public_url: "http://models.otterflo.internal:4313".into(),
            no_proxy: vec![
                "models.otterflo.internal".into(),
                "mcp.otterflo.internal".into(),
            ],
            connect_to: HashMap::from([("registry.npmjs.org".to_string(), registry)]),
        })
        .await
        .unwrap()
    }

    fn basic(token: &str) -> String {
        format!(
            "Proxy-Authorization: Basic {}\r\n",
            base64::engine::general_purpose::STANDARD.encode(format!("otterflo:{token}"))
        )
    }

    /// Sends a request head (and maybe early bytes), and reads the answer's status line.
    async fn ask(proxy: &RegistryProxy, head: &str, early: &[u8]) -> (TcpStream, String) {
        let mut stream = TcpStream::connect(proxy.local_addr()).await.unwrap();
        stream.write_all(head.as_bytes()).await.unwrap();
        stream.write_all(early).await.unwrap();
        let mut got = Vec::new();
        let mut byte = [0u8; 1];
        while !got.ends_with(b"\r\n\r\n") {
            let n = stream.read(&mut byte).await.unwrap();
            if n == 0 {
                break;
            }
            got.push(byte[0]);
        }
        let text = String::from_utf8_lossy(&got).into_owned();
        let status = text.lines().next().unwrap_or_default().to_string();
        (stream, status)
    }

    #[test]
    fn allows_the_founders_registries_only() {
        for host in [
            "registry.npmjs.org",
            "REGISTRY.npmjs.org",
            "pypi.org",
            "files.pythonhosted.org",
            "index.crates.io",
            "static.crates.io",
            "crates.io",
            "proxy.golang.org",
            "sum.golang.org",
            "rubygems.org",
            "index.rubygems.org",
            "registry.npmjs.org.",
            "registry.yarnpkg.com",
            "Registry.YarnPkg.com",
        ] {
            assert!(allowed(host), "{host}");
        }
        for host in [
            "",
            "github.com",
            "yarnpkg.com",
            "repo.yarnpkg.com",
            "evil.registry.yarnpkg.com",
            "npm.pkg.github.com",
            "evil.registry.npmjs.org",
            "registry.npmjs.org.evil.example",
            "nodejs.org",
            "static.rust-lang.org",
            "example.com",
        ] {
            assert!(!allowed(host), "{host}");
        }
    }

    #[tokio::test]
    async fn opens_a_tunnel_to_a_registry_with_the_runs_token_and_passes_early_bytes() {
        let proxy = proxy().await;
        let opened = proxy.open("run-1");
        assert!(opened.token.starts_with(TOKEN_PREFIX) && opened.token.len() == 47);
        let head = format!(
            "CONNECT registry.npmjs.org:443 HTTP/1.1\r\nHost: registry.npmjs.org:443\r\n{}\r\n",
            basic(&opened.token)
        );
        let (mut stream, status) = ask(&proxy, &head, b"early").await;
        assert_eq!(status, "HTTP/1.1 200 Connection established");
        let mut got = vec![0u8; 11];
        stream.read_exact(&mut got).await.unwrap();
        assert_eq!(got, b"hello early");
        stream.write_all(b" more").await.unwrap();
        let mut more = vec![0u8; 5];
        stream.read_exact(&mut more).await.unwrap();
        assert_eq!(more, b" more");
        assert!(proxy.refused("run-1").is_empty());
    }

    #[tokio::test]
    async fn wants_a_token_that_is_open() {
        let proxy = proxy().await;
        let connect = "CONNECT registry.npmjs.org:443 HTTP/1.1\r\nHost: registry.npmjs.org:443\r\n";
        let (_, status) = ask(&proxy, &format!("{connect}\r\n"), b"").await;
        assert!(status.starts_with("HTTP/1.1 407"), "{status}");
        let (_, status) = ask(
            &proxy,
            &format!("{connect}{}\r\n", basic("ofi_not-a-token")),
            b"",
        )
        .await;
        assert!(status.starts_with("HTTP/1.1 407"), "{status}");
        // A token in percent-encoded user info, as some clients send it, still counts.
        let opened = proxy.open("run-2");
        let (_, status) = ask(
            &proxy,
            &format!("{connect}{}\r\n", basic(&opened.token.replace('_', "%5F"))),
            b"",
        )
        .await;
        assert!(status.starts_with("HTTP/1.1 200"), "{status}");
    }

    #[tokio::test]
    async fn refuses_other_hosts_ports_addresses_and_plain_requests_and_keeps_them() {
        let proxy = proxy().await;
        let opened = proxy.open("run-3");
        let auth = basic(&opened.token);
        for (target, why) in [
            (
                "github.com:443",
                "Otterflo: github.com is not a package registry this sandbox can reach",
            ),
            (
                "registry.npmjs.org:80",
                "Otterflo: registry.npmjs.org is reachable on port 443 only",
            ),
            (
                "104.16.0.1:443",
                "Otterflo: 104.16.0.1 is an address, not a package registry this sandbox can reach",
            ),
            (
                "[::1]:443",
                "Otterflo: ::1 is an address, not a package registry this sandbox can reach",
            ),
        ] {
            let head = format!("CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n{auth}\r\n");
            let (_, status) = ask(&proxy, &head, b"").await;
            assert_eq!(status, format!("HTTP/1.1 403 {why}"), "{target}");
        }
        let head = format!("GET http://example.com/ HTTP/1.1\r\nHost: example.com\r\n{auth}\r\n");
        let (_, status) = ask(&proxy, &head, b"").await;
        assert_eq!(
            status,
            "HTTP/1.1 403 Otterflo: this proxy only opens tunnels to package registries"
        );
        assert_eq!(
            proxy.refused("run-3"),
            [
                "104.16.0.1",
                "::1",
                "example.com",
                "github.com",
                "registry.npmjs.org"
            ]
        );
        // Another run's refusals are its own.
        assert!(proxy.refused("run-4").is_empty());
    }

    /// A server's run reaches the deployment's git proxy too (contracts/run-locations.md, "Repos
    /// on a server"): that name, for its token only, on 443 only.
    #[tokio::test]
    async fn a_token_given_a_name_reaches_it_and_no_other_token_does() {
        let echo = echo().await;
        let proxy = RegistryProxy::start(RegistryProxyOptions {
            host: "127.0.0.1".into(),
            port: 0,
            public_url: "http://models.otterflo.internal:4313".into(),
            no_proxy: vec![],
            connect_to: HashMap::from([("git.otterflo.example".to_string(), echo)]),
        })
        .await
        .unwrap();
        let server = proxy.open_with_hosts(
            "run-git",
            &["Git.Otterflo.Example.".into(), "10.0.0.9".into()],
        );
        let other = proxy.open("run-other");
        let connect = |target: &str, token: &str| {
            format!(
                "CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n{}\r\n",
                basic(token)
            )
        };
        let (mut stream, status) = ask(
            &proxy,
            &connect("git.otterflo.example:443", &server.token),
            b"",
        )
        .await;
        assert_eq!(status, "HTTP/1.1 200 Connection established");
        let mut hello = [0u8; 6];
        stream.read_exact(&mut hello).await.unwrap();
        assert_eq!(&hello, b"hello ");
        let (_, status) = ask(
            &proxy,
            &connect("git.otterflo.example:80", &server.token),
            b"",
        )
        .await;
        assert_eq!(
            status,
            "HTTP/1.1 403 Otterflo: git.otterflo.example is reachable on port 443 only"
        );
        // An address is never a name a token is given.
        let (_, status) = ask(&proxy, &connect("10.0.0.9:443", &server.token), b"").await;
        assert!(status.starts_with("HTTP/1.1 403"), "{status}");
        let (_, status) = ask(
            &proxy,
            &connect("git.otterflo.example:443", &other.token),
            b"",
        )
        .await;
        assert_eq!(
            status,
            "HTTP/1.1 403 Otterflo: git.otterflo.example is not a package registry this sandbox can reach"
        );
    }

    /// pnpm 12 opened over 100 tunnels for one install and failed at the old limit of 64.
    #[tokio::test]
    async fn a_token_opens_tunnels_up_to_its_limit_and_no_more() {
        let proxy = proxy().await;
        let opened = proxy.open("run-many");
        let head = format!(
            "CONNECT registry.npmjs.org:443 HTTP/1.1\r\nHost: registry.npmjs.org:443\r\n{}\r\n",
            basic(&opened.token)
        );
        let grant = proxy.inner.grants.lock().unwrap().by_token[&opened.token].clone();
        // As if all but one were open: a real tunnel each would need hundreds of sockets here.
        grant.open.store(MAX_TUNNELS - 1, Ordering::SeqCst);
        let (last, status) = ask(&proxy, &head, b"").await;
        assert!(status.starts_with("HTTP/1.1 200"), "{status}");
        let (_, status) = ask(&proxy, &head, b"").await;
        assert_eq!(
            status,
            "HTTP/1.1 503 Otterflo: too many tunnels open at once for this sandbox"
        );
        // Another run's are its own.
        let other = proxy.open("run-other").token;
        let (_, status) = ask(
            &proxy,
            &head.replace(&basic(&opened.token), &basic(&other)),
            b"",
        )
        .await;
        assert!(status.starts_with("HTTP/1.1 200"), "{status}");
        drop(last);
    }

    #[tokio::test]
    async fn a_closed_token_stops_working_and_its_tunnels_close() {
        let proxy = proxy().await;
        let opened = proxy.open("run-5");
        let head = format!(
            "CONNECT registry.npmjs.org:443 HTTP/1.1\r\nHost: registry.npmjs.org:443\r\n{}\r\n",
            basic(&opened.token)
        );
        let (mut stream, status) = ask(&proxy, &head, b"").await;
        assert!(status.starts_with("HTTP/1.1 200"));
        let mut hello = [0u8; 6];
        stream.read_exact(&mut hello).await.unwrap();
        proxy.close("run-5");
        let mut rest = Vec::new();
        let read =
            tokio::time::timeout(Duration::from_secs(5), stream.read_to_end(&mut rest)).await;
        assert!(read.is_ok(), "the tunnel closes when its run ends");
        let (_, status) = ask(&proxy, &head, b"").await;
        assert!(status.starts_with("HTTP/1.1 407"), "{status}");
        // Opening a run again gives it a new token; the old one stays closed.
        let again = proxy.open("run-5");
        assert_ne!(again.token, opened.token);
    }

    #[tokio::test]
    async fn gives_the_sandbox_its_tools_variables_with_the_runners_hosts_left_out() {
        let proxy = proxy().await;
        let opened = proxy.open("run-6");
        assert_eq!(
            opened.proxy_url,
            format!(
                "http://otterflo:{}@models.otterflo.internal:4313",
                opened.token
            )
        );
        for name in [
            "HTTPS_PROXY",
            "https_proxy",
            "npm_config_https_proxy",
            "YARN_HTTPS_PROXY",
        ] {
            assert_eq!(opened.env[name], opened.proxy_url, "{name}");
        }
        assert_eq!(
            opened.env["NO_PROXY"],
            "models.otterflo.internal,mcp.otterflo.internal,localhost,127.0.0.1,::1"
        );
        assert_eq!(opened.env["no_proxy"], opened.env["NO_PROXY"]);
        assert_eq!(opened.env["NODE_USE_ENV_PROXY"], "1");
        assert_eq!(opened.env["pnpm_config_network_concurrency"], "16");
        assert!(!opened.env.contains_key("HTTP_PROXY") && !opened.env.contains_key("http_proxy"));
        // On E2B, TLS to the proxy's public address.
        assert_eq!(
            with_user("https://registry-proxy.otterflo.example", "ofi_x"),
            "https://otterflo:ofi_x@registry-proxy.otterflo.example"
        );
    }

    #[test]
    fn reads_its_settings() {
        let vars = |pairs: &[(&str, &str)]| {
            let map: HashMap<String, String> = pairs
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect();
            move |name: &str| map.get(name).cloned()
        };
        let docker = Reach::Docker {
            model_proxy_url: "http://models.otterflo.internal:4310",
        };
        let options = RegistryProxyOptions::from_vars(&vars(&[]), "0.0.0.0", docker, vec![])
            .unwrap()
            .unwrap();
        assert_eq!(
            (
                options.host.as_str(),
                options.port,
                options.public_url.as_str()
            ),
            ("0.0.0.0", 4313, "http://models.otterflo.internal:4313")
        );
        let off = RegistryProxyOptions::from_vars(
            &vars(&[("REGISTRY_PROXY_PORT", "0")]),
            "0.0.0.0",
            docker,
            vec![],
        )
        .unwrap();
        assert!(off.is_none());
        assert!(
            RegistryProxyOptions::from_vars(
                &vars(&[("REGISTRY_PROXY_PORT", "many")]),
                "0.0.0.0",
                docker,
                vec![]
            )
            .is_err()
        );
        // E2B: only at its public address; without one the proxy is off.
        let none = RegistryProxyOptions::from_vars(
            &vars(&[]),
            "0.0.0.0",
            Reach::E2b { public_url: None },
            vec![],
        )
        .unwrap();
        assert!(none.is_none());
        let e2b = RegistryProxyOptions::from_vars(
            &vars(&[("REGISTRY_PROXY_HOST", "127.0.0.1")]),
            "0.0.0.0",
            Reach::E2b {
                public_url: Some("https://registry-proxy.otterflo.example/"),
            },
            vec![],
        )
        .unwrap()
        .unwrap();
        assert_eq!(
            (e2b.host.as_str(), e2b.public_url.as_str()),
            ("127.0.0.1", "https://registry-proxy.otterflo.example")
        );
        assert!(
            RegistryProxyOptions::from_vars(
                &vars(&[("REGISTRY_PROXY_URL", "http://otterflo:secret@proxy:4313")]),
                "0.0.0.0",
                docker,
                vec![]
            )
            .is_err()
        );
        assert_eq!(
            hosts_of([
                "http://models.otterflo.internal:4310",
                "http://mcp.otterflo.internal/mcp",
                "https://MODELS.otterflo.internal",
                "not a url",
            ]),
            ["models.otterflo.internal", "mcp.otterflo.internal"]
        );
    }

    #[test]
    fn says_plainly_what_was_refused() {
        let hosts = |list: &[&str]| list.iter().map(|h| h.to_string()).collect::<Vec<_>>();
        assert_eq!(refused_note(&[]), None);
        assert_eq!(
            refused_note(&hosts(&["github.com", "nodejs.org"])).unwrap(),
            "This run's sandbox reaches package registries only, so it could not reach github.com, nodejs.org."
        );
        assert_eq!(
            install_note(&hosts(&["github.com"])).unwrap(),
            "The sandbox reaches package registries only, and github.com isn't one: git dependencies and private registries need the web for this run (Sandbox internet access, Allowed)."
        );
        assert!(
            install_note(&hosts(&[
                "a.example",
                "b.example",
                "c.example",
                "d.example"
            ]))
            .unwrap()
            .contains("a.example, b.example, c.example and 1 more aren't:")
        );
    }

    #[test]
    fn registers_a_runs_variables_for_its_agent_and_installs() {
        let env = env("http://otterflo:ofi_x@proxy:4313", &[]);
        register("run-env", env.clone());
        assert!(has("run-env"));
        let mut agent = BTreeMap::from([
            ("HTTPS_PROXY".to_string(), "http://elsewhere".to_string()),
            (
                "ANTHROPIC_BASE_URL".to_string(),
                "http://models".to_string(),
            ),
        ]);
        add_env("run-env", &mut agent);
        assert_eq!(agent["HTTPS_PROXY"], "http://otterflo:ofi_x@proxy:4313");
        assert_eq!(agent["ANTHROPIC_BASE_URL"], "http://models");
        forget("run-env");
        assert!(env_for("run-env").is_empty() && !has("run-env"));
    }
}
