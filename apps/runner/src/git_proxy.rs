//! The git proxy (contracts/agent-runs.md, "Git proxy"): a git smart-HTTP server in the runner,
//! like the model proxy, through which a task run's sandbox fetches and pushes its repos. No
//! GitHub credential ever enters the sandbox: it sends the run's token for one repo (`ofg_…`),
//! and the proxy adds the provider's header on the way out.
//!
//! - Fetches are served from the runner's mirror of the repo (`git_mirror.rs`), refreshed from
//!   upstream first, through `git http-backend`.
//! - Pushes go to the run's branch only, into a scratch repo of the run's, then ask the person
//!   (rule `git_push`; a push that rewrites the branch follows the stricter of `git_push` and
//!   `git_force_push`), then go upstream with a lease, and only then into the mirror. A push may
//!   make the branch on GitHub, from a detached HEAD too (`git push origin
//!   HEAD:refs/heads/<branch>`): the lease then says it must not exist yet. For a repo whose
//!   branch wasn't made before the run (`branchMade: false`), the first push tells the API the
//!   branch was made (`POST /internal/runs/:runId/github/branches`), once per repo per run with
//!   the run's checkout (`git_worktree::BranchReport`).
//! - **Servers' runs** (contracts/run-locations.md, "Repos on a server"): a token this runner
//!   didn't open comes with its run's id (`Otterflo-Run`), and the proxy asks the API whether a
//!   server's runner holds that run (`GET /internal/runs/:runId/github/remote`), keeping the
//!   answer a minute. Every rule stays here: their pushes ask through the API's card
//!   (`POST …/github/push-approval`), since no harness of theirs runs in this runner, and a
//!   helper's keep to its scope (the answer's `helperScope`), as this runner's own helpers' do. It
//!   asks with `scopes=1`, so the API lists a helper's repos only to a proxy that holds them.
//!   Their branches made are told by their own runner, which sees them made.
//! - **Plan first** (contracts/agent-runs.md, "Plan first"): a run's pushes follow its live
//!   rules, which its plan's approval changes. While it plans, a push is refused for the plan, after
//!   waiting up to `rules::PLAN_WAIT` for the approval when a held call was just answered.

use crate::api::{Api, ApiError, GitUpstream};
use crate::git_mirror::{Mirrors, Upstream, ZERO};
use crate::git_worktree::{BranchReport, Checkout};
use crate::harness::{ApprovalRequest, Callbacks};
use crate::protocol::{Decision, RunContext};
use crate::rules::{Checked as Live, LiveRules, Rule, Rules, ToolRef, rule_for};
use axum::body::{Body, Bytes};
use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use futures::StreamExt;
use serde::Deserialize;
use serde_json::json;
use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::sync::Mutex as AsyncMutex;
use tokio_util::sync::CancellationToken;

/// The rule key for pushes (contracts/agent-runs.md, "Rule keys"): Allowed by default.
pub const GIT_PUSH: &str = "git_push";
/// The rule key for a push that rewrites the branch: Ask by default (`rules::forced_push_rule`).
pub use crate::rules::GIT_FORCE_PUSH;
/// The default port, beside the model proxy's 4310.
pub const DEFAULT_PORT: u16 = 4311;
/// A push holds at most this much (the sandbox's workdir is 1 GiB).
pub const MAX_PUSH_BYTES: usize = 1024 * 1024 * 1024;
/// A fetch's request (its wants and haves) holds at most this much.
const MAX_FETCH_REQUEST_BYTES: usize = 64 * 1024 * 1024;
/// How often git hears that a push still waits for the person.
const WAITING_EVERY: Duration = Duration::from_secs(20);
/// Why a push is refused while the run's plan waits for its approval (`rules::PLAN_REFUSAL`).
const PUSH_WAITS_FOR_PLAN: &str = "pushes wait until your plan is approved. If propose_plan already answered \"Approved. Go ahead.\", push again in a moment; if not, research with tools that only read, then call propose_plan";
/// An upstream header is asked for again this long before it expires.
const UPSTREAM_MARGIN_SECONDS: i64 = 5 * 60;
/// The header a server's runner sends beside its run's token: the token is a MAC that names no
/// run, and the API is asked by run.
pub const RUN_HEADER: &str = "otterflo-run";
/// How long the API's answer about a server's run is kept (a refusal too).
pub const REMOTE_FRESH: Duration = Duration::from_secs(60);
/// A refused run is forgotten this long after it was asked about.
const REMOTE_FORGET: Duration = Duration::from_secs(10 * 60);

/// One repo in a run's context (contracts/github.md, "Runs").
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoContext {
    pub mount_id: String,
    /// The mount's workspace path, such as `/Engineering/projects/acme/app`.
    pub path: String,
    pub repo: String,
    pub base_branch: String,
    /// The conversation's branch: the name its work goes on, made or not.
    pub branch: String,
    /// The conversation's branch is made already (contracts/github.md, "Checkouts"). False: the
    /// checkout starts detached at the base branch's tip, and the branch is made once the run
    /// works on the code. Missing: true, as from an API that made a branch for every repo.
    #[serde(default = "made_by_default")]
    pub branch_made: bool,
    pub git_proxy_url: String,
    /// The run's token for this repo on the git proxy. Not a GitHub token.
    pub git_token: String,
    pub author: RepoAuthor,
    #[serde(default)]
    pub commit_message: String,
}

fn made_by_default() -> bool {
    true
}

#[derive(Clone, Debug, Deserialize)]
pub struct RepoAuthor {
    pub name: String,
    pub email: String,
}

impl std::fmt::Debug for RepoContext {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RepoContext")
            .field("mount_id", &self.mount_id)
            .field("path", &self.path)
            .field("repo", &self.repo)
            .field("branch", &self.branch)
            .field("branch_made", &self.branch_made)
            .field("git_token", &"[hidden]")
            .finish()
    }
}

/// Where the proxy listens and keeps its mirrors.
#[derive(Clone, Debug)]
pub struct GitProxyOptions {
    pub host: String,
    /// 0 picks a free port (tests).
    pub port: u16,
    /// The proxy as sandboxes reach it, such as http://models.otterflo.internal:4311. None: the
    /// context's `gitProxyUrl`.
    pub public_url: Option<String>,
    pub mirror_dir: PathBuf,
    pub fresh: Duration,
}

/// How sandboxes reach the runner's git proxy.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reach<'a> {
    /// Docker networks: the runner's container, as the model proxy's host (`MODEL_PROXY_URL`).
    Docker { model_proxy_url: &'a str },
    /// E2B (`SANDBOX_PROVIDER=e2b`): sandboxes reach allowed hosts by name on port 443 only, so
    /// the git proxy is at `GIT_PROXY_PUBLIC_URL` (contracts/agent-runs.md, "E2B sandboxes"),
    /// which also joins the hosts an internal E2B sandbox may reach. None: it isn't set.
    E2b { public_url: Option<&'a str> },
}

impl GitProxyOptions {
    /// From the environment: `GIT_PROXY_PORT` (default 4311; `0` turns the proxy off),
    /// `GIT_PROXY_HOST` (default: where the model proxy listens), `GIT_PROXY_URL` (default: the
    /// model proxy's URL with this port; on E2B, `GIT_PROXY_PUBLIC_URL` instead), `GIT_MIRROR_DIR`
    /// (default: a folder in the temp dir).
    pub fn from_env(
        model_proxy_host: &str,
        reach: Reach<'_>,
    ) -> Result<Option<GitProxyOptions>, String> {
        Self::from_vars(&|name| std::env::var(name).ok(), model_proxy_host, reach)
    }

    /// `from_env` with the variables from `var`. On E2B without `GIT_PROXY_PUBLIC_URL`, the proxy
    /// stays off: its sandboxes couldn't reach it, so runs with repos fail, saying so.
    pub fn from_vars(
        var: &dyn Fn(&str) -> Option<String>,
        model_proxy_host: &str,
        reach: Reach<'_>,
    ) -> Result<Option<GitProxyOptions>, String> {
        let var = |name: &str| var(name).filter(|value| !value.trim().is_empty());
        let port = match var("GIT_PROXY_PORT") {
            None => DEFAULT_PORT,
            Some(value) => value.trim().parse::<u16>().map_err(|_| {
                "GIT_PROXY_PORT: must be a port number, or 0 to turn the git proxy off".to_string()
            })?,
        };
        if port == 0 {
            return Ok(None);
        }
        let public_url = match reach {
            Reach::E2b { public_url: None } => {
                tracing::warn!(
                    "The git proxy is off: E2B sandboxes reach it only at GIT_PROXY_PUBLIC_URL, which isn't set, so runs with repos fail"
                );
                return Ok(None);
            }
            Reach::E2b {
                public_url: Some(url),
            } => Some(url.trim().trim_end_matches('/').to_string()),
            Reach::Docker { model_proxy_url } => var("GIT_PROXY_URL")
                .map(|url| url.trim().trim_end_matches('/').to_string())
                .or_else(|| with_port(model_proxy_url, port)),
        };
        Ok(Some(GitProxyOptions {
            host: var("GIT_PROXY_HOST").unwrap_or_else(|| model_proxy_host.to_string()),
            port,
            public_url,
            mirror_dir: var("GIT_MIRROR_DIR")
                .map(PathBuf::from)
                .unwrap_or_else(|| std::env::temp_dir().join("otterflo-git-mirrors")),
            fresh: crate::git_mirror::DEFAULT_FRESH,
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

/// Who answers a run's push that asks.
enum Asks {
    /// The run's own harness, in this runner.
    Run(Arc<dyn Callbacks>),
    /// A server's run: the API holds the card in its person's Inbox.
    Api,
}

/// One run's access to one repo.
pub struct RepoAccess {
    pub run_id: String,
    pub workspace_id: String,
    pub person: String,
    pub agent: String,
    /// The run's rules as they are now: its plan's approval changes them (`LiveRules`).
    pub rules: LiveRules,
    pub repo: RepoContext,
    pub mirror: PathBuf,
    asks: Asks,
    api: Arc<dyn Api>,
    upstream: AsyncMutex<Option<GitUpstream>>,
    /// An `always_allow` answered one of the run's pushes: the rest go without asking, except a
    /// push that rewrites the branch, which follows its own rule.
    always: AtomicBool,
    /// One push at a time for the repo.
    pushing: AsyncMutex<()>,
    /// What the proxy pushed upstream last, for the run's end.
    pushed: Mutex<Option<String>>,
    /// Tells the API the push made the conversation's branch, once; shared with the run's
    /// checkout. A server's run's tells nobody: its own runner does.
    report: BranchReport,
    /// A helper's scope in this repo, as paths in it (`repo_scope`): its pushes change nothing
    /// else. None: the whole repo.
    scope: Option<Vec<String>>,
}

impl RepoAccess {
    /// The provider's upstream and header, asked again shortly before it expires.
    async fn upstream(&self) -> Result<Upstream, ApiError> {
        let mut held = self.upstream.lock().await;
        let fresh = held.as_ref().is_some_and(|upstream| {
            chrono::DateTime::parse_from_rfc3339(&upstream.expires_at)
                .map(|at| at.timestamp() - chrono::Utc::now().timestamp() > UPSTREAM_MARGIN_SECONDS)
                .unwrap_or(false)
        });
        if !fresh {
            *held = Some(
                self.api
                    .git_upstream(&self.run_id, &self.repo.mount_id)
                    .await?,
            );
        }
        let upstream = held.as_ref().expect("just set");
        Ok(Upstream {
            url: upstream.upstream_url.clone(),
            authorization: upstream.authorization.clone(),
        })
    }

    /// What the proxy pushed upstream last in this run, if anything.
    pub fn pushed(&self) -> Option<String> {
        self.pushed.lock().unwrap().clone()
    }

    /// A server's run's, taken through the API.
    pub fn from_server(&self) -> bool {
        matches!(self.asks, Asks::Api)
    }
}

/// Where servers' runs are checked, and for how long an answer is kept.
struct Remote {
    api: Arc<dyn Api>,
    fresh: Duration,
}

/// What the API last said about a server's run.
#[derive(Default)]
struct Checked {
    at: Option<std::time::Instant>,
    /// Its repos' tokens; none when the API refused it.
    tokens: Vec<String>,
}

struct Inner {
    /// By the run's token for the repo.
    tokens: Mutex<HashMap<String, Arc<RepoAccess>>>,
    mirrors: Arc<Mirrors>,
    public_url: Option<String>,
    /// The API, for servers' runs' tokens. Unset: this runner's own runs only.
    remote: std::sync::OnceLock<Remote>,
    /// Servers' runs, by id, as the API last said.
    remote_runs: Mutex<HashMap<String, Arc<AsyncMutex<Checked>>>>,
    /// With run host names on (run_hosts.rs): a token works only on its sandbox's own name, or,
    /// for a server's run, on its run id's.
    host_check: std::sync::OnceLock<crate::run_hosts::HostCheck>,
}

/// The most servers' runs whose answers it keeps at once; past it, refusals are forgotten
/// first, then new ones wait.
const MAX_REMOTE_RUNS: usize = 4096;

/// A token as the API makes them: `ofg_` and an HMAC-SHA-256 in base64url (43 characters).
fn well_formed_token(token: &str) -> bool {
    token.strip_prefix("ofg_").is_some_and(|mac| {
        mac.len() == 43
            && mac
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    })
}

pub struct GitProxy {
    inner: Arc<Inner>,
    addr: SocketAddr,
    shutdown: CancellationToken,
}

impl GitProxy {
    pub async fn start(options: GitProxyOptions) -> anyhow::Result<GitProxy> {
        std::fs::create_dir_all(&options.mirror_dir)?;
        let listener = tokio::net::TcpListener::bind((options.host.as_str(), options.port)).await?;
        let addr = listener.local_addr()?;
        let inner = Arc::new(Inner {
            tokens: Mutex::new(HashMap::new()),
            mirrors: Arc::new(Mirrors::new(options.mirror_dir.clone(), options.fresh)),
            public_url: options.public_url.clone(),
            remote: std::sync::OnceLock::new(),
            remote_runs: Mutex::new(HashMap::new()),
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
                tracing::warn!("Git proxy: {error}");
            }
        });
        tracing::info!("Git proxy listening on {addr}");
        Ok(GitProxy {
            inner,
            addr,
            shutdown,
        })
    }

    /// Starts the proxy from the environment, or None when it is off (`GIT_PROXY_PORT=0`, or E2B
    /// without `GIT_PROXY_PUBLIC_URL`).
    pub async fn from_env(
        model_proxy_host: &str,
        reach: Reach<'_>,
    ) -> anyhow::Result<Option<Arc<GitProxy>>> {
        match GitProxyOptions::from_env(model_proxy_host, reach).map_err(anyhow::Error::msg)? {
            Some(options) => Ok(Some(Arc::new(GitProxy::start(options).await?))),
            None => Ok(None),
        }
    }

    /// Where the proxy listens, for tests.
    pub fn local_url(&self) -> String {
        format!("http://127.0.0.1:{}", self.addr.port())
    }

    pub fn mirrors(&self) -> Arc<Mirrors> {
        self.inner.mirrors.clone()
    }

    /// With run host names on: each token works only on its run's sandbox's own name, a server's
    /// run's on its run id (run_hosts.rs). Once only.
    pub fn check_hosts(&self, check: crate::run_hosts::HostCheck) {
        let _ = self.inner.host_check.set(check);
    }

    /// The run's access to one repo, while the run is open.
    pub fn access(&self, token: &str) -> Option<Arc<RepoAccess>> {
        self.inner.tokens.lock().unwrap().get(token).cloned()
    }

    /// Takes servers' runs' tokens too, asking `api` (the deployment's, with the agents service
    /// token) about each run, and every `REMOTE_FRESH` checks again the runs it took, so an
    /// ended run's tokens stop and its push repos go. Once only: later calls change nothing.
    pub fn take_servers_runs(&self, api: Arc<dyn Api>) {
        self.take_servers_runs_for(api, REMOTE_FRESH);
    }

    /// As `take_servers_runs`, keeping each answer for `fresh` (tests).
    pub fn take_servers_runs_for(&self, api: Arc<dyn Api>, fresh: Duration) {
        let remote = Remote {
            api: api.clone(),
            fresh,
        };
        if self.inner.remote.set(remote).is_err() {
            return;
        }
        let inner = self.inner.clone();
        let stop = self.shutdown.clone();
        tokio::spawn(async move {
            let mut every = tokio::time::interval(fresh);
            every.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            every.tick().await;
            loop {
                tokio::select! {
                    _ = stop.cancelled() => return,
                    _ = every.tick() => sweep_remote(&inner, api.as_ref()).await,
                }
            }
        });
    }

    /// Opens a task run's repos: refreshes each mirror from upstream, decides whether its checkout
    /// is sparse, and lets the run's tokens in. The checkouts' paths are relative to the run's
    /// folder. An error says, in plain words, why the run can't work on its repos.
    pub async fn open(
        &self,
        ctx: &RunContext,
        rules: LiveRules,
        callbacks: Arc<dyn Callbacks>,
        api: Arc<dyn Api>,
    ) -> Result<Vec<Checkout>, String> {
        let folder = ctx.folder.clone().unwrap_or_else(|| "/".into());
        let mut checkouts = Vec::new();
        for repo in &ctx.repos {
            let Some(relative) = relative_path(&repo.path, &folder) else {
                self.close(&ctx.run.id);
                return Err(format!(
                    "The repo {} is mounted at {}, outside the run's folder {folder}.",
                    repo.repo, repo.path
                ));
            };
            let mirror = self.inner.mirrors.path(&ctx.workspace.id, &repo.repo);
            let report = BranchReport::new(api.clone());
            let access = Arc::new(RepoAccess {
                run_id: ctx.run.id.clone(),
                workspace_id: ctx.workspace.id.clone(),
                person: ctx.person.name.clone(),
                agent: ctx.run.agent.name.clone(),
                rules: rules.clone(),
                repo: repo.clone(),
                mirror: mirror.clone(),
                asks: Asks::Run(callbacks.clone()),
                api: api.clone(),
                upstream: AsyncMutex::new(None),
                always: AtomicBool::new(false),
                pushing: AsyncMutex::new(()),
                pushed: Mutex::new(None),
                report: report.clone(),
                // A helper's pushes keep to its scope (contracts/agent-swarms.md, "Repos").
                scope: repo_scope(
                    ctx.swarm.as_ref().and_then(|swarm| swarm.scope()),
                    &repo.path,
                ),
            });
            let prepared = async {
                let upstream = access.upstream().await.map_err(|error| {
                    format!(
                        "GitHub access for {} can't be had: {}",
                        repo.repo, error.message
                    )
                })?;
                self.inner
                    .mirrors
                    .ensure(&mirror, &repo.base_branch)
                    .await?;
                self.inner.mirrors.refresh(&mirror, &upstream, true).await?;
                let (files, bytes) = self
                    .inner
                    .mirrors
                    .size_at(&mirror, &repo.base_branch)
                    .await?;
                Ok::<bool, String>(
                    files > crate::git_mirror::SPARSE_FILES
                        || bytes > crate::git_mirror::SPARSE_BYTES,
                )
            }
            .await;
            let sparse = match prepared {
                Ok(sparse) => sparse,
                Err(message) => {
                    self.close(&ctx.run.id);
                    return Err(message);
                }
            };
            self.inner
                .tokens
                .lock()
                .unwrap()
                .insert(repo.git_token.clone(), access);
            checkouts.push(Checkout {
                mount_id: repo.mount_id.clone(),
                relative,
                repo: repo.repo.clone(),
                base_branch: repo.base_branch.clone(),
                branch: repo.branch.clone(),
                branch_made: repo.branch_made,
                report,
                url: match &self.inner.public_url {
                    Some(base) => format!("{base}/{}.git", repo.repo),
                    None => repo.git_proxy_url.clone(),
                },
                token: repo.git_token.clone(),
                author_name: repo.author.name.clone(),
                author_email: repo.author.email.clone(),
                commit_message: if repo.commit_message.trim().is_empty() {
                    format!("Work by {}", repo.author.name)
                } else {
                    repo.commit_message.clone()
                },
                sparse,
                server: None,
            });
        }
        Ok(checkouts)
    }

    /// The run's tokens stop working, and its push repos go.
    pub fn close(&self, run_id: &str) {
        let closed: Vec<Arc<RepoAccess>> = {
            let mut tokens = self.inner.tokens.lock().unwrap();
            let mine: Vec<String> = tokens
                .iter()
                .filter(|(_, access)| access.run_id == run_id)
                .map(|(token, _)| token.clone())
                .collect();
            mine.iter()
                .filter_map(|token| tokens.remove(token))
                .collect()
        };
        let mirrors: Vec<PathBuf> = closed.iter().map(|access| access.mirror.clone()).collect();
        self.inner.mirrors.forget_run(&mirrors, run_id);
    }

    pub fn stop(&self) {
        self.inner.tokens.lock().unwrap().clear();
        self.shutdown.cancel();
    }
}

// --- Servers' runs -----------------------------------------------------------------------------

/// The run id a server's runner sends beside its token: a UUID, nothing else.
fn run_header(headers: &HeaderMap) -> Option<String> {
    let value = headers.get(RUN_HEADER)?.to_str().ok()?.trim();
    uuid::Uuid::parse_str(value)
        .ok()
        .filter(|id| id.hyphenated().to_string() == value.to_ascii_lowercase())
        .map(|_| value.to_ascii_lowercase())
}

/// The rules `git_push` and `git_force_push` as the API says them for a server's run: None follows
/// the default (`git_push` Allowed, `git_force_push` Ask); a value it doesn't know asks.
fn push_rules(git_push: Option<&str>, git_force_push: Option<&str>) -> Rules {
    let parse = |value: Option<&str>| {
        value.map(|value| match value {
            "allowed" => Rule::Allowed,
            "off" => Rule::Off,
            _ => Rule::Ask,
        })
    };
    [(GIT_PUSH, git_push), (GIT_FORCE_PUSH, git_force_push)]
        .into_iter()
        .filter_map(|(key, value)| parse(value).map(|rule| (key, rule)))
        .collect()
}

/// A server's run's access for `token`: what the API said within `REMOTE_FRESH`, else asked
/// again. Ok(None): not a token of that run, or not a run the API lets in. Err: the API can't
/// be asked now.
async fn remote_access(
    inner: &Inner,
    api: &dyn Api,
    run_id: &str,
    token: &str,
) -> Result<Option<Arc<RepoAccess>>, String> {
    let cell = {
        let mut runs = inner.remote_runs.lock().unwrap();
        if runs.len() >= MAX_REMOTE_RUNS && !runs.contains_key(run_id) {
            // Refusals the sweep hasn't forgotten yet go first.
            runs.retain(|_, cell| {
                cell.try_lock()
                    .map(|checked| !checked.tokens.is_empty())
                    .unwrap_or(true)
            });
            if runs.len() >= MAX_REMOTE_RUNS {
                return Err("too many servers' runs are open at once".into());
            }
        }
        runs.entry(run_id.to_string()).or_default().clone()
    };
    let mut checked = cell.lock().await;
    if checked.at.is_none_or(|at| at.elapsed() >= fresh_of(inner)) {
        check_remote(inner, api, run_id, &mut checked).await?;
    }
    if !checked.tokens.iter().any(|known| known == token) {
        return Ok(None);
    }
    Ok(inner.tokens.lock().unwrap().get(token).cloned())
}

/// Asks the API about a server's run, and lets its repos' tokens in (keeping the accesses it
/// had, so `always_allow` and a push under way carry on), or closes it.
async fn check_remote(
    inner: &Inner,
    api: &dyn Api,
    run_id: &str,
    checked: &mut Checked,
) -> Result<(), String> {
    let run = match api.git_remote_run(run_id).await {
        Ok(run) if run.run_id == run_id => run,
        Ok(_) => {
            close_remote(inner, run_id, &[]);
            checked.tokens.clear();
            checked.at = Some(std::time::Instant::now());
            return Ok(());
        }
        Err(error) if matches!(error.status, 400 | 403 | 404 | 409) => {
            close_remote(inner, run_id, &[]);
            checked.tokens.clear();
            checked.at = Some(std::time::Instant::now());
            return Ok(());
        }
        Err(error) => return Err(error.message),
    };
    let namespace = run
        .workspace_id
        .clone()
        .unwrap_or_else(|| format!("runner-{}", run.runner_id));
    let mut tokens = Vec::new();
    for repo in &run.repos {
        let had = inner
            .tokens
            .lock()
            .unwrap()
            .get(&repo.git_token)
            .filter(|access| access.run_id == run_id && access.from_server())
            .cloned();
        if had.is_none() {
            let mirror = inner.mirrors.path(&namespace, &repo.repo);
            inner.mirrors.ensure(&mirror, &repo.base_branch).await?;
            let access = Arc::new(RepoAccess {
                run_id: run_id.to_string(),
                workspace_id: namespace.clone(),
                person: run.person.name.clone(),
                agent: run.agent.name.clone(),
                rules: LiveRules::new(
                    push_rules(run.git_push.as_deref(), run.git_force_push.as_deref()),
                    None,
                ),
                repo: repo.clone(),
                mirror,
                asks: Asks::Api,
                api: api_of(inner),
                upstream: AsyncMutex::new(None),
                always: AtomicBool::new(false),
                pushing: AsyncMutex::new(()),
                pushed: Mutex::new(None),
                report: BranchReport::default(),
                // A server's helper keeps to its scope as this runner's own do
                // (contracts/github.md, "Agents a run starts").
                scope: repo_scope(run.helper_scope.as_ref(), &repo.path),
            });
            inner
                .tokens
                .lock()
                .unwrap()
                .insert(repo.git_token.clone(), access);
        }
        tokens.push(repo.git_token.clone());
    }
    close_remote(inner, run_id, &tokens);
    checked.tokens = tokens;
    checked.at = Some(std::time::Instant::now());
    Ok(())
}

fn api_of(inner: &Inner) -> Arc<dyn Api> {
    inner
        .remote
        .get()
        .map(|remote| remote.api.clone())
        .expect("servers' runs are taken with an API")
}

fn fresh_of(inner: &Inner) -> Duration {
    inner
        .remote
        .get()
        .map(|remote| remote.fresh)
        .unwrap_or(REMOTE_FRESH)
}

/// A server's run's tokens stop working, but those in `keep`, and its push repos go with them.
fn close_remote(inner: &Inner, run_id: &str, keep: &[String]) {
    let closed: Vec<Arc<RepoAccess>> = {
        let mut tokens = inner.tokens.lock().unwrap();
        let gone: Vec<String> = tokens
            .iter()
            .filter(|(token, access)| {
                access.run_id == run_id && access.from_server() && !keep.contains(token)
            })
            .map(|(token, _)| token.clone())
            .collect();
        gone.iter()
            .filter_map(|token| tokens.remove(token))
            .collect()
    };
    if !closed.is_empty() {
        let mirrors: Vec<PathBuf> = closed.iter().map(|access| access.mirror.clone()).collect();
        inner.mirrors.forget_run(&mirrors, run_id);
    }
}

/// Checks again the servers' runs it took whose answer is older than its freshness, and forgets
/// refusals after `REMOTE_FORGET`.
async fn sweep_remote(inner: &Inner, api: &dyn Api) {
    let runs: Vec<(String, Arc<AsyncMutex<Checked>>)> = inner
        .remote_runs
        .lock()
        .unwrap()
        .iter()
        .map(|(id, cell)| (id.clone(), cell.clone()))
        .collect();
    for (run_id, cell) in runs {
        let Ok(mut checked) = cell.try_lock() else {
            continue;
        };
        let age = checked.at.map(|at| at.elapsed());
        if checked.tokens.is_empty() {
            if age.is_none_or(|age| age >= REMOTE_FORGET) {
                drop(checked);
                inner.remote_runs.lock().unwrap().remove(&run_id);
            }
            continue;
        }
        if age.is_some_and(|age| age >= fresh_of(inner))
            && let Err(message) = check_remote(inner, api, &run_id, &mut checked).await
        {
            tracing::warn!("Git proxy: run {run_id} couldn't be checked again: {message}");
        }
    }
}

/// A helper's scope in one of its repos (contracts/agent-swarms.md, "Repos"): its `write` paths
/// inside the repo's folder, as paths in the repo. None: the whole repo, for a run that isn't a
/// helper and for a helper whose `write` holds the repo's folder. Empty: nothing in the repo. The
/// same for this runner's own runs (the context's `swarm`) and a server's (the API's
/// `helperScope`), by the rule the API keeps too (`repo_scope.rs`).
pub fn repo_scope(
    scope: Option<&crate::protocol::HelperScope>,
    repo_path: &str,
) -> Option<Vec<String>> {
    crate::repo_scope::in_repo(&scope?.write, repo_path)
}

/// Why a helper's push is refused (contracts/agent-swarms.md, "Repos"): its commits change files
/// outside its scope in the repo, named. Paths compare as the workspace compares names, by the
/// rule the API keeps too (`repo_scope.rs`).
pub fn outside_scope(files: &[String], scope: &[String]) -> Option<String> {
    let mut outside = crate::repo_scope::outside(files, scope);
    if outside.is_empty() {
        return None;
    }
    outside.sort();
    outside.dedup();
    let shown: Vec<&str> = outside.iter().take(5).copied().collect();
    let more = match outside.len() - shown.len() {
        0 => String::new(),
        n => format!(" and {n} more"),
    };
    let allowed = if scope.is_empty() {
        "nothing in this repo".to_string()
    } else {
        scope.join(", ")
    };
    Some(format!(
        "it changes files outside this helper's scope: {}{more} (it may change only {allowed}). Say what else needs changing in your summary",
        shown.join(", ")
    ))
}

/// Why a helper's push whose files git can't list is refused.
const PUSHED_FILES_UNREADABLE: &str =
    "the files it changes can't be read, so it can't be checked against this helper's scope";

/// The files the push's own commits change: those reachable from `new` and from neither the
/// branch's old tip nor its base branch's (merges of either bring in none). A merge commit among
/// them counts with what it changes itself: the files where it differs from git's own merge of its
/// two parents (a remerge diff), so a file rewritten inside a merge, or kept as it was where one
/// side changed it, is checked like any commit's. Err says why it can't be checked, which refuses
/// the push: git can't say, or a merge of more than two branches, which git can't merge again.
async fn pushed_files(repo: &Path, new: &str, not: &[String]) -> Result<Vec<String>, String> {
    let exclude: Vec<String> = not.iter().map(|sha| format!("^{sha}")).collect();
    // Its merge commits, each with its parents. Without any, plain logs list every file, on any git.
    let merges = git_stdout(repo, &["rev-list", "--merges", "--parents", new], &exclude)
        .await
        .ok_or(PUSHED_FILES_UNREADABLE)?;
    let merges = String::from_utf8_lossy(&merges);
    let merges: Vec<&str> = merges.lines().filter(|line| !line.is_empty()).collect();
    if merges
        .iter()
        .any(|line| line.split_whitespace().count() > 3)
    {
        return Err("it holds a merge of more than two branches, which can't be checked against this helper's scope. Merge one branch at a time".into());
    }
    let diffs = if merges.is_empty() {
        "--no-merges"
    } else {
        "--diff-merges=remerge"
    };
    let out = git_stdout(
        repo,
        &[
            "log",
            diffs,
            "--no-renames",
            "--name-only",
            "--format=",
            "-z",
            new,
        ],
        &exclude,
    )
    .await
    .ok_or(if merges.is_empty() {
        PUSHED_FILES_UNREADABLE
    } else {
        // Remerge diffs need git 2.36 or later.
        "its merge commits can't be read, so they can't be checked against this helper's scope. Rebase it onto its base instead of merging"
    })?;
    // Names exactly as git keeps them (`-z` quotes nothing and adds no separator): never trimmed,
    // since a folder named " src" is not `src`.
    let mut files: Vec<String> = String::from_utf8_lossy(&out)
        .split('\0')
        .filter(|name| !name.is_empty())
        .map(str::to_string)
        .collect();
    files.sort();
    files.dedup();
    Ok(files)
}

/// What `git -C <repo> <args> <more>` prints, or None when it fails or takes over two minutes.
async fn git_stdout(repo: &Path, args: &[&str], more: &[String]) -> Option<Vec<u8>> {
    let mut cmd = tokio::process::Command::new("git");
    cmd.arg("-C")
        .arg(repo)
        .args(args)
        .args(more)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let out = tokio::time::timeout(Duration::from_secs(120), cmd.output())
        .await
        .ok()?
        .ok()?;
    out.status.success().then_some(out.stdout)
}

/// `path` relative to `folder`, comparing names as the workspace compares them
/// (`repo_scope::name_key`); "" when they are the same; None when `path` isn't inside it. Cut at
/// whole names, never at the folder's length in bytes: case can change a name's length (the Kelvin
/// sign is three bytes, k one).
pub fn relative_path(path: &str, folder: &str) -> Option<String> {
    let mut names = path.trim_end_matches('/').split('/');
    for name in folder.trim_end_matches('/').split('/') {
        let other = names.next()?;
        if other != name && crate::repo_scope::name_key(other) != crate::repo_scope::name_key(name)
        {
            return None;
        }
    }
    Some(names.collect::<Vec<_>>().join("/"))
}

// --- HTTP --------------------------------------------------------------------------------------

/// What a request asks for.
#[derive(Debug, PartialEq, Eq)]
enum Route {
    InfoRefs,
    UploadPack,
    ReceivePack,
}

/// `/<owner>/<name>.git/<what>`: the repo and the route, or None.
fn parse_path(path: &str) -> Option<(String, Route)> {
    let rest = path.strip_prefix('/')?;
    let (repo, what) = rest.split_once(".git/")?;
    let (owner, name) = repo.split_once('/')?;
    if owner.is_empty() || name.is_empty() || name.contains('/') {
        return None;
    }
    let route = match what {
        "info/refs" => Route::InfoRefs,
        "git-upload-pack" => Route::UploadPack,
        "git-receive-pack" => Route::ReceivePack,
        _ => return None,
    };
    Some((format!("{owner}/{name}"), route))
}

fn plain(status: StatusCode, message: &str) -> Response {
    let mut response = (status, format!("{message}\n")).into_response();
    response.headers_mut().insert(
        "content-type",
        HeaderValue::from_static("text/plain; charset=utf-8"),
    );
    response
}

fn bearer(headers: &HeaderMap) -> Option<String> {
    let value = headers.get("authorization")?.to_str().ok()?;
    let (scheme, token) = value.split_once(' ')?;
    scheme
        .eq_ignore_ascii_case("bearer")
        .then(|| token.trim().to_string())
}

fn service(query: Option<&str>) -> Option<&str> {
    query?
        .split('&')
        .find_map(|pair| pair.strip_prefix("service="))
}

async fn handle(State(inner): State<Arc<Inner>>, request: Request) -> Response {
    let Some((repo, route)) = parse_path(request.uri().path()) else {
        return plain(StatusCode::NOT_FOUND, "Not found.");
    };
    let token = bearer(request.headers());
    let found = token
        .as_ref()
        .and_then(|token| inner.tokens.lock().unwrap().get(token).cloned());
    let access = match (found, inner.remote.get(), &token) {
        (Some(access), _, _) if !access.from_server() => Some(access),
        // A server's run: a well-formed token and its run's id, checked with the API at most every
        // REMOTE_FRESH. Nothing malformed reaches the API or is kept.
        (found, Some(remote), Some(token)) if well_formed_token(token) => {
            let api = &remote.api;
            let run_id = found
                .map(|access| access.run_id.clone())
                .or_else(|| run_header(request.headers()));
            match run_id {
                None => None,
                Some(run_id) => match remote_access(&inner, api.as_ref(), &run_id, token).await {
                    Ok(access) => access,
                    Err(message) => {
                        tracing::warn!("Git proxy: run {run_id} can't be checked: {message}");
                        return plain(
                            StatusCode::SERVICE_UNAVAILABLE,
                            "Otterflo can't check this run's token right now. Try again in a minute.",
                        );
                    }
                },
            }
        }
        _ => None,
    };
    let Some(access) = access.filter(|access| access.repo.repo.eq_ignore_ascii_case(&repo)) else {
        return plain(
            StatusCode::UNAUTHORIZED,
            "Otterflo: this run's token for the repo is missing or no longer works.",
        );
    };
    // On its sandbox's own name only (run_hosts.rs): a server's run's is its run id.
    if let Some(check) = inner.host_check.get() {
        let reached = if access.from_server() {
            check.check_label(&access.run_id, request.headers())
        } else {
            check.check(&access.run_id, request.headers())
        };
        if let Err(message) = reached {
            return plain(StatusCode::FORBIDDEN, &format!("Otterflo: {message}"));
        }
    }
    let query = request.uri().query().map(str::to_string);
    match (request.method().clone(), route, service(query.as_deref())) {
        (Method::GET, Route::InfoRefs, Some("git-upload-pack")) => {
            fetch(&inner, &access, request, "info/refs", query).await
        }
        (Method::POST, Route::UploadPack, _) => {
            fetch(&inner, &access, request, "git-upload-pack", query).await
        }
        (Method::GET, Route::InfoRefs, Some("git-receive-pack")) => {
            advertise_push(&inner, &access, request, query).await
        }
        (Method::POST, Route::ReceivePack, _) => push(inner.clone(), access, request).await,
        _ => plain(StatusCode::NOT_FOUND, "Not found."),
    }
}

/// A fetch: the mirror, refreshed from upstream at most every few seconds, through http-backend.
async fn fetch(
    inner: &Inner,
    access: &RepoAccess,
    request: Request,
    what: &str,
    query: Option<String>,
) -> Response {
    let refreshed = match access.upstream().await {
        Ok(upstream) => {
            inner
                .mirrors
                .refresh(&access.mirror, &upstream, false)
                .await
        }
        Err(error) => Err(error.message),
    };
    if let Err(message) = refreshed {
        // A mirror that has the repo serves what it has; one that never fetched can't.
        if inner
            .mirrors
            .tip(&access.mirror, &access.repo.base_branch)
            .await
            .is_none()
        {
            return plain(StatusCode::BAD_GATEWAY, &format!("Otterflo: {message}"));
        }
        tracing::warn!(
            "Run {}: serving {} from its mirror as it is: {message}",
            access.run_id,
            access.repo.repo
        );
    }
    http_backend(
        inner.mirrors.root(),
        &access.mirror,
        request,
        what,
        query,
        MAX_FETCH_REQUEST_BYTES,
    )
    .await
}

/// The refs a push starts from: the run's push repo, with the branch where the mirror has it.
async fn advertise_push(
    inner: &Inner,
    access: &RepoAccess,
    request: Request,
    query: Option<String>,
) -> Response {
    match access.rules.check(|rules| push_rule(rules, false)).await {
        Live::WaitsForPlan => {
            return plain(
                StatusCode::FORBIDDEN,
                &format!("Otterflo: {PUSH_WAITS_FOR_PLAN}."),
            );
        }
        Live::Rule(Rule::Off) => {
            return plain(
                StatusCode::FORBIDDEN,
                "Otterflo: pushing to GitHub is turned off for this run.",
            );
        }
        Live::Rule(_) => {}
    }
    let prepared = async {
        let upstream = access.upstream().await.map_err(|error| error.message)?;
        inner
            .mirrors
            .refresh(&access.mirror, &upstream, false)
            .await?;
        let push_repo = inner
            .mirrors
            .push_repo(&access.mirror, &access.run_id)
            .await?;
        let tip = inner.mirrors.tip(&access.mirror, &access.repo.branch).await;
        inner
            .mirrors
            .set_branch(&push_repo, &access.repo.branch, tip.as_deref())
            .await?;
        Ok::<PathBuf, String>(push_repo)
    }
    .await;
    match prepared {
        Ok(push_repo) => {
            http_backend(
                inner.mirrors.root(),
                &push_repo,
                request,
                "info/refs",
                query,
                0,
            )
            .await
        }
        Err(message) => plain(StatusCode::BAD_GATEWAY, &format!("Otterflo: {message}")),
    }
}

/// Runs `git http-backend` for `repo` (a bare repo), passing the request and streaming its answer.
async fn http_backend(
    home: &Path,
    repo: &Path,
    request: Request,
    what: &str,
    query: Option<String>,
    max_body: usize,
) -> Response {
    let (Some(root), Some(name)) = (repo.parent(), repo.file_name()) else {
        return plain(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Otterflo: the repo has no place on disk.",
        );
    };
    let (parts, body) = request.into_parts();
    let body = if max_body == 0 {
        Bytes::new()
    } else {
        match axum::body::to_bytes(body, max_body).await {
            Ok(bytes) => bytes,
            Err(_) => {
                return plain(
                    StatusCode::PAYLOAD_TOO_LARGE,
                    "Otterflo: the request is too large.",
                );
            }
        }
    };
    let header = |name: &str| {
        parts
            .headers
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string)
    };
    let mut command = tokio::process::Command::new("git");
    command
        .arg("http-backend")
        .env_clear()
        .env(
            "PATH",
            std::env::var("PATH").unwrap_or_else(|_| "/usr/bin:/bin".into()),
        )
        .envs(crate::git_mirror::git_env(home, None))
        .env("GIT_PROJECT_ROOT", root)
        .env("GIT_HTTP_EXPORT_ALL", "1")
        .env("PATH_INFO", format!("/{}/{what}", name.to_string_lossy()))
        .env("REQUEST_METHOD", parts.method.as_str())
        .env("QUERY_STRING", query.unwrap_or_default())
        .env("REMOTE_USER", "otterflo-run")
        .env("REMOTE_ADDR", "127.0.0.1")
        .env("CONTENT_LENGTH", body.len().to_string())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if let Some(value) = header("content-type") {
        command.env("CONTENT_TYPE", value);
    }
    if let Some(value) = header("content-encoding") {
        command.env("HTTP_CONTENT_ENCODING", value);
    }
    if let Some(value) = header("git-protocol") {
        command.env("GIT_PROTOCOL", value);
    }
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => {
            return plain(
                StatusCode::INTERNAL_SERVER_ERROR,
                &format!("Otterflo: git can't run on the runner ({error})."),
            );
        }
    };
    let mut stdin = child.stdin.take().expect("piped");
    tokio::spawn(async move {
        let _ = stdin.write_all(&body).await;
    });
    let mut stdout = BufReader::new(child.stdout.take().expect("piped"));
    let stderr = child.stderr.take().expect("piped");
    // The CGI header lines, up to a blank line.
    let mut status = StatusCode::OK;
    let mut headers = HeaderMap::new();
    loop {
        let mut line = String::new();
        match stdout.read_line(&mut line).await {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        if let Some((key, value)) = line.split_once(':') {
            let value = value.trim();
            if key.eq_ignore_ascii_case("status") {
                status = value
                    .split_whitespace()
                    .next()
                    .and_then(|code| code.parse::<u16>().ok())
                    .and_then(|code| StatusCode::from_u16(code).ok())
                    .unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
            } else if let (Ok(name), Ok(value)) = (
                axum::http::HeaderName::try_from(key.trim()),
                HeaderValue::from_str(value),
            ) {
                headers.insert(name, value);
            }
        }
    }
    tokio::spawn(async move {
        let mut text = String::new();
        let _ = BufReader::new(stderr).read_to_string(&mut text).await;
        if !text.trim().is_empty() {
            tracing::debug!(
                "git http-backend: {}",
                crate::git_mirror::redact(text.trim())
            );
        }
        let _ = child.wait().await;
    });
    let stream = tokio_util::io::ReaderStream::new(stdout);
    let mut response = Response::new(Body::from_stream(stream));
    *response.status_mut() = status;
    *response.headers_mut() = headers;
    response
        .headers_mut()
        .insert("cache-control", HeaderValue::from_static("no-cache"));
    response
}

// --- pushes ------------------------------------------------------------------------------------

/// One update in a push.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RefUpdate {
    pub old: String,
    pub new: String,
    pub name: String,
}

/// The commands of a push: its updates, its capabilities, and where its pack begins.
#[derive(Debug, PartialEq, Eq)]
pub struct PushCommands {
    pub updates: Vec<RefUpdate>,
    pub capabilities: Vec<String>,
    /// Bytes up to and including the flush after the commands (and push options, if any).
    pub consumed: usize,
    /// The push options section, as sent (pkt-lines and its flush), when there is one.
    pub options: Vec<u8>,
}

fn pkt_len(bytes: &[u8]) -> Result<usize, String> {
    let text = std::str::from_utf8(bytes).map_err(|_| "a malformed push".to_string())?;
    usize::from_str_radix(text, 16).map_err(|_| "a malformed push".to_string())
}

/// Reads a push's commands from the start of its body. None while more bytes are needed.
pub fn parse_commands(buf: &[u8]) -> Result<Option<PushCommands>, String> {
    let mut at = 0;
    let mut updates = Vec::new();
    let mut capabilities = Vec::new();
    loop {
        if buf.len() < at + 4 {
            return Ok(None);
        }
        let len = pkt_len(&buf[at..at + 4])?;
        if len == 0 {
            at += 4;
            break;
        }
        if !(4..=65520).contains(&len) {
            return Err("a malformed push".into());
        }
        if buf.len() < at + len {
            return Ok(None);
        }
        let mut line = &buf[at + 4..at + len];
        at += len;
        if let Some(stripped) = line.strip_suffix(b"\n") {
            line = stripped;
        }
        let (command, caps) = match line.iter().position(|b| *b == 0) {
            Some(nul) => (&line[..nul], Some(&line[nul + 1..])),
            None => (line, None),
        };
        if let Some(caps) = caps {
            capabilities = String::from_utf8_lossy(caps)
                .split_whitespace()
                .map(str::to_string)
                .collect();
        }
        let text = String::from_utf8_lossy(command);
        if text.starts_with("shallow ") || text.starts_with("push-cert") {
            return Err("this kind of push".into());
        }
        let mut fields = text.splitn(3, ' ');
        let (Some(old), Some(new), Some(name)) = (fields.next(), fields.next(), fields.next())
        else {
            return Err("a malformed push".into());
        };
        updates.push(RefUpdate {
            old: old.to_string(),
            new: new.to_string(),
            name: name.to_string(),
        });
    }
    let mut options = Vec::new();
    if capabilities.iter().any(|cap| cap == "push-options") {
        let start = at;
        loop {
            if buf.len() < at + 4 {
                return Ok(None);
            }
            let len = pkt_len(&buf[at..at + 4])?;
            if len == 0 {
                at += 4;
                break;
            }
            if buf.len() < at + len {
                return Ok(None);
            }
            at += len;
        }
        options = buf[start..at].to_vec();
    }
    Ok(Some(PushCommands {
        updates,
        capabilities,
        consumed: at,
        options,
    }))
}

/// A pkt-line holding `data`.
pub fn pkt(data: &[u8]) -> Vec<u8> {
    let mut out = format!("{:04x}", data.len() + 4).into_bytes();
    out.extend_from_slice(data);
    out
}

/// `data` on a side-band channel (1: data, 2: progress), in packets git accepts.
pub fn sideband(band: u8, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    for chunk in data.chunks(65515) {
        let mut packet = vec![band];
        packet.extend_from_slice(chunk);
        out.extend(pkt(&packet));
    }
    out
}

/// The commands again, as receive-pack gets them: without side-band, so its report is plain.
fn reencode(commands: &PushCommands) -> Vec<u8> {
    let caps: Vec<&str> = commands
        .capabilities
        .iter()
        .map(String::as_str)
        .filter(|cap| *cap != "side-band-64k" && *cap != "side-band")
        .collect();
    let mut out = Vec::new();
    for (i, update) in commands.updates.iter().enumerate() {
        let mut line = format!("{} {} {}", update.old, update.new, update.name).into_bytes();
        if i == 0 {
            line.push(0);
            line.extend_from_slice(caps.join(" ").as_bytes());
        }
        line.push(b'\n');
        out.extend(pkt(&line));
    }
    out.extend_from_slice(b"0000");
    out.extend_from_slice(&commands.options);
    out
}

/// Why a push's commands can't go on, for the run's branch `branch`, or None.
pub fn refused_update(updates: &[RefUpdate], branch: &str) -> Option<String> {
    let only = format!("pushes go to {branch} only");
    if updates.len() != 1 {
        return Some(format!("one branch at a time: {only}"));
    }
    let update = &updates[0];
    if update.name != format!("refs/heads/{branch}") {
        return Some(only);
    }
    if update.new == ZERO {
        return Some("this run can't delete its branch".into());
    }
    if update.new.len() != 40 || !update.new.chars().all(|c| c.is_ascii_hexdigit()) {
        return Some("a malformed push".into());
    }
    None
}

/// What a push's answer says: the report-status lines git reads, and progress for people.
struct Answer {
    sideband: bool,
    tx: futures::channel::mpsc::UnboundedSender<Result<Bytes, std::io::Error>>,
}

impl Answer {
    fn progress(&self, text: &str) {
        if self.sideband {
            let _ = self.tx.unbounded_send(Ok(Bytes::from(sideband(
                2,
                format!("Otterflo: {text}\n").as_bytes(),
            ))));
        }
    }

    /// The report: `unpack ok`, then `ok <ref>` or `ng <ref> <reason>`, and the end.
    fn report(self, name: &str, refused: Option<&str>) {
        let mut report = pkt(b"unpack ok\n");
        match refused {
            None => report.extend(pkt(format!("ok {name}\n").as_bytes())),
            Some(reason) => {
                let reason: String = reason
                    .replace(['\n', '\r'], " ")
                    .chars()
                    .take(500)
                    .collect();
                report.extend(pkt(format!("ng {name} {reason}\n").as_bytes()));
            }
        }
        report.extend_from_slice(b"0000");
        let body = if self.sideband {
            let mut out = sideband(1, &report);
            out.extend_from_slice(b"0000");
            out
        } else {
            report
        };
        let _ = self.tx.unbounded_send(Ok(Bytes::from(body)));
    }

    /// Passes receive-pack's own report on as it came, for a push that failed there.
    fn raw(self, report: &[u8]) {
        let body = if self.sideband {
            let mut out = sideband(1, report);
            out.extend_from_slice(b"0000");
            out
        } else {
            report.to_vec()
        };
        let _ = self.tx.unbounded_send(Ok(Bytes::from(body)));
    }
}

fn push_response(sideband: bool) -> (Answer, Response) {
    let (tx, rx) = futures::channel::mpsc::unbounded();
    let mut response = Response::new(Body::from_stream(rx));
    response.headers_mut().insert(
        "content-type",
        HeaderValue::from_static("application/x-git-receive-pack-result"),
    );
    response
        .headers_mut()
        .insert("cache-control", HeaderValue::from_static("no-cache"));
    (Answer { sideband, tx }, response)
}

/// A push: the run's branch only, received into the run's push repo, then the rule `git_push`,
/// then upstream, then the mirror.
async fn push(inner: Arc<Inner>, access: Arc<RepoAccess>, request: Request) -> Response {
    if request.headers().contains_key("content-encoding") {
        return plain(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Otterflo: send the push without compression.",
        );
    }
    let mut stream = request.into_body().into_data_stream();
    let mut buf: Vec<u8> = Vec::new();
    let commands = loop {
        match parse_commands(&buf) {
            Ok(Some(commands)) => break commands,
            Ok(None) => {}
            Err(problem) => {
                return plain(
                    StatusCode::BAD_REQUEST,
                    &format!("Otterflo can't take {problem}."),
                );
            }
        }
        match stream.next().await {
            Some(Ok(chunk)) => {
                buf.extend_from_slice(&chunk);
                if buf.len() > 1024 * 1024 && matches!(parse_commands(&buf), Ok(None)) {
                    return plain(
                        StatusCode::BAD_REQUEST,
                        "Otterflo can't take a malformed push.",
                    );
                }
            }
            _ => {
                return plain(
                    StatusCode::BAD_REQUEST,
                    "Otterflo can't take a malformed push.",
                );
            }
        }
    };
    let wants_sideband = commands
        .capabilities
        .iter()
        .any(|cap| cap == "side-band-64k");
    let (answer, response) = push_response(wants_sideband);
    let name = commands
        .updates
        .first()
        .map(|update| update.name.clone())
        .unwrap_or_else(|| format!("refs/heads/{}", access.repo.branch));
    if let Some(reason) = refused_update(&commands.updates, &access.repo.branch) {
        answer.progress(&format!("this run pushes to {} only.", access.repo.branch));
        answer.report(&name, Some(&reason));
        return response;
    }
    let refused = match access.rules.check(|rules| push_rule(rules, false)).await {
        Live::WaitsForPlan => Some(PUSH_WAITS_FOR_PLAN),
        Live::Rule(Rule::Off) => Some("pushing to GitHub is turned off for this run"),
        Live::Rule(_) => None,
    };
    if let Some(reason) = refused {
        answer.report(&name, Some(reason));
        return response;
    }
    let update = commands.updates[0].clone();
    let rest = buf.split_off(commands.consumed);
    tokio::spawn(async move {
        let outcome =
            receive_and_push(&inner, &access, &commands, rest, stream, &update, &answer).await;
        match outcome {
            Pushed::Done => answer.report(&update.name, None),
            Pushed::Refused(reason) => answer.report(&update.name, Some(&reason)),
            Pushed::Report(report) => answer.raw(&report),
        }
    });
    response
}

enum Pushed {
    Done,
    Refused(String),
    /// receive-pack refused it: its own report.
    Report(Vec<u8>),
}

async fn receive_and_push(
    inner: &Inner,
    access: &RepoAccess,
    commands: &PushCommands,
    rest: Vec<u8>,
    mut stream: axum::body::BodyDataStream,
    update: &RefUpdate,
    answer: &Answer,
) -> Pushed {
    let _one = access.pushing.lock().await;
    let push_repo = match inner
        .mirrors
        .push_repo(&access.mirror, &access.run_id)
        .await
    {
        Ok(path) => path,
        Err(message) => return Pushed::Refused(message),
    };
    // 1. Receive the pack into the run's push repo.
    let mut child = match tokio::process::Command::new("git")
        .args(["receive-pack", "--stateless-rpc", "."])
        .current_dir(&push_repo)
        .env_clear()
        .env(
            "PATH",
            std::env::var("PATH").unwrap_or_else(|_| "/usr/bin:/bin".into()),
        )
        .envs(crate::git_mirror::git_env(inner.mirrors.root(), None))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
    {
        Ok(child) => child,
        Err(error) => return Pushed::Refused(format!("git can't run on the runner ({error})")),
    };
    let mut stdin = child.stdin.take().expect("piped");
    let mut stdout = child.stdout.take().expect("piped");
    let reading = tokio::spawn(async move {
        let mut out = Vec::new();
        let _ = stdout.read_to_end(&mut out).await;
        out
    });
    let mut sent = commands.consumed + rest.len();
    let mut too_large = false;
    if stdin.write_all(&reencode(commands)).await.is_ok() && stdin.write_all(&rest).await.is_ok() {
        while let Some(chunk) = stream.next().await {
            let Ok(chunk) = chunk else { break };
            sent += chunk.len();
            if sent > MAX_PUSH_BYTES {
                too_large = true;
                break;
            }
            if stdin.write_all(&chunk).await.is_err() {
                break;
            }
        }
    }
    drop(stdin);
    if too_large {
        let _ = child.kill().await;
        return Pushed::Refused(format!(
            "a push holds at most {} MiB",
            MAX_PUSH_BYTES / 1024 / 1024
        ));
    }
    let _ = child.wait().await;
    let report = reading.await.unwrap_or_default();
    if !report_ok(&report, &update.name) {
        return Pushed::Report(report);
    }

    // 2. What the push holds, for the person.
    let mirrors = &inner.mirrors;
    let base = mirrors.tip(&access.mirror, &access.repo.base_branch).await;
    let old = (update.old != ZERO).then(|| update.old.clone());
    let not = old.clone().or(base.clone());
    let exclude = not.as_ref().map(|sha| format!("^{sha}"));
    let mut range = vec![update.new.as_str()];
    if let Some(exclude) = &exclude {
        range.push(exclude.as_str());
    }
    let (count, commits) = mirrors.commits(&push_repo, &range).await;
    // A new branch counts from where it left its base, as its pull request will.
    let stats = mirrors
        .diff_stats(&push_repo, not.as_deref(), &update.new, old.is_none())
        .await;
    let forced = match &old {
        Some(old) => !mirrors.is_ancestor(&push_repo, old, &update.new).await,
        None => false,
    };

    // On a person's cloud machine, a push that adds token-shaped text never leaves it
    // (contracts/agent-runs.md, "Hardening").
    if let Some(refused) = crate::machines::push_refusal(&access.run_id, &push_repo, &range).await {
        return Pushed::Refused(refused);
    }
    // A helper's push changes only its scope's paths in the repo, before anything leaves
    // (contracts/agent-swarms.md, "Repos"). The files it checked go with a server's card, for the
    // API's own check of the same scope (contracts/github.md, "Agents a run starts").
    let mut checked: Option<Vec<String>> = None;
    if let Some(scope) = &access.scope {
        let not: Vec<String> = old.iter().chain(base.iter()).cloned().collect();
        let files = pushed_files(&push_repo, &update.new, &not).await;
        let refused = match &files {
            Ok(files) => outside_scope(files, scope),
            Err(reason) => Some(reason.clone()),
        };
        if let Some(reason) = refused {
            let _ = mirrors
                .set_branch(&push_repo, &access.repo.branch, old.as_deref())
                .await;
            return Pushed::Refused(reason);
        }
        checked = files.ok();
    }

    // 3. The rule git_push (with git_force_push for a rewrite): Allowed goes on, Ask makes a card
    // and waits. A refused push leaves the push repo's branch where it was, for the next try.
    let refused = match gate(
        access,
        answer,
        count,
        &commits,
        &stats,
        forced,
        checked.as_deref(),
    )
    .await
    {
        Some(refused) => Some(refused),
        None => {
            // 4. Upstream, with a lease on what the branch was there.
            answer.progress(&format!("pushing to {} on GitHub…", access.repo.branch));
            match access.upstream().await {
                Err(error) => Some(format!("GitHub access can't be had: {}", error.message)),
                Ok(upstream) => mirrors
                    .push_upstream(
                        &push_repo,
                        &upstream,
                        &access.repo.branch,
                        &update.new,
                        old.as_deref(),
                    )
                    .await
                    .err(),
            }
        }
    };
    if let Some(reason) = refused {
        let _ = mirrors
            .set_branch(&push_repo, &access.repo.branch, old.as_deref())
            .await;
        return Pushed::Refused(reason);
    }
    if let Err(message) = mirrors
        .take_branch(&access.mirror, &push_repo, &access.repo.branch)
        .await
    {
        tracing::warn!(
            "Run {}: the mirror didn't take the pushed branch: {message}",
            access.run_id
        );
    }
    *access.pushed.lock().unwrap() = Some(update.new.clone());
    // A conversation's branch the run hadn't made before: this push made it on GitHub, from a
    // local branch or a detached HEAD alike, so the API hears of it once (contracts/github.md,
    // "Checkouts").
    if !access.repo.branch_made {
        access
            .report
            .send(&access.run_id, &access.repo.mount_id, &access.repo.branch)
            .await;
    }
    let body = json!({
        "mountId": access.repo.mount_id,
        "branch": access.repo.branch,
        "before": update.old,
        "after": update.new,
        "commits": count,
        "forced": forced,
    });
    if let Err(error) = access.api.git_pushed(&access.run_id, &body).await {
        tracing::warn!(
            "Run {}: the API didn't hear of the push: {}",
            access.run_id,
            error.message
        );
    }
    Pushed::Done
}

/// Whether receive-pack took the pack and the update.
fn report_ok(report: &[u8], name: &str) -> bool {
    let text = String::from_utf8_lossy(report);
    text.contains("unpack ok")
        && text.contains(&format!("ok {name}"))
        && !text.contains(&format!("ng {name}"))
}

/// The rule `git_push`, with the person's answer when it asks. Some(reason): refused. `checked`:
/// a helper's push's own files, as the scope check read them, which a server's card carries.
/// A push that rewrites the branch (`forced`) follows the stricter of `git_push` and
/// `git_force_push`: an earlier Always allow doesn't cover it, and Always allow on its own card
/// counts as Allow once.
async fn gate(
    access: &RepoAccess,
    answer: &Answer,
    count: u64,
    commits: &[(String, String)],
    stats: &crate::git_mirror::DiffStats,
    forced: bool,
    checked: Option<&[String]>,
) -> Option<String> {
    let rule = match access.rules.check(|rules| push_rule(rules, forced)).await {
        Live::WaitsForPlan => return Some(PUSH_WAITS_FOR_PLAN.into()),
        Live::Rule(rule) => rule,
    };
    match rule {
        Rule::Off if forced => {
            return Some("rewriting a pushed branch is turned off for this run".into());
        }
        Rule::Off => return Some("pushing to GitHub is turned off for this run".into()),
        Rule::Allowed => return None,
        Rule::Ask if !forced && access.always.load(Ordering::SeqCst) => return None,
        Rule::Ask => {}
    }
    let commits_word = if count == 1 { "commit" } else { "commits" };
    let request = ApprovalRequest {
        tool: GIT_PUSH.into(),
        title: crate::text::truncate(
            &format!("Push {count} {commits_word} to {}", access.repo.branch),
            80,
        ),
        details: crate::text::truncate(
            &format!(
                "{} wants to push {count} {commits_word} to {} on GitHub, on the branch {}{}.",
                access.agent,
                access.repo.repo,
                access.repo.branch,
                if forced { ", rewriting it" } else { "" }
            ),
            240,
        ),
        input: json!({
            "repo": access.repo.repo,
            "branch": access.repo.branch,
            "baseBranch": access.repo.base_branch,
            "commits": commits.iter().map(|(sha, subject)| json!({ "sha": sha, "subject": subject })).collect::<Vec<_>>(),
            "commitCount": count,
            "files": stats.files.iter().map(|file| file.path.as_str()).collect::<Vec<_>>(),
            "fileCount": stats.count,
            "fileChanges": stats.files,
            "additions": stats.additions,
            "deletions": stats.deletions,
            "forced": forced,
        }),
    };
    answer.progress(&format!(
        "waiting for {} to approve this push…",
        access.person
    ));
    let waiting = {
        let progress = answer.tx.clone();
        let sideband_on = answer.sideband;
        let person = access.person.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(WAITING_EVERY).await;
                if !sideband_on {
                    continue;
                }
                let line = sideband(
                    2,
                    format!("Otterflo: still waiting for {person} to approve this push…\n")
                        .as_bytes(),
                );
                if progress.unbounded_send(Ok(Bytes::from(line))).is_err() {
                    break;
                }
            }
        })
    };
    let decision = match &access.asks {
        Asks::Run(callbacks) => callbacks.request_approval(request).await,
        // A server's run: the API's card, held until its person answers.
        Asks::Api => match access
            .api
            .git_push_approval(&access.run_id, &request, checked)
            .await
        {
            // Otterflo refused it itself, asking nobody (a helper's push outside its scope): its
            // own words, never a person's no (contracts/github.md, "Agents a run starts").
            Ok(answer) if answer.refused.is_some() => {
                waiting.abort();
                return Some(
                    answer
                        .decision
                        .message
                        .filter(|message| !message.trim().is_empty())
                        .map(|message| message.trim().to_string())
                        .unwrap_or_else(|| {
                            "Otterflo refused it: it is outside this helper's scope".into()
                        }),
                );
            }
            Ok(answer) => Some(answer.decision),
            Err(error) => {
                waiting.abort();
                return Some(format!(
                    "the push couldn't be put to {}: {}",
                    access.person, error.message
                ));
            }
        },
    };
    waiting.abort();
    match decision {
        None => Some(crate::git_worktree::STOPPED_BEFORE_ANSWER.into()),
        Some(decision) if decision.decision == Decision::Deny => Some(match decision.message {
            Some(message) if !message.trim().is_empty() => {
                if decision.expired {
                    "nobody approved it in time".into()
                } else {
                    format!("{} said no: {}", access.person, message.trim())
                }
            }
            _ => format!("{} said no to this push", access.person),
        }),
        Some(decision) => {
            if decision.decision == Decision::AlwaysAllow && !forced {
                access.always.store(true, Ordering::SeqCst);
            }
            None
        }
    }
}

/// The rule a push follows: `git_push`, or for one that rewrites the branch the stricter of
/// `git_push` and `git_force_push` (contracts/agent-runs.md, "Rule keys").
pub fn push_rule(rules: &Rules, forced: bool) -> Rule {
    if forced {
        crate::rules::forced_push_rule(rules)
    } else {
        rule_for(&ToolRef::sandbox(GIT_PUSH, GIT_PUSH), rules)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn update(name: &str, new: &str) -> RefUpdate {
        RefUpdate {
            old: ZERO.into(),
            new: new.into(),
            name: name.into(),
        }
    }

    const SHA: &str = "1111111111111111111111111111111111111111";

    /// A server's run (contracts/run-locations.md, "Repos on a server"): its id comes beside its
    /// token, and its rule for pushes as the API says it.
    #[test]
    fn reads_a_servers_run_id_and_its_push_rule() {
        let mut headers = HeaderMap::new();
        assert_eq!(run_header(&headers), None);
        headers.insert(
            RUN_HEADER,
            HeaderValue::from_static("6a1b2c3d-0000-4000-8000-000000000001"),
        );
        assert_eq!(
            run_header(&headers).as_deref(),
            Some("6a1b2c3d-0000-4000-8000-000000000001")
        );
        for bad in [
            "../runs",
            "a b",
            "",
            "run-1",
            "6a1b2c3d000040008000000000000001",
            "{6a1b2c3d-0000-4000-8000-000000000001}",
        ] {
            headers.insert(RUN_HEADER, HeaderValue::from_str(bad).unwrap());
            assert_eq!(run_header(&headers), None, "{bad}");
        }
        // Only tokens as the API makes them are worth asking it about.
        let mac = "A".repeat(42);
        assert!(well_formed_token(&format!("ofg_{mac}-")));
        for bad in [
            format!("ofg_{mac}"),
            format!("ofg_{mac}=="),
            format!("ofg_{mac}!"),
            format!("ofr_{mac}-"),
            "ofg_".into(),
        ] {
            assert!(!well_formed_token(&bad), "{bad}");
        }
        let rule = |push: Option<&str>, force: Option<&str>, forced: bool| {
            push_rule(&push_rules(push, force), forced)
        };
        assert_eq!(rule(Some("allowed"), None, false), Rule::Allowed);
        assert_eq!(rule(Some("off"), None, false), Rule::Off);
        assert_eq!(rule(Some("ask"), None, false), Rule::Ask);
        // No rule: Allowed, the default (decided 2026-12-03). A value it doesn't know asks.
        assert_eq!(rule(None, None, false), Rule::Allowed);
        assert_eq!(rule(Some("sometimes"), None, false), Rule::Ask);
        // A rewrite: Ask with no rule (an older API sends none), else the stricter of the two.
        assert_eq!(rule(None, None, true), Rule::Ask);
        assert_eq!(rule(Some("allowed"), Some("allowed"), true), Rule::Allowed);
        assert_eq!(rule(Some("ask"), Some("allowed"), true), Rule::Ask);
        assert_eq!(rule(Some("allowed"), Some("off"), true), Rule::Off);
        assert_eq!(rule(Some("off"), Some("allowed"), true), Rule::Off);
        // A rewrite's rule never changes an ordinary push.
        assert_eq!(rule(Some("allowed"), Some("off"), false), Rule::Allowed);
    }

    /// contracts/agent-swarms.md, "Repos": a helper's repo scope is its `write` paths inside the
    /// repo's folder, or the whole repo when its `write` holds that folder.
    #[test]
    fn a_helpers_repo_scope_is_its_write_paths_inside_the_repo() {
        let scope = |write: &[&str]| crate::protocol::HelperScope {
            write: write.iter().map(|path| path.to_string()).collect(),
            shared: Vec::new(),
        };
        let repo = "/Engineering/web";
        assert_eq!(repo_scope(None, repo), None);
        assert_eq!(repo_scope(Some(&scope(&["/Engineering"])), repo), None);
        assert_eq!(repo_scope(Some(&scope(&["/engineering/WEB"])), repo), None);
        assert_eq!(
            repo_scope(
                Some(&scope(&[
                    "/Engineering/web/src/pricing",
                    "/Engineering/notes.md"
                ])),
                repo
            ),
            Some(vec!["src/pricing".to_string()])
        );
        assert_eq!(
            repo_scope(Some(&scope(&["/Engineering/docs"])), repo),
            Some(Vec::new())
        );

        let pricing = vec!["src/pricing".to_string()];
        assert_eq!(
            outside_scope(
                &["src/pricing/Table.tsx".into(), "src/Pricing/x.ts".into()],
                &pricing
            ),
            None
        );
        let refused = outside_scope(
            &[
                "src/pricing/Table.tsx".into(),
                "README.md".into(),
                "src/pricing-old.ts".into(),
            ],
            &pricing,
        )
        .unwrap();
        assert_eq!(
            refused,
            "it changes files outside this helper's scope: README.md, src/pricing-old.ts (it may change only src/pricing). Say what else needs changing in your summary"
        );
        assert!(
            outside_scope(&["a.md".into()], &[])
                .unwrap()
                .contains("(it may change only nothing in this repo)")
        );
    }

    #[test]
    fn pushes_go_to_the_runs_branch_only_and_never_delete_it() {
        let branch = "otterflo/DEV-12-fix-login";
        assert_eq!(
            refused_update(
                &[update("refs/heads/otterflo/DEV-12-fix-login", SHA)],
                branch
            ),
            None
        );
        assert_eq!(
            refused_update(&[update("refs/heads/main", SHA)], branch).unwrap(),
            "pushes go to otterflo/DEV-12-fix-login only"
        );
        assert_eq!(
            refused_update(&[update("refs/tags/v1", SHA)], branch).unwrap(),
            "pushes go to otterflo/DEV-12-fix-login only"
        );
        assert_eq!(
            refused_update(
                &[update("refs/heads/otterflo/DEV-12-fix-login", ZERO)],
                branch
            )
            .unwrap(),
            "this run can't delete its branch"
        );
        assert!(
            refused_update(
                &[
                    update("refs/heads/otterflo/DEV-12-fix-login", SHA),
                    update("refs/heads/main", SHA)
                ],
                branch
            )
            .unwrap()
            .starts_with("one branch at a time")
        );
        // A branch whose name only starts the same is another branch.
        assert!(
            refused_update(
                &[update("refs/heads/otterflo/DEV-12-fix-login-2", SHA)],
                branch
            )
            .is_some()
        );
    }

    #[test]
    fn reads_a_pushs_commands_and_waits_for_the_rest() {
        let mut body = pkt(format!(
            "{ZERO} {SHA} refs/heads/x\0report-status side-band-64k agent=git/2.47\n"
        )
        .as_bytes());
        body.extend_from_slice(b"0000");
        body.extend_from_slice(b"PACK....");
        assert_eq!(parse_commands(&body[..10]).unwrap(), None);
        let commands = parse_commands(&body).unwrap().unwrap();
        assert_eq!(commands.updates, vec![update("refs/heads/x", SHA)]);
        assert_eq!(
            commands.capabilities,
            vec!["report-status", "side-band-64k", "agent=git/2.47"]
        );
        assert_eq!(&body[commands.consumed..], b"PACK....");
        // Re-encoded for receive-pack, without side-band, so its report is plain.
        let again = String::from_utf8(reencode(&commands)).unwrap();
        assert!(again.contains("report-status agent=git/2.47\n"), "{again}");
        assert!(!again.contains("side-band"));
        assert!(again.ends_with("0000"));
        assert!(parse_commands(b"zzzz").is_err());
    }

    #[test]
    fn frames_progress_and_reports_on_side_bands() {
        assert_eq!(pkt(b"unpack ok\n"), b"000eunpack ok\n".to_vec());
        let framed = sideband(2, b"hello\n");
        assert_eq!(framed, b"000b\x02hello\n".to_vec());
        assert!(report_ok(
            b"000eunpack ok\n0012ok refs/heads/x\n0000",
            "refs/heads/x"
        ));
        assert!(!report_ok(
            b"000eunpack ok\n0019ng refs/heads/x failed\n0000",
            "refs/heads/x"
        ));
    }

    #[test]
    fn sandboxes_reach_the_proxy_beside_the_model_proxy_on_docker_and_at_its_public_url_on_e2b() {
        fn vars(pairs: &'static [(&'static str, &'static str)]) -> impl Fn(&str) -> Option<String> {
            move |name: &str| {
                pairs
                    .iter()
                    .find(|(key, _)| *key == name)
                    .map(|(_, value)| value.to_string())
            }
        }
        let docker = Reach::Docker {
            model_proxy_url: "http://models.otterflo.internal:4310",
        };
        let none = vars(&[]);
        let options = GitProxyOptions::from_vars(&none, "0.0.0.0", docker)
            .unwrap()
            .unwrap();
        assert_eq!(
            (options.host.as_str(), options.port),
            ("0.0.0.0", DEFAULT_PORT)
        );
        assert_eq!(
            options.public_url.as_deref(),
            Some("http://models.otterflo.internal:4311")
        );
        let set = vars(&[
            ("GIT_PROXY_URL", "http://git.otterflo.internal:4311/"),
            ("GIT_PROXY_PORT", "4411"),
        ]);
        let options = GitProxyOptions::from_vars(&set, "0.0.0.0", docker)
            .unwrap()
            .unwrap();
        assert_eq!(
            (options.public_url.as_deref(), options.port),
            (Some("http://git.otterflo.internal:4311"), 4411)
        );
        assert!(
            GitProxyOptions::from_vars(&vars(&[("GIT_PROXY_PORT", "0")]), "0.0.0.0", docker)
                .unwrap()
                .is_none()
        );
        assert!(
            GitProxyOptions::from_vars(&vars(&[("GIT_PROXY_PORT", "x")]), "0.0.0.0", docker)
                .is_err()
        );

        // E2B: sandboxes reach allowed hosts on 443 only, so GIT_PROXY_PUBLIC_URL, never GIT_PROXY_URL
        // or the model proxy's host with another port.
        let e2b = Reach::E2b {
            public_url: Some("https://git.otterflo.example/"),
        };
        let options = GitProxyOptions::from_vars(&set, "0.0.0.0", e2b)
            .unwrap()
            .unwrap();
        assert_eq!(
            options.public_url.as_deref(),
            Some("https://git.otterflo.example")
        );
        assert_eq!(
            options.port, 4411,
            "it still listens on its own port, behind the public address"
        );
        // Without it the proxy stays off, so runs with repos fail saying the runner can't check repos out.
        assert!(
            GitProxyOptions::from_vars(&none, "0.0.0.0", Reach::E2b { public_url: None })
                .unwrap()
                .is_none()
        );
        // And its host joins the hosts an internal E2B sandbox may reach (`e2b.rs`).
        let hosts = crate::e2b::PublicUrls {
            model_proxy: "https://models.otterflo.example".into(),
            mcp: "https://mcp.otterflo.example/mcp".into(),
            git_proxy: Some("https://git.otterflo.example".into()),
            storage_proxy: None,
            registry_proxy: None,
        }
        .hosts();
        assert!(
            hosts.contains(&"git.otterflo.example".to_string()),
            "{hosts:?}"
        );
    }

    #[test]
    fn finds_the_repo_and_route_in_a_path_and_the_proxy_url_beside_the_model_proxy() {
        assert_eq!(
            parse_path("/acme/app.git/info/refs"),
            Some(("acme/app".into(), Route::InfoRefs))
        );
        assert_eq!(
            parse_path("/acme/app.git/git-receive-pack"),
            Some(("acme/app".into(), Route::ReceivePack))
        );
        assert_eq!(parse_path("/acme/app.git/objects/info/packs"), None);
        assert_eq!(parse_path("/acme/x/app.git/info/refs"), None);
        assert_eq!(
            with_port("http://models.otterflo.internal:4310", 4311).as_deref(),
            Some("http://models.otterflo.internal:4311")
        );
        assert_eq!(
            with_port("http://host.docker.internal/", 4311).as_deref(),
            Some("http://host.docker.internal:4311")
        );
        assert_eq!(
            relative_path("/Engineering/projects/acme/app", "/Engineering").as_deref(),
            Some("projects/acme/app")
        );
        assert_eq!(
            relative_path("/engineering/App", "/Engineering/app").as_deref(),
            Some("")
        );
        assert_eq!(relative_path("/Design/app", "/Engineering"), None);
    }

    /// contracts/agent-swarms.md, "Repos": a helper's push is checked by the names git keeps, as
    /// they are. A folder named " src" (or "\tsrc") is not `src`, so it never comes into the scope.
    /// A push of several commits lists each commit's names whole: nothing comes between them.
    #[tokio::test]
    async fn a_pushs_files_are_checked_by_their_names_as_git_keeps_them() {
        use crate::git_mirror::tests::{TempDir, sh};
        let dir = TempDir::new("pushed-names");
        let base = sh(
            &dir.0,
            "git init -q -b main . && mkdir -p src/pricing && echo a > src/pricing/a.ts && git add -A && git commit -q -m one && git rev-parse HEAD",
        )
        .await;
        let new = sh(
            &dir.0,
            "echo d > src/pricing/b.ts && git add -A && git commit -q -m two && mkdir -p ' src/pricing' \"$(printf '\\tsrc')/pricing\" && echo b > ' src/pricing/x.ts' && echo c > \"$(printf '\\tsrc')/pricing/y.ts\" && git add -A && git commit -q -m three && git rev-parse HEAD",
        )
        .await;
        let files = pushed_files(&dir.0, &new, &[base]).await.unwrap();
        assert_eq!(
            files,
            vec![
                "\tsrc/pricing/y.ts".to_string(),
                " src/pricing/x.ts".to_string(),
                "src/pricing/b.ts".to_string(),
            ]
        );
        let refused = outside_scope(&files, &["src/pricing".to_string()]).unwrap();
        assert!(
            refused.starts_with(
                "it changes files outside this helper's scope: \tsrc/pricing/y.ts,  src/pricing/x.ts (it may change only src/pricing)"
            ),
            "{refused}"
        );
    }

    /// contracts/github.md, "Agents a run starts": a merge commit counts with what it changes
    /// itself. A helper scoped to src/pricing that merges its base and rewrites src/auth/session.ts
    /// inside the merge is refused, naming it, and so is a merge that keeps a file as it was where
    /// its base changed it. A clean merge of its base lists only the helper's own file.
    #[tokio::test]
    async fn a_merges_own_changes_count_against_a_helpers_scope() {
        use crate::git_mirror::tests::{TempDir, sh};
        let dir = TempDir::new("pushed-merges");
        let scope = ["src/pricing".to_string()];
        // The helper's commit in its scope, and its base moving on: a fix to session.ts.
        let base = sh(
            &dir.0,
            "git init -q -b main . && mkdir -p src/pricing src/auth && echo p0 > src/pricing/a.ts && echo s0 > src/auth/session.ts && git add -A && git commit -q -m one \
             && git checkout -q -b helper && echo p1 > src/pricing/a.ts && git commit -q -am pricing \
             && git checkout -q main && echo s1 > src/auth/session.ts && echo r1 > README.md && git add -A && git commit -q -m fix && git rev-parse HEAD",
        )
        .await;
        let clean = sh(
            &dir.0,
            "git checkout -q helper && git merge -q --no-edit main && git rev-parse HEAD",
        )
        .await;
        assert_eq!(
            pushed_files(&dir.0, &clean, std::slice::from_ref(&base))
                .await
                .unwrap(),
            vec!["src/pricing/a.ts".to_string()]
        );

        // The same merge, with session.ts rewritten inside it.
        let rewritten = sh(
            &dir.0,
            "git reset -q --hard HEAD~1 && git merge -q --no-commit main && echo stolen > src/auth/session.ts && git add -A && git commit -q --no-edit && git rev-parse HEAD",
        )
        .await;
        let files = pushed_files(&dir.0, &rewritten, std::slice::from_ref(&base))
            .await
            .unwrap();
        assert_eq!(
            files,
            vec![
                "src/auth/session.ts".to_string(),
                "src/pricing/a.ts".to_string()
            ]
        );
        let refused = outside_scope(&files, &scope).unwrap();
        assert!(
            refused.starts_with(
                "it changes files outside this helper's scope: src/auth/session.ts (it may change only src/pricing)"
            ),
            "{refused}"
        );

        // A merge that keeps its own side whole, dropping the base's fix and its new file.
        let kept = sh(
            &dir.0,
            "git reset -q --hard HEAD~1 && git merge -q -s ours --no-edit main && git rev-parse HEAD",
        )
        .await;
        let files = pushed_files(&dir.0, &kept, std::slice::from_ref(&base))
            .await
            .unwrap();
        let refused = outside_scope(&files, &scope).unwrap();
        assert!(
            refused.starts_with(
                "it changes files outside this helper's scope: README.md, src/auth/session.ts (it may change only src/pricing)"
            ),
            "{refused}"
        );

        // A merge of three branches: git can't merge it again to compare, so it is refused, even
        // with a tree that changes nothing outside the scope.
        let octopus = sh(
            &dir.0,
            "git reset -q --hard HEAD~1 && git branch -q other main~1 && git commit-tree 'HEAD^{tree}' -p HEAD -p main -p other -m octopus",
        )
        .await;
        let refused = pushed_files(&dir.0, &octopus, std::slice::from_ref(&base))
            .await
            .unwrap_err();
        assert!(
            refused.contains("a merge of more than two branches"),
            "{refused}"
        );
    }

    /// A repo's checkout in a run's folder (`open`): its path below the folder, cut at whole names,
    /// which compare as the workspace compares them. Case can change a name's length in bytes (the
    /// Kelvin sign is three bytes, its lowercase k one), so the path is never cut at the folder's
    /// length, which would put the checkout elsewhere or split a character and panic.
    #[test]
    fn a_checkouts_path_in_the_runs_folder_is_cut_at_whole_names() {
        assert_eq!(
            relative_path("/Engineering/\u{212a}it/src", "/Engineering/kit").as_deref(),
            Some("src")
        );
        assert_eq!(
            relative_path("/Engineering/kit/src", "/Engineering/\u{212a}it").as_deref(),
            Some("src")
        );
        assert_eq!(
            relative_path("/Engineering/\u{2126}mega/app", "/Engineering/\u{3c9}mega").as_deref(),
            Some("app")
        );
        assert_eq!(
            relative_path("/Docs/cafe\u{301}/app", "/Docs/caf\u{e9}").as_deref(),
            Some("app")
        );
        assert_eq!(
            relative_path("/Engineering/\u{212a}", "/engineering/K").as_deref(),
            Some("")
        );
        assert_eq!(relative_path("/Engineering/kite", "/Engineering/kit"), None);
        assert_eq!(relative_path("/Engineering", "/Engineering/kit"), None);
    }
}
