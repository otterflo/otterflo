//! One agent run, coding or built-in, from its start to its last event: the model proxy's route
//! and token, the harness run with the sandbox's network, the run's MCP server and rules, the
//! files, and how the run ends.

use crate::api::{Api, ApiLender, SharedWrites};
use crate::endpoints::private_endpoint_problem;
use crate::events::{EventSink, EventWriter};
use crate::harness::{Harness, HarnessFiles, HarnessModel, HarnessRun, McpServer, Status};
use crate::protocol::{
    CLASSIFIER_API, CLASSIFIER_PRICE_PROVIDER, ContextModel, ContextRouting, ModelRef,
    RouteCandidate, RunContext, classifier_price_id,
};
use crate::proxy::{
    Api as ProxyApi, ClassifierRoute, Lending, ModelProxy, ProxyRoute, ProxyRun, SpendWaits,
};
use crate::records::{ParkedRun, RUNNER_LABEL};
use crate::rules::{
    OTTERFLO_SERVER, Rule, Rules, ToolRef, harness_rules, planning_now, planning_rules, rule_for,
};
use crate::sandbox::SandboxNetwork;
use crate::segment::{Approvals, SaveReport, Segment, StopReason};
use crate::storage::{StorageClient, Tokens};
use async_trait::async_trait;
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};
use tokio::sync::Mutex as AsyncMutex;

/// Where the agent works in its sandbox. The sandbox images use it as their working directory.
pub const SANDBOX_WORKDIR: &str = "/workspace";
/// The harness ids the runner offers. Codex is wired but unverified, so it isn't one.
pub const OFFERED: [&str; 2] = ["opencode", "claude-code"];
/// Every agent this runner starts from a sandbox image: the coding agents and the built-in one.
pub const SANDBOXED: [&str; 3] = ["opencode", "claude-code", crate::protocol::BUILT_IN_HARNESS];

/// Development keys, used when a workspace has no key for a run's model.
#[derive(Clone, Default)]
pub struct DevKeys {
    pub anthropic: Option<String>,
    pub openai: Option<String>,
}

/// A remote runner's own model keys and local endpoint, from its machine's environment
/// (contracts/remote-runners.md, "Models"). The API never sends a remote runner a key, so these
/// serve every one of its runs. No Debug: they are secrets.
#[derive(Clone, Default)]
pub struct LocalKeys {
    pub anthropic: Option<String>,
    pub openai: Option<String>,
    pub mistral: Option<String>,
    pub google: Option<String>,
    /// An OpenAI-compatible endpoint on the runner's network, such as a local model server.
    pub compatible_url: Option<String>,
    pub compatible_key: Option<String>,
}

impl LocalKeys {
    /// The model providers this runner can call, as its heartbeat reports them.
    pub fn providers(&self) -> Vec<String> {
        [
            ("anthropic", self.anthropic.is_some()),
            ("openai", self.openai.is_some()),
            ("mistral", self.mistral.is_some()),
            ("google", self.google.is_some()),
            ("openai-compatible", self.compatible_url.is_some()),
        ]
        .into_iter()
        .filter(|(_, has)| *has)
        .map(|(provider, _)| provider.to_string())
        .collect()
    }
}

/// Where a remote runner's proxy sends a run's model calls: the provider, with this runner's own
/// key or local endpoint. The context's key, address and provider id are ignored (the API sends
/// none to a remote runner). A message for the person when this runner has no way.
pub fn remote_route(
    model: &crate::protocol::ContextModel,
    keys: &LocalKeys,
    anthropic_url: &str,
    fast: Option<&ModelRef>,
) -> Result<ProxyRoute, String> {
    let name = label(&model.provider);
    let need = |key: &Option<String>, env: &str| {
        key.clone().filter(|k| !k.is_empty()).ok_or_else(|| {
            format!("This runner has no {name} key. Set {env} on the runner's machine.")
        })
    };
    let (api, base_url, api_key) = match model.provider.as_str() {
        "anthropic" => (
            ProxyApi::Anthropic,
            anthropic_url.to_string(),
            Some(need(&keys.anthropic, "ANTHROPIC_API_KEY")?),
        ),
        "openai" => (
            ProxyApi::OpenAi,
            "https://api.openai.com/v1".to_string(),
            Some(need(&keys.openai, "OPENAI_API_KEY")?),
        ),
        "mistral" => (
            ProxyApi::OpenAi,
            "https://api.mistral.ai/v1".to_string(),
            Some(need(&keys.mistral, "MISTRAL_API_KEY")?),
        ),
        "google" => (
            ProxyApi::OpenAi,
            GOOGLE_OPENAI_URL.to_string(),
            Some(need(&keys.google, "GOOGLE_API_KEY")?),
        ),
        "openai-compatible" => {
            let Some(base) = keys.compatible_url.clone().filter(|u| !u.trim().is_empty()) else {
                return Err("This runner has no OpenAI-compatible endpoint. Set OPENAI_COMPATIBLE_URL on the runner's machine.".into());
            };
            (ProxyApi::OpenAi, base, keys.compatible_key.clone())
        }
        _ => {
            return Err(format!(
                "Otterflo can't call {name} models on this runner yet. Pick an Anthropic, OpenAI, Google, Mistral or OpenAI-compatible model."
            ));
        }
    };
    let fast_model = fast
        .filter(|f| f.provider == model.provider && f.id != model.id)
        .map(|f| f.id.clone());
    Ok(ProxyRoute {
        api,
        provider: model.provider.clone(),
        base_url,
        api_key,
        model: model.id.clone(),
        fast_model,
        prices: model.prices.clone(),
        cloud: false,
        routed: Vec::new(),
        classifier: None,
    })
}

fn label(provider: &str) -> &str {
    match provider {
        "anthropic" => "Anthropic",
        "openai" => "OpenAI",
        "mistral" => "Mistral",
        "google" => "Google",
        "openai-compatible" => "OpenAI-compatible",
        other => other,
    }
}

/// Where the proxy sends a run's model calls: the provider, with the workspace's key or the
/// development key. A message for the person when there is no way.
pub fn proxy_route(
    model: &crate::protocol::ContextModel,
    keys: &DevKeys,
    anthropic_url: &str,
    fast: Option<&ModelRef>,
) -> Result<ProxyRoute, String> {
    let name = label(&model.provider);
    if model.key_unreadable {
        return Err(format!(
            "The {name} key saved for this workspace can't be read on this server. An owner or admin can add it again under model providers."
        ));
    }
    let base = model.base_url.clone().filter(|b| !b.trim().is_empty());
    if model.is_cloud() {
        return cloud_route(model, base, fast);
    }
    // The development key serves only runs that no provider of the workspace serves, at the
    // provider's own address. It never goes to a workspace's provider or a custom base URL.
    let dev = match model.provider.as_str() {
        _ if model.provider_id.is_some() || base.is_some() => None,
        "anthropic" => keys.anthropic.clone(),
        "openai" => keys.openai.clone(),
        _ => None,
    };
    let key = model.api_key.clone().filter(|k| !k.is_empty()).or(dev);
    let need = || {
        key.clone().ok_or_else(|| format!("There is no {name} key for this workspace. An owner or admin can add {name} under model providers."))
    };
    let (api, base_url, api_key) = match model.provider.as_str() {
        "anthropic" => (
            ProxyApi::Anthropic,
            anthropic_url.to_string(),
            Some(need()?),
        ),
        "openai" => (
            ProxyApi::OpenAi,
            base.unwrap_or_else(|| "https://api.openai.com/v1".into()),
            Some(need()?),
        ),
        "mistral" => (
            ProxyApi::OpenAi,
            "https://api.mistral.ai/v1".into(),
            Some(need()?),
        ),
        // Gemini's OpenAI-compatible endpoint: Chat Completions, streamed, with tool calls and
        // usage in the last chunk. Its `completion_tokens` may leave out thinking, which the
        // usage reader takes from `total_tokens` (usage.rs).
        "google" => (ProxyApi::OpenAi, GOOGLE_OPENAI_URL.into(), Some(need()?)),
        "openai-compatible" => {
            let Some(base) = base else {
                return Err("This OpenAI-compatible provider has no address. Add it again with its base URL.".into());
            };
            (ProxyApi::OpenAi, base, key)
        }
        _ => {
            return Err(format!(
                "Otterflo can't call {name} models on this server yet. Pick an Anthropic, OpenAI, Google, Mistral or OpenAI-compatible model."
            ));
        }
    };
    // The fast model shares the run's provider, key and endpoint.
    let fast_model = fast
        .filter(|f| f.provider == model.provider && f.id != model.id)
        .map(|f| f.id.clone());
    Ok(ProxyRoute {
        api,
        provider: model.provider.clone(),
        base_url,
        api_key,
        model: model.id.clone(),
        fast_model,
        prices: model.prices.clone(),
        cloud: false,
        routed: Vec::new(),
        classifier: None,
    })
}

/// A run on Otterflo Cloud's models (contracts/cloud-services.md, "How a run uses it"): every
/// call goes to the cloud's model gateway at the context's `baseUrl`, whatever the provider, with
/// the run's token (`ofcm_…`) as the provider key. The gateway checks each call again; the proxy's
/// own rules, budget and counting stay as for any provider.
fn cloud_route(
    model: &crate::protocol::ContextModel,
    base: Option<String>,
    fast: Option<&ModelRef>,
) -> Result<ProxyRoute, String> {
    let api = match model.provider.as_str() {
        "anthropic" => ProxyApi::Anthropic,
        "openai" => ProxyApi::OpenAi,
        _ => {
            return Err(format!(
                "Otterflo Cloud doesn't serve {} models. Pick an Anthropic or OpenAI model, or add a model provider of the workspace's own.",
                label(&model.provider)
            ));
        }
    };
    let (Some(base_url), Some(api_key)) = (base, model.api_key.clone().filter(|k| !k.is_empty()))
    else {
        return Err(
            "Otterflo Cloud gave this run no token for its models. Start the run again.".into(),
        );
    };
    let fast_model = fast
        .filter(|f| f.provider == model.provider && f.id != model.id)
        .map(|f| f.id.clone());
    Ok(ProxyRoute {
        api,
        provider: model.provider.clone(),
        base_url,
        api_key: Some(api_key),
        model: model.id.clone(),
        fast_model,
        prices: model.prices.clone(),
        cloud: true,
        routed: Vec::new(),
        classifier: None,
    })
}

/// A run on Auto (contracts/model-routing.md, "Model proxy"): a route for each model its routing
/// table names, built as the run's own model's is (`build`: `proxy_route`, or on a remote runner
/// `remote_route`), with its provider's key and prices from the context's `routing.credentials`.
/// A server runner needs the API's credential for a provider; a remote runner uses its own keys
/// (the API sends it none). A model that can't be served is left out, and so are the run's own
/// model and fast model on its provider, which the run's route already serves.
pub fn routed_routes(
    routing: &ContextRouting,
    run: &ProxyRoute,
    remote: bool,
    build: impl Fn(&ContextModel) -> Result<ProxyRoute, String>,
) -> Vec<ProxyRoute> {
    let mut routes: Vec<ProxyRoute> = Vec::new();
    for candidate in routing.models() {
        let credential = routing.credential(&candidate.provider);
        let model = match (credential, remote) {
            (Some(credential), false) => credential.model(&candidate.id),
            (None, false) => continue,
            // A remote runner's own key serves it: only the workspace's prices come from the API.
            (credential, true) => ContextModel {
                provider: candidate.provider.clone(),
                id: candidate.id.clone(),
                api_key: None,
                base_url: None,
                provider_id: None,
                key_unreadable: false,
                prices: credential.map(|c| c.prices.clone()).unwrap_or_default(),
            },
        };
        match build(&model) {
            Ok(route) => routes.push(ProxyRoute {
                fast_model: None,
                routed: Vec::new(),
                classifier: None,
                ..route
            }),
            Err(why) => tracing::debug!(
                "Auto leaves out {}/{}: {why}",
                candidate.provider,
                candidate.id
            ),
        }
    }
    // The run's own model is served by the run's route; its fast model too, on its provider.
    routes.retain(|route| {
        !(route.provider == run.provider
            && (route.model == run.model || run.fast_model.as_deref() == Some(&route.model)))
    });
    routes
}

/// With ALLOW_PRIVATE_MODEL_ENDPOINTS off, leaves out of a run's routes Auto's models whose
/// endpoint is on a private network (contracts/model-routing.md, "Model proxy"), as the run's own
/// model is refused at start (`refused_endpoint`), each address checked once: on a server runner
/// the addresses the API sent (`routing.credentials`), on a remote runner its own
/// OpenAI-compatible endpoint, the one address it takes from its settings. The run file leaves
/// them out with them (`run_file_routing`), so the agent never routes to a model the proxy would
/// refuse at its first call.
pub async fn drop_private_routes(
    route: &mut ProxyRoute,
    routing: &ContextRouting,
    local: Option<&LocalKeys>,
    allow_private: bool,
) {
    if allow_private || route.routed.is_empty() {
        return;
    }
    let endpoints: Vec<(String, String)> = match local {
        Some(local) => local
            .compatible_url
            .clone()
            .filter(|url| !url.trim().is_empty())
            .map(|url| vec![("openai-compatible".to_string(), url)])
            .unwrap_or_default(),
        None => routing
            .credentials
            .iter()
            .filter_map(|credential| {
                credential
                    .base_url
                    .clone()
                    .filter(|base| !base.trim().is_empty())
                    .map(|base| (credential.provider.clone(), base))
            })
            .collect(),
    };
    let mut checked: HashMap<String, bool> = HashMap::new();
    let mut private: Vec<String> = Vec::new();
    for (provider, base) in endpoints {
        if !route
            .routed
            .iter()
            .any(|routed| routed.provider == provider)
        {
            continue;
        }
        let refused = match checked.get(&base) {
            Some(refused) => *refused,
            None => {
                let refused = private_endpoint_problem(&base).await.is_some();
                checked.insert(base, refused);
                refused
            }
        };
        if refused {
            private.push(provider);
        }
    }
    route.routed.retain(|routed| {
        let keep = !private.contains(&routed.provider);
        if !keep {
            tracing::debug!(
                "Auto leaves out {}/{}: its endpoint is on a private network",
                routed.provider,
                routed.model
            );
        }
        keep
    });
}

/// Auto's classifier (contracts/model-routing.md, "Classifier"), when the context has one the
/// proxy can forward and price: its wire format is `typesafe-system-one`, with an address, a key,
/// and a model the price table has (`classifier_price_id`). Without a price there is no
/// classifier, so no call goes unpriced: the agent uses its heuristic.
pub fn classifier_route(routing: &ContextRouting) -> Option<ClassifierRoute> {
    let classifier = routing.classifier.as_ref()?;
    let price_model = classifier_price_id(&classifier.id);
    let usable = classifier.api == CLASSIFIER_API
        && !classifier.base_url.trim().is_empty()
        && !classifier.api_key.is_empty()
        && !classifier.id.is_empty();
    if !usable {
        return None;
    }
    if !crate::prices::has_price_with(&[], CLASSIFIER_PRICE_PROVIDER, &price_model) {
        tracing::warn!(
            "Auto's classifier {} has no price in the runner's table, so its runs use the heuristic",
            classifier.id
        );
        return None;
    }
    Some(ClassifierRoute {
        provider: classifier.provider.clone(),
        model: classifier.id.clone(),
        price_model,
        base_url: classifier.base_url.trim().trim_end_matches('/').to_string(),
        api_key: classifier.api_key.clone(),
    })
}

/// The run file's `routing` (contracts/model-routing.md, "The routing table"): each candidate the
/// proxy can route (the run's own model and its routes), as the agent calls it, through the proxy
/// with the run's token; and the classifier, when the proxy forwards one. A list left empty, or a
/// class with none, is left out; without a usable default, so is `routing`, and the agent works on
/// `model` alone.
pub fn run_file_routing(
    ctx: &RunContext,
    route: &ProxyRoute,
    token: &str,
    base_url: &str,
) -> Option<Value> {
    let routing = ctx.routing.as_ref()?;
    let api_name = |api: ProxyApi| {
        if api == ProxyApi::Anthropic {
            "anthropic"
        } else {
            "openai"
        }
    };
    let served = |candidate: &RouteCandidate| -> Option<ProxyApi> {
        let own = candidate.provider == route.provider
            && (candidate.id == route.model || route.fast_model.as_deref() == Some(&candidate.id));
        if own {
            return Some(route.api);
        }
        route
            .routed
            .iter()
            .find(|r| r.provider == candidate.provider && r.model == candidate.id)
            .map(|r| r.api)
    };
    let entry = |candidate: &RouteCandidate| -> Option<Value> {
        let api = served(candidate)?;
        Some(json!({
            "provider": candidate.provider,
            "id": candidate.id,
            "api": api_name(api),
            "baseUrl": base_url,
            "apiKey": token,
            "thinking": candidate.thinking,
            "images": candidate.images,
        }))
    };
    let default = entry(&routing.default)?;
    let mut table = serde_json::Map::new();
    for (class, efforts) in &routing.table {
        let mut kept = serde_json::Map::new();
        for (effort, candidates) in efforts {
            let list: Vec<Value> = candidates.iter().filter_map(entry).collect();
            if !list.is_empty() {
                kept.insert(effort.clone(), Value::Array(list));
            }
        }
        if !kept.is_empty() {
            table.insert(class.clone(), Value::Object(kept));
        }
    }
    let classifier = route.classifier.as_ref().map(|classifier| {
        json!({
            "provider": classifier.provider,
            "id": classifier.model,
            "api": CLASSIFIER_API,
            "baseUrl": base_url,
            "apiKey": token,
        })
    });
    Some(json!({
        "classes": routing.classes,
        "table": table,
        "default": default,
        "classifier": classifier,
    }))
}

/// What the built-in agent's working folder holds, and whether what it writes there is saved:
/// the run file's `sandbox.view` and `sandbox.saved` (contracts/builtin-agent.md, "Run file").
/// The agent saves a file for people with save_file when its folder isn't saved.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SandboxFiles {
    /// `full`: the workspace view, every folder the run can open at its workspace path under the
    /// mount; `folder`: a copy of the run's folder; `none`: no workspace files.
    pub view: &'static str,
    /// What the agent writes in its working folder reaches the workspace: as it writes through
    /// the view, or from the copy when the run ends. Never a chat's (its view is read only, and
    /// without the view its folder is a scratch one), nor a helper's that may change nothing.
    pub saved: bool,
}

impl SandboxFiles {
    pub fn of(ctx: &RunContext, view: bool) -> Self {
        // A helper's changes go only to its scope's `write` paths (contracts/agent-swarms.md, "Scope").
        let scope_writes = ctx
            .swarm
            .as_ref()
            .and_then(|swarm| swarm.scope())
            .map(|scope| !scope.write.is_empty());
        if view {
            // As the view lets changes go (`ViewRun::writes`): a helper's paths, else the task's folder.
            Self {
                view: "full",
                saved: scope_writes.unwrap_or(false) || ctx.folder.is_some(),
            }
        } else if ctx.folder.is_some() {
            Self {
                view: "folder",
                saved: scope_writes.unwrap_or(true),
            }
        } else {
            Self {
                view: "none",
                saved: false,
            }
        }
    }
}

/// The built-in agent's run file (contracts/builtin-agent.md): the context's own values, and the
/// model as the agent calls it, through the proxy with the run's token. No real key, no MCP token.
/// A run on Auto gets `routing` too (`run_file_routing`), and a run with repos their checkouts in
/// `sandbox.repos` (`git_worktree::run_file_repos`).
pub fn built_in_run_file(
    ctx: &RunContext,
    route: &ProxyRoute,
    token: &str,
    proxy_base: &str,
    workdir: &str,
    files: SandboxFiles,
    repos: Vec<Value>,
) -> Value {
    let api = route.api;
    let fast_id = route.fast_model.as_deref();
    // The proxy root plus /v1 for both APIs: the agent adds /messages or /chat/completions.
    let base = proxy_base.trim_end_matches('/');
    let base_url = if base.ends_with("/v1") {
        base.to_string()
    } else {
        format!("{base}/v1")
    };
    let timeout = ctx
        .approval_timeout_seconds
        .unwrap_or(crate::segment::DEFAULT_APPROVAL_TIMEOUT_SECONDS);
    let mut file = serde_json::Map::new();
    file.insert("version".into(), json!(1));
    file.insert("run".into(), ctx.run_raw.clone());
    for (key, value) in &ctx.shared {
        file.insert(key.clone(), value.clone());
    }
    file.insert(
        "model".into(),
        json!({
            "provider": ctx.model.provider,
            "id": ctx.model.id,
            "api": if api == ProxyApi::Anthropic { "anthropic" } else { "openai" },
            "baseUrl": base_url,
            "apiKey": token,
            "fastId": fast_id,
            // Whether it sees images: the agent says so at `initialize` (contracts/builtin-agent.md).
            "images": crate::prices::sees_images(&ctx.model.provider, &ctx.model.id),
        }),
    );
    if let Some(routing) = run_file_routing(ctx, route, token, &base_url) {
        file.insert("routing".into(), routing);
    }
    file.insert(
        "mcpToolTimeoutMs".into(),
        json!(((timeout + 60.0) * 1000.0).round() as u64),
    );
    // Its sandbox, as a coding agent's: its working folder, what that holds and whether it is
    // saved, its own scratch folder, and the run's repo checkouts in it.
    file.insert(
        "sandbox".into(),
        json!({
            "workspace": workdir,
            "scratch": BUILT_IN_SCRATCH,
            "view": files.view,
            "saved": if files.saved { "folder" } else { "none" },
            "repos": repos,
        }),
    );
    Value::Object(file)
}

/// The built-in agent's scratch folder, in its home: throwaway scripts and data, never saved.
pub const BUILT_IN_SCRATCH: &str = "/home/agent/scratch";

/// Gemini's OpenAI-compatible API.
pub const GOOGLE_OPENAI_URL: &str = "https://generativelanguage.googleapis.com/v1beta/openai";

/// Providers coding agents can use. The built-in agent can use every provider the proxy routes.
pub const CODING_PROVIDERS: [&str; 4] = ["anthropic", "openai", "mistral", "openai-compatible"];

/// The run's `webfetch` rule: Allowed lets its sandbox and its model provider reach the web.
fn webfetch_allowed(rules: &Rules) -> bool {
    rule_for(&ToolRef::sandbox("webfetch", "webfetch"), rules) == Rule::Allowed
}

/// What the sandboxes of this runner may reach.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Networks {
    /// A network per sandbox; `egress` is the server's ceiling (SANDBOX_EGRESS).
    PerRun { egress: bool },
    /// A runner on the host has no network per sandbox, so its sandboxes always use egress.
    EgressOnly,
}

/// The sandbox's network for a run: the internet only when its webfetch rule is Allowed and the
/// server allows it.
pub fn sandbox_network(rules: &Rules, networks: Networks) -> SandboxNetwork {
    match networks {
        Networks::EgressOnly => SandboxNetwork::Egress,
        Networks::PerRun { egress } if egress && webfetch_allowed(rules) => SandboxNetwork::Egress,
        Networks::PerRun { .. } => SandboxNetwork::Internal,
    }
}

/// Whether the model provider may reach the web for the run (its web search and fetch tools):
/// the same rule and ceiling as the sandbox's own internet.
pub fn web_allowed(rules: &Rules, egress: bool) -> bool {
    egress && webfetch_allowed(rules)
}

/// The images among a run's attachments (contracts/agent-runs.md, "Images in a run"): each file
/// storage calls an image, or names like one, read with the run's storage token and checked by its
/// first bytes. One that isn't an image after all stays a path in the instruction; one that
/// can't be sent says why.
pub async fn attached_images(
    attachments: &[crate::images::Attachment],
    storage: Option<StorageClient>,
) -> Vec<crate::images::AttachedImage> {
    use crate::images::{AttachedImage, MAX_IMAGE_BYTES, check, size_text};
    let mut images = Vec::new();
    for attachment in attachments.iter().filter(|a| a.maybe_image()) {
        let name = attachment.name().to_string();
        let not_shown = |reason: String| AttachedImage::NotShown {
            name: name.clone(),
            reason,
        };
        if let Some(size) = attachment.size.filter(|size| *size > MAX_IMAGE_BYTES) {
            images.push(not_shown(format!(
                "it is {}, and images go to the model up to 5 MiB",
                size_text(size)
            )));
            continue;
        }
        let Some(storage) = &storage else {
            images.push(not_shown(
                "it couldn't be read (the runner doesn't know where storage is)".into(),
            ));
            continue;
        };
        match storage.read(&attachment.node_id).await {
            Ok(content) => match check(&name, &content.bytes) {
                Ok(Some(image)) => images.push(AttachedImage::Ready(image)),
                Ok(None) => {}
                Err(reason) => images.push(not_shown(reason)),
            },
            Err(error) => images.push(not_shown(format!(
                "it couldn't be read ({})",
                error.message
            ))),
        }
    }
    images
}

/// The run's storage tokens, one at a time: reused until two minutes before they expire, or
/// until save-back forgets the one it has (`Tokens::forget`).
pub struct StorageTokens {
    api: Arc<dyn Api>,
    run_id: String,
    /// The token, until when it is reused, and what the API said with it about the run's writes
    /// to places others can read.
    current: AsyncMutex<Option<(String, i64, Option<SharedWrites>)>>,
}

impl StorageTokens {
    pub fn new(api: Arc<dyn Api>, run_id: &str) -> Self {
        Self {
            api,
            run_id: run_id.into(),
            current: AsyncMutex::new(None),
        }
    }
}

const TOKEN_MARGIN_MS: i64 = 2 * 60_000;

#[async_trait]
impl Tokens for StorageTokens {
    async fn token(&self) -> Result<String, String> {
        let mut current = self.current.lock().await;
        let now = chrono::Utc::now().timestamp_millis();
        if let Some((token, until, _)) = current.as_ref()
            && until - now > TOKEN_MARGIN_MS
        {
            return Ok(token.clone());
        }
        let fresh = self
            .api
            .storage_token(&self.run_id)
            .await
            .map_err(|e| e.message)?;
        let until = chrono::DateTime::parse_from_rfc3339(&fresh.expires_at)
            .map(|t| t.timestamp_millis())
            .unwrap_or(now + 2 * TOKEN_MARGIN_MS);
        *current = Some((fresh.token.clone(), until, fresh.shared_writes));
        Ok(fresh.token)
    }

    async fn forget(&self) {
        *self.current.lock().await = None;
    }

    async fn shared_writes(&self) -> Option<SharedWrites> {
        self.current
            .lock()
            .await
            .as_ref()
            .and_then(|(_, _, shared)| shared.clone())
    }
}

/// The run's summary: the start of the agent's last message, or what it changed.
pub fn finish_summary(last_message: &str, changed: &[String]) -> String {
    let first = last_message.trim().split("\n\n").next().unwrap_or("");
    let text = first.split_whitespace().collect::<Vec<_>>().join(" ");
    if !text.is_empty() {
        return if text.chars().count() > 280 {
            format!("{}…", text.chars().take(279).collect::<String>())
        } else {
            text
        };
    }
    match changed {
        [] => "Done.".into(),
        [one] => format!("Done. Changed {one}."),
        many => format!("Done. Changed {} files.", many.len()),
    }
}

/// "/a.md", "/a.md, /b.md and 3 more": a few paths, each cut to a readable length.
fn list_paths(paths: &[String]) -> String {
    const SHOWN: usize = 3;
    let listed: Vec<String> = paths
        .iter()
        .take(SHOWN)
        .map(|path| crate::titles::clip(path, 200))
        .collect();
    if paths.len() > SHOWN {
        return format!("{} and {} more", listed.join(", "), paths.len() - SHOWN);
    }
    match listed.as_slice() {
        [] => String::new(),
        [one] => one.clone(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
    }
}

/// A summary followed by notes, such as that the agent stopped at its limit for one turn.
pub fn with_notes(summary: &str, notes: &[String]) -> String {
    notes
        .iter()
        .fold(summary.to_string(), |text, note| format!("{text} {note}"))
}

/// A summary that also says what the run's save-back didn't do: files someone else saved
/// meanwhile (as `with_conflicts`), files not saved and why, files the agent deleted that were
/// kept, and why the changed files could not be saved at all.
pub fn with_save_notes(summary: &str, report: &SaveReport) -> String {
    let mut text = with_conflicts(summary, &report.conflicts);
    if !report.skipped.is_empty() {
        let items: Vec<String> = report
            .skipped
            .iter()
            .map(|(path, reason)| {
                format!("{path} ({})", reason.strip_suffix('.').unwrap_or(reason))
            })
            .collect();
        text.push_str(&format!(" Not saved: {}.", list_paths(&items)));
    }
    if !report.deleted.is_empty() {
        text.push_str(&format!(
            " Deleted in the sandbox but kept in the workspace: {}.",
            list_paths(&report.deleted)
        ));
    }
    if let Some(error) = &report.save_error {
        text.push_str(&format!(" The changed files could not be saved: {error}"));
    }
    text
}

/// A summary that says which files were not saved because someone else saved them during the run.
pub fn with_conflicts(summary: &str, conflicts: &[String]) -> String {
    match conflicts {
        [] => summary.into(),
        [one] => {
            format!("{summary} Not saved, because someone else changed it during the run: {one}.")
        }
        many => format!(
            "{summary} Not saved, because someone else changed them during the run: {} files.",
            many.len()
        ),
    }
}

/// `opencode=image,claude-code=image` over the defaults.
pub fn parse_images(
    value: Option<&str>,
    defaults: &HashMap<String, String>,
) -> HashMap<String, String> {
    let mut images = defaults.clone();
    for pair in value.unwrap_or("").split(',') {
        if let Some((id, image)) = pair.split_once('=') {
            let (id, image) = (id.trim(), image.trim());
            if !id.is_empty() && !image.is_empty() {
                images.insert(id.into(), image.into());
            }
        }
    }
    images
}

/// What to change in `otterflo:agents:available`: the fields to drop (lapsed ones, and this
/// runner's that it can no longer run) and the ones to set.
pub fn report_changes(
    reported: &HashMap<String, String>,
    mine: &[String],
    me: &str,
    now_ms: i64,
) -> (Vec<String>, Vec<String>) {
    let mine: Vec<String> = mine.iter().map(|id| format!("{id}|{me}")).collect();
    let mut stale: Vec<String> = reported
        .iter()
        .filter(|(field, until)| {
            until.parse::<i64>().unwrap_or(0) <= now_ms
                || (field.ends_with(&format!("|{me}")) && !mine.contains(field))
        })
        .map(|(field, _)| field.clone())
        .collect();
    stale.sort();
    (stale, mine)
}

/// How a coding run ended.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Ended {
    Finished(String),
    Stopped,
    Failed(String),
    /// A lead parked while the agents it started work: it goes on when the API wakes it
    /// (contracts/agent-swarms.md, "Waiting and waking").
    Parked,
}

/// What a coding run needs from the runner.
pub struct Coding {
    pub api: Arc<dyn Api>,
    pub writer: Arc<dyn EventWriter>,
    pub proxy: Arc<ModelProxy>,
    /// The harnesses this runner can run now, by id.
    pub harnesses: Mutex<HashMap<String, Arc<dyn Harness>>>,
    pub keys: DevKeys,
    /// A remote runner's own keys: when set, they route every run's model calls, and the
    /// development keys are never used (`remote_route`). None on server runners.
    pub local_keys: Option<LocalKeys>,
    pub anthropic_url: String,
    /// The Otterflo MCP endpoint as sandboxes reach it. Default: the context's.
    pub mcp_url: Option<String>,
    /// The storage service as the runner reaches it. Default: the context's.
    pub storage_url: Option<String>,
    pub networks: Networks,
    pub allow_private: bool,
    /// The runner's name, on its sandboxes.
    pub consumer: String,
    /// Runs' last events that could not be written yet, by run: (type, data).
    pub undelivered: Mutex<HashMap<String, (String, Value)>>,
    /// The sessions whose sandboxes runs share (contracts/agent-runs.md, "Sessions"). None: every
    /// run gets a sandbox of its own (remote runners).
    pub sessions: Option<Arc<crate::sessions::Sessions>>,
    /// The git proxy, for task runs with repos (contracts/agent-runs.md, "Git proxy"). None: this
    /// runner checks no repos out itself (a remote runner, or `GIT_PROXY_PORT=0`).
    pub git: Option<Arc<crate::git_proxy::GitProxy>>,
    /// A person's or a team's own server: with no git proxy of its own, a task's repos are checked
    /// out through the deployment's, at the context's address (contracts/run-locations.md, "Repos
    /// on a server").
    pub server_repos: bool,
    /// The storage proxy, with `WORKSPACE_VIEW=fuse` on E2B: coding agents' runs get the
    /// workspace view instead of a copy (contracts/workspace-view.md, "Runs"). None: they copy.
    pub view: Option<Arc<crate::storage_proxy::StorageProxy>>,
    /// A server's views on its host (`host_view.rs`): with `view`, the daemon runs on the host
    /// and the sandbox bind-mounts it. None: it runs in the sandbox (E2B).
    pub host_view: Option<Arc<crate::host_view::HostViews>>,
    /// The registry proxy: coding agents' sandboxes on `internal` install packages through it
    /// (contracts/agent-runs.md, "Registry proxy"). None: they reach no registry.
    pub registry: Option<Arc<crate::registry_proxy::RegistryProxy>>,
    /// `HELPERS_YIELD_SECONDS`: how much working time a lead's turn may take after a `yield`
    /// before the runner ends it (contracts/agent-swarms.md, "Runner protocol").
    pub helpers_yield: std::time::Duration,
    /// Where a parked lead's carry-over waits for its next claim (`records::ParkedRun`): the
    /// runner's records. None: a woken lead carries on from the API's record of the run.
    pub parked: Option<Arc<dyn crate::records::RunStore>>,
}

/// Writes the last events that could not be written before, and forgets each run whose event
/// is now stored. Returns those runs.
pub async fn redeliver(
    undelivered: &Mutex<HashMap<String, (String, Value)>>,
    writer: &dyn EventWriter,
    store: &dyn crate::records::RunStore,
) -> Vec<String> {
    let pending: Vec<(String, (String, Value))> = undelivered
        .lock()
        .unwrap()
        .iter()
        .map(|(run, event)| (run.clone(), event.clone()))
        .collect();
    let mut delivered = Vec::new();
    for (run_id, (kind, mut data)) in pending {
        crate::events::prepare(&kind, &mut data);
        if writer.write(&run_id, &kind, &data).await.is_ok() {
            undelivered.lock().unwrap().remove(&run_id);
            if let Err(error) = store.close(&run_id).await {
                tracing::warn!("Run {run_id}: could not forget it: {error}");
            }
            delivered.push(run_id);
        }
    }
    delivered
}

impl Coding {
    pub fn harness(&self, id: &str) -> Option<Arc<dyn Harness>> {
        self.harnesses.lock().unwrap().get(id).cloned()
    }

    /// Whether the run's sandbox mounts the workspace view: a coding agent's run, with the
    /// storage proxy on and a storage service to read (contracts/workspace-view.md, "Runs").
    pub fn mounts_view(&self, ctx: &RunContext) -> bool {
        // Every agent in a sandbox, the built-in one included (contracts/builtin-agent.md, "Sandbox").
        self.view.is_some()
            && (self.storage_url.is_some() || ctx.storage_url.is_some())
            // A helper that may change nothing gets a copy, whose save-back saves nothing: the
            // view has no way to be read only for it (contracts/agent-swarms.md, "Scope").
            && ctx
                .swarm
                .as_ref()
                .and_then(|swarm| swarm.scope())
                .is_none_or(|scope| !scope.write.is_empty())
    }

    /// Ends a run that can't start because its context can't be read: its person left the
    /// workspace, or the API stayed out of reach. Its last event is kept like any other's when
    /// it can't be written yet. True when it went out.
    pub async fn fail_unstartable(&self, run_id: &str, reason: &str) -> bool {
        let data = json!({ "error": format!("The run could not start: {reason}") });
        let events = EventSink::new(self.writer.clone(), run_id);
        match events.send_final("run.failed", data.clone()).await {
            Ok(()) => true,
            Err(error) => {
                tracing::error!(
                    "Run {run_id}: could not send its last event ({error}); it will be tried again"
                );
                self.undelivered
                    .lock()
                    .unwrap()
                    .insert(run_id.to_string(), ("run.failed".to_string(), data));
                false
            }
        }
    }

    /// Runs a coding run: its events, its harness, and its last event. `track` sees the run's
    /// segment while it goes, for stops, holds and the concurrency count.
    pub async fn run(
        &self,
        ctx: Arc<RunContext>,
        approvals: Arc<dyn Approvals>,
        track: impl FnOnce(Arc<Segment>),
    ) -> Ended {
        let events = EventSink::new(self.writer.clone(), &ctx.run.id);
        // A woken lead goes on from its earlier claims: what they used and saved.
        let carried = self.carried_in(&ctx).await;
        let segment = Segment::new(ctx.clone(), events.clone(), approvals);
        if let Some(parked) = &carried {
            segment.changed(&parked.changed_files);
            segment.conflicted(&parked.conflicts);
            segment.not_saved(&parked.skipped, &parked.deleted, None);
        }
        track(segment.clone());
        // The API names a view run's checkouts by their paths in the view (contracts/github.md).
        let mut started = json!({ "run": ctx.run_raw });
        if self.mounts_view(&ctx) {
            started["workspaceView"] = json!(true);
        }
        // A woken lead's run.started names the turn it starts (contracts/agent-swarms.md, "Events").
        if let Some(wake) = ctx.swarm.as_ref().and_then(|swarm| swarm.wake.as_ref()) {
            started["turn"] = json!(wake.turn);
        }
        events.send("run.started", started);
        let harness_id = ctx.run.agent.harness.clone();
        let result = match self.harness(&harness_id) {
            None if SANDBOXED.contains(&harness_id.as_str()) => Ended::Failed(format!(
                "{} can't run on this runner: its sandbox image is not on this machine.",
                ctx.run.agent.name
            )),
            None => Ended::Failed(format!(
                "{} isn't connected to this runner yet.",
                ctx.run.agent.name
            )),
            Some(harness) => match self.refused_endpoint(&ctx).await {
                Some(problem) => Ended::Failed(problem),
                None => {
                    tracing::info!(
                        "Run {}: starting {} on {}/{}",
                        ctx.run.id,
                        harness_id,
                        ctx.model.provider,
                        ctx.model.id
                    );
                    self.run_harness(harness, &segment, carried.as_ref()).await
                }
            },
        };
        let ended = self
            .finish(&ctx, &segment, &events, result, carried.as_ref())
            .await;
        segment.dispose();
        crate::secrets::forget(&ctx.run.id);
        crate::machines::forget(&ctx.run.id);
        ended
    }

    /// What a woken lead carries on from (contracts/agent-swarms.md, "Waiting and waking"): what
    /// its runner kept when it parked, else the API's record of the run. None for any other run.
    async fn carried_in(&self, ctx: &RunContext) -> Option<ParkedRun> {
        let wake = ctx.swarm.as_ref()?.wake.as_ref()?;
        let kept = match &self.parked {
            Some(store) => store.parked(&ctx.run.id).await.unwrap_or_else(|error| {
                tracing::warn!(
                    "Run {}: what it carries from its earlier turns can't be read ({error}); it goes on from the API's record",
                    ctx.run.id
                );
                None
            }),
            None => None,
        };
        Some(kept.unwrap_or_else(|| {
            let usage = ctx.run.usage.unwrap_or_default();
            ParkedRun {
                turn: wake.turn.saturating_sub(1),
                carried: crate::turns::Carried {
                    input_tokens: usage.input_tokens,
                    output_tokens: usage.output_tokens,
                    cost_cents: usage.cost_cents,
                    working_seconds: 0,
                    spent_cents: usage.cost_cents.unwrap_or(0.0),
                },
                changed_files: ctx.run.changed_files.clone(),
                conflicts: ctx.run.conflicts.clone(),
                ..ParkedRun::default()
            }
        }))
    }

    /// Parks a lead (contracts/agent-swarms.md, "Waiting and waking"): `turn-ended` answered
    /// `park`, and its files are saved, its tokens closed and its place free. It sends no last
    /// event: the API made it `waiting_helpers`, and wakes it later. `run.parked` tells the API
    /// what it used and saved so far, and the runner's records keep what its next claim carries
    /// on from.
    async fn park(
        &self,
        ctx: &RunContext,
        segment: &Arc<Segment>,
        events: &Arc<EventSink>,
        before: crate::turns::Carried,
        carried: Option<&ParkedRun>,
    ) {
        let claim = segment.usage();
        let turn = segment
            .signals()
            .last_turn()
            .max(carried.map_or(0, |parked| parked.turn));
        let report = segment.save_report();
        let changed = segment.changed_files();
        let parked = ParkedRun {
            turn,
            carried: before.after(claim, segment.active(), claim.cost_cents.unwrap_or(0.0)),
            changed_files: changed.clone(),
            conflicts: report.conflicts.clone(),
            skipped: report.skipped.clone(),
            deleted: report.deleted.clone(),
        };
        if let Some(store) = &self.parked
            && let Err(error) = store.park(&ctx.run.id, &parked).await
        {
            tracing::warn!(
                "Run {}: could not keep what it carries into its next turn ({error}); it goes on from the API's record",
                ctx.run.id
            );
        }
        if let Some(error) = &report.save_error {
            tracing::warn!(
                "Run {}: parked with files it could not save ({error}); its next turn saves them",
                ctx.run.id
            );
        }
        let data = json!({
            "turn": turn,
            "usage": before.usage_with(claim).rounded(),
            "workingSeconds": parked.carried.working_seconds,
            "changedFiles": changed,
            "conflicts": report.conflicts,
        });
        if let Err(error) = events.send_final("run.parked", data).await {
            tracing::warn!("Run {}: could not say it parked: {error}", ctx.run.id);
        }
        tracing::info!(
            "Run {}: parked after turn {turn}: it waits for the agents it started",
            ctx.run.id
        );
    }

    /// With ALLOW_PRIVATE_MODEL_ENDPOINTS off, why the run's model endpoint can't be called.
    async fn refused_endpoint(&self, ctx: &RunContext) -> Option<String> {
        if self.allow_private {
            return None;
        }
        // A remote runner calls its own endpoint; the context's address is never used there.
        let base = match &self.local_keys {
            Some(local) if ctx.model.provider == "openai-compatible" => {
                local.compatible_url.clone()
            }
            Some(_) => None,
            None => ctx.model.base_url.clone(),
        };
        private_endpoint_problem(base.as_deref()?).await
    }

    async fn run_harness(
        &self,
        harness: Arc<dyn Harness>,
        segment: &Arc<Segment>,
        carried: Option<&ParkedRun>,
    ) -> Ended {
        let ctx = segment.ctx.clone();
        let carried_usage = carried.map(|parked| parked.carried).unwrap_or_default();
        // Coding agents' own model clients are tried only with these providers.
        if ctx.is_coding() && !CODING_PROVIDERS.contains(&ctx.model.provider.as_str()) {
            return Ended::Failed(format!(
                "Coding agents can't use {} models on this server yet. Pick an Anthropic, OpenAI, Mistral or OpenAI-compatible model.",
                label(&ctx.model.provider)
            ));
        }
        // A run on a person's cloud machine calls Anthropic itself, on their own plan: no model
        // route and no model proxy (contracts/agent-runs.md, "A run on the machine").
        let machine = ctx.machine.is_some();
        let route = (!machine).then(|| match &self.local_keys {
            Some(local) => remote_route(
                &ctx.model,
                local,
                &self.anthropic_url,
                ctx.fast_model.as_ref(),
            ),
            None => proxy_route(
                &ctx.model,
                &self.keys,
                &self.anthropic_url,
                ctx.fast_model.as_ref(),
            ),
        });
        let mut route = match route {
            Some(Ok(route)) => Some(route),
            Some(Err(message)) => return Ended::Failed(message),
            None => None,
        };
        // The built-in agent gets the sandbox a coding agent gets (contracts/builtin-agent.md,
        // "Sandbox"): the workspace's files, its home, the registry proxy, the run's network, and
        // the run's repo checkouts with their dependency caches. It has no secrets, and its run
        // file holds its context, its checkouts included.
        let built_in = !ctx.is_coding();
        // A run on Auto: the other models its router may pick, and on this server's runners its
        // classifier (contracts/model-routing.md, "Model proxy").
        if let (Some(route), Some(routing), true) = (route.as_mut(), &ctx.routing, built_in) {
            route.routed = match &self.local_keys {
                Some(local) => routed_routes(routing, route, true, |model| {
                    remote_route(model, local, &self.anthropic_url, None)
                }),
                None => routed_routes(routing, route, false, |model| {
                    proxy_route(model, &self.keys, &self.anthropic_url, None)
                }),
            };
            route.classifier = match &self.local_keys {
                Some(_) => None,
                None => classifier_route(routing),
            };
            drop_private_routes(route, routing, self.local_keys.as_ref(), self.allow_private).await;
        }
        let storage_url = self.storage_url.clone().or_else(|| ctx.storage_url.clone());
        if ctx.folder.is_some() && storage_url.is_none() {
            return Ended::Failed("The runner does not know where the storage service is, so it cannot copy the files in.".into());
        }
        // The run's secrets (contracts/secrets.md): a chat's asked for, then fetched, before
        // anything starts. They stay in this runner's memory until the run ends.
        let secrets = if built_in {
            crate::secrets::Opened::default()
        } else {
            match crate::secrets::open(&ctx, segment.as_ref(), self.api.as_ref()).await {
                Ok(opened) => opened,
                Err(message) => return Ended::Failed(message),
            }
        };
        let egress = matches!(
            self.networks,
            Networks::PerRun { egress: true } | Networks::EgressOnly
        );
        // A task's or a chat's repos: mirrors refreshed and its tokens let in, before anything
        // starts (contracts/github.md, "Checkouts" and "Chats"). A server's go through the
        // deployment's git proxy. A task needs its repos; a chat goes on without them, as it
        // may not need them at all.
        let chat = ctx.run.kind == "chat";
        let opened = match (&self.git, ctx.repos.is_empty()) {
            (_, true) => Ok(Vec::new()),
            // This server's runner tells the API itself of the branches its run makes.
            (None, false) if self.server_repos => {
                crate::git_worktree::server_checkouts(&ctx).map(|mut checkouts| {
                    for checkout in &mut checkouts {
                        checkout.report = crate::git_worktree::BranchReport::new(self.api.clone());
                    }
                    checkouts
                })
            }
            (None, false) => Err(format!(
                "This {} works on {}, and this runner can't check repos out (its git proxy is off).",
                if chat { "chat" } else { "task" },
                ctx.repos
                    .iter()
                    .map(|repo| repo.repo.as_str())
                    .collect::<Vec<_>>()
                    .join(", ")
            )),
            (Some(git), false) => {
                git.open(
                    &ctx,
                    segment.live_rules().clone(),
                    segment.clone(),
                    self.api.clone(),
                )
                .await
            }
        };
        let mut checkouts = match opened {
            Ok(checkouts) => checkouts,
            Err(message) if chat => {
                tracing::warn!(
                    "Run {}: its chat's repos aren't checked out: {message}",
                    ctx.run.id
                );
                Vec::new()
            }
            Err(message) => return Ended::Failed(message),
        };
        let view_on = self.mounts_view(&ctx);
        // A sandbox without the internet reaches the package registries through the registry
        // proxy, with a token of the run's own (contracts/agent-runs.md, "Registry proxy"), and a
        // server's sandbox the deployment's git proxy too.
        if let (Some(registry), SandboxNetwork::Internal) = (
            &self.registry,
            sandbox_network(ctx.rules_after_plan(), self.networks),
        ) {
            let opened = registry
                .open_with_hosts(&ctx.run.id, &crate::git_worktree::server_hosts(&checkouts));
            for route in checkouts.iter_mut().filter_map(|c| c.server.as_mut()) {
                route.proxy = Some(opened.proxy_url.clone());
            }
            crate::registry_proxy::register(&ctx.run.id, opened.env);
        }
        crate::git_worktree::register(&ctx.run.id, checkouts.clone());
        // Each turn's changes in the repos whose turns the API keeps, and the turns to drop
        // (contracts/git-changes.md). A woken lead's claim starts at its wake's turn.
        crate::git_changes::register(
            &ctx.run.id,
            &ctx.repo_turns,
            &ctx.person.name,
            self.api.clone(),
            ctx.swarm
                .as_ref()
                .and_then(|swarm| swarm.wake.as_ref())
                .map_or(1, |wake| wake.turn.max(1)),
        );
        // Their dependencies: a cache to start from, or an install in the sandbox
        // (contracts/agent-runs.md, "Dependency caches"). With the view, a checkout is at its
        // repo's own path under the mount, below the run's folder there. Never on a machine.
        if !machine {
            let checkouts_in = if view_on {
                crate::workspace_view::workdir_for(ctx.folder.as_deref())
            } else {
                SANDBOX_WORKDIR.to_string()
            };
            crate::dep_cache::open(
                &ctx,
                &checkouts,
                self.git.as_ref().map(|git| git.mirrors()),
                crate::dep_cache::RunSandbox {
                    image: harness.image(),
                    workdir: SANDBOX_WORKDIR,
                    checkouts_in: &checkouts_in,
                    network: sandbox_network(ctx.rules_after_plan(), self.networks),
                },
                segment.clone(),
            )
            .await;
        }
        let fast_id = route.as_ref().and_then(|route| route.fast_model.clone());
        // The routes as the run file names them; the keys stay in the proxy.
        let planned = route.clone();
        let opened = route.map(|route| {
            self.proxy.open(ProxyRun {
                run_id: ctx.run.id.clone(),
                route,
                meter: segment.clone(),
                web: !built_in && web_allowed(ctx.rules_after_plan(), egress),
                // A run that spends the workspace's money borrows it in slices (contracts/spend.md),
                // reporting its spend so far: a woken lead's earlier turns' too.
                lending: ctx.spend.filter(|terms| terms.borrow).map(|terms| Lending {
                    lender: Arc::new(
                        ApiLender::new(self.api.clone(), &ctx.run.id)
                            .spent_before(carried_usage.spent_cents),
                    ),
                    slice_cents: terms.slice_cents,
                    waits: SpendWaits::default(),
                }),
            })
        });
        // The run file is written once the agent's working folder is known (below); the route
        // goes with it.
        let run_file_parts = (&opened, planned);
        // The workspace view, for task and chat runs alike: the person's tree, read on demand.
        let view = match (&self.view, &storage_url) {
            (Some(proxy), Some(storage_url)) if view_on => {
                crate::workspace_view::register(crate::workspace_view::ViewRun {
                    proxy: proxy.clone(),
                    api: self.api.clone(),
                    run_id: ctx.run.id.clone(),
                    workspace_id: ctx.workspace.id.clone(),
                    storage_url: storage_url.clone(),
                    write_under: ctx.folder.clone(),
                    // A helper changes only its scope's `write` paths (contracts/agent-swarms.md,
                    // "Scope"), spelled as its folder is: the view compares names as they are.
                    write_scope: ctx
                        .swarm
                        .as_ref()
                        .and_then(|swarm| swarm.scope())
                        .map(|scope| {
                            scope
                                .write
                                .iter()
                                .map(|path| {
                                    crate::workspace_view::spelled_under(
                                        ctx.folder.as_deref(),
                                        path,
                                    )
                                })
                                .collect()
                        })
                        .unwrap_or_default(),
                    callbacks: segment.clone(),
                    host: self.host_view.clone(),
                });
                true
            }
            _ => false,
        };
        // The attached images, read now, before the sandbox: for the first prompt
        // (contracts/agent-runs.md, "Images in a run").
        let images = attached_images(
            &ctx.attachments,
            storage_url.as_deref().map(|url| {
                StorageClient::new(
                    url,
                    Arc::new(StorageTokens::new(self.api.clone(), &ctx.run.id)),
                )
            }),
        )
        .await;
        // Where the agent works: the view's folder, or the copy's.
        let workdir = if view && self.host_view.is_some() {
            crate::host_view::workdir_for(ctx.folder.as_deref())
        } else if view {
            crate::workspace_view::workdir_for(ctx.folder.as_deref())
        } else {
            SANDBOX_WORKDIR.into()
        };
        let run_file = match run_file_parts {
            (Some(opened), Some(route)) if built_in => Some(built_in_run_file(
                &ctx,
                &route,
                &opened.token,
                &opened.base_url,
                &workdir,
                SandboxFiles::of(&ctx, view),
                crate::git_worktree::run_file_repos(
                    &checkouts,
                    &workdir,
                    crate::git_worktree::RepoRun::of(&ctx).push,
                ),
            )),
            _ => None,
        };
        let run = HarnessRun {
            run_id: ctx.run.id.clone(),
            // A coding agent is told about its checkouts after its instruction; the built-in
            // agent's prompt says it from its run file's `sandbox.repos` (contracts/builtin-agent.md,
            // "The repo section").
            instruction: crate::secrets::instruction_notes(
                &crate::git_worktree::instruction_notes(
                    &ctx.instruction,
                    if built_in { &[] } else { checkouts.as_slice() },
                    crate::git_worktree::RepoRun::of(&ctx),
                ),
                &secrets,
            ),
            workdir,
            // The proxy token stands in for the key; the base URL is the proxy's.
            model: HarnessModel {
                provider: ctx.model.provider.clone(),
                id: ctx.model.id.clone(),
                api_key: opened.as_ref().map(|opened| opened.token.clone()),
                base_url: opened.as_ref().map(|opened| opened.base_url.clone()),
                fast_id,
                images: crate::prices::sees_images(&ctx.model.provider, &ctx.model.id),
            },
            mcp_servers: vec![McpServer {
                name: OTTERFLO_SERVER.into(),
                url: {
                    // For the model proxy's `/mcp`, with run host names on (`run_hosts.rs`).
                    crate::run_hosts::register_mcp(&ctx.run.id, &ctx.mcp.token);
                    self.mcp_url.clone().unwrap_or_else(|| ctx.mcp.url.clone())
                },
                headers: vec![("Authorization".into(), format!("Bearer {}", ctx.mcp.token))],
            }],
            // While the run plans first, its agent's own config asks for every call whose rule
            // changes at approval, and the live rules answer (contracts/agent-runs.md, "Plan
            // first").
            rules: harness_rules(&match ctx.planning() {
                Some(after) => planning_rules(&planning_now(&ctx.rules), after),
                None => ctx.rules.clone(),
            }),
            live_rules: Some(segment.live_rules().clone()),
            files: match (&ctx.folder, storage_url) {
                (Some(folder), Some(storage_url)) => Some(HarnessFiles {
                    storage_url,
                    folder: folder.clone(),
                    tokens: Arc::new(StorageTokens::new(self.api.clone(), &ctx.run.id)),
                    retry: crate::workspace::DEFAULT_RETRY,
                }),
                // A chat run's view is the whole tree: paths under the mount are workspace paths.
                (None, Some(storage_url)) if view => Some(HarnessFiles {
                    storage_url,
                    folder: "/".into(),
                    tokens: Arc::new(StorageTokens::new(self.api.clone(), &ctx.run.id)),
                    retry: crate::workspace::DEFAULT_RETRY,
                }),
                _ => None,
            },
            // The internet only when the run's webfetch rule is Allowed, for every agent: the
            // rule it works by once any plan is approved (contracts/agent-runs.md, "Plan first").
            network: sandbox_network(ctx.rules_after_plan(), self.networks),
            labels: BTreeMap::from([(RUNNER_LABEL.to_string(), self.consumer.clone())]),
            run_file,
            // The built-in agent has the map in its run file (SHARED_KEYS).
            workspace_map: if built_in {
                None
            } else {
                ctx.workspace_map.clone()
            },
            agent_files: if built_in {
                None
            } else {
                ctx.agent_files.clone()
            },
            // A coding agent's copies of the run's skills (contracts/skills.md, "In a sandbox");
            // the built-in agent's guide lists them instead.
            skills: if built_in {
                None
            } else {
                crate::skills::for_run(&ctx.run.id, &ctx.skills)
            },
            // A machine's run works in its conversation's box there, not a session's sandbox.
            session: match (&self.sessions, &ctx.session) {
                _ if machine => None,
                (Some(sessions), Some(reference)) => Some(crate::sessions::RunSession::new(
                    reference.clone(),
                    sessions.clone(),
                )),
                _ => None,
            },
            images,
            // A lead's or a helper's turns go through the API (contracts/agent-swarms.md, "Runner
            // protocol"); a run without `swarm` ends with its agent's first answer, as always.
            swarm: ctx.swarm.as_ref().map(|context| crate::harness::RunSwarm {
                context: context.clone(),
                turns: Arc::new(crate::turns::RunTurns {
                    api: self.api.clone(),
                    segment: segment.clone(),
                    first: context.wake.as_ref().map_or(1, |wake| wake.turn.max(1)),
                    carried: carried_usage,
                    yield_after: self.helpers_yield,
                }),
                history: ctx.history.clone(),
            }),
            // People's messages while the agent works (contracts/agent-runs.md, "Messages while a run works").
            inbox: Some(segment.inbox()),
        };
        // A person's cloud machine: a place on it, woken, signed in, the conversation's box.
        let network = run.network;
        let on_machine = match (machine, crate::machines::service()) {
            (false, _) => Ok(()),
            (true, Some(machines)) => machines.open_run(&ctx, network, &segment.stop).await,
            (true, None) => Err(
                "This runner doesn't run cloud machines (MACHINES is off, or it doesn't use E2B)."
                    .into(),
            ),
        };
        let result = match on_machine {
            Ok(()) => {
                harness
                    .run(run, segment.clone(), segment.stop.clone())
                    .await
            }
            Err(message) => crate::harness::HarnessResult::new(Status::Failed, message),
        };
        if let (true, Some(machines)) = (machine, crate::machines::service()) {
            machines.close_run(&ctx.run.id).await;
        }
        crate::workspace_view::forget(&ctx.run.id);
        if let Some(view) = &self.view {
            view.close(&ctx.run.id);
        }
        // Hosts the registry proxy refused the run's sandbox go in its summary.
        let mut notes = result.notes.clone();
        if let Some(registry) = &self.registry {
            if crate::registry_proxy::has(&ctx.run.id)
                && let Some(note) =
                    crate::registry_proxy::refused_note(&registry.refused(&ctx.run.id))
            {
                notes.push(note);
            }
            registry.close(&ctx.run.id);
        }
        crate::registry_proxy::forget(&ctx.run.id);
        if let Some(opened) = &opened {
            self.proxy.close(&opened.token);
        }
        if let Some(git) = &self.git {
            git.close(&ctx.run.id);
        }
        crate::git_worktree::forget(&ctx.run.id);
        crate::git_changes::forget(&ctx.run.id);
        crate::run_hosts::forget(&ctx.run.id);
        crate::dep_cache::forget(&ctx.run.id);
        // Tokens and cost come from the proxy, which saw every call.
        segment.changed(&result.changed_files);
        segment.conflicted(&result.conflicts);
        segment.not_saved(
            &result.skipped,
            &result.deleted,
            result.save_error.as_deref(),
        );
        segment.noted(&notes);
        // Parked once the API said so: a stop after that is the API's to end the run with.
        if result.status == Status::Parked {
            return Ended::Parked;
        }
        if segment.stop.is_cancelled() || result.status == Status::Stopped {
            return Ended::Stopped;
        }
        match result.status {
            Status::Failed => Ended::Failed(if result.summary.is_empty() {
                format!("{} failed.", ctx.run.agent.name)
            } else {
                result.summary
            }),
            _ => Ended::Finished(result.summary),
        }
    }

    async fn finish(
        &self,
        ctx: &RunContext,
        segment: &Arc<Segment>,
        events: &Arc<EventSink>,
        result: Ended,
        carried: Option<&ParkedRun>,
    ) -> Ended {
        let reason = segment.stop_reason();
        let changed = segment.changed_files();
        let result = match (reason, result) {
            // The API made it wait for its helpers before the stop came: it ends the run itself
            // if the stop was for the run, and a parked run holds nothing a shutdown loses.
            (Some(_), Ended::Parked) => Ended::Parked,
            (Some(StopReason::Shutdown), _) => Ended::Failed(crate::records::interrupted_message(
                &ctx.run.agent.name,
                changed.len(),
            )),
            (Some(_), Ended::Failed(error)) => Ended::Failed(error),
            (Some(_), _) => Ended::Stopped,
            (None, result) => result,
        };
        segment.complete_message().await;
        // The run's totals: a woken lead's earlier turns and this claim's.
        let before = carried.map(|parked| parked.carried).unwrap_or_default();
        let usage = before.usage_with(segment.usage()).rounded();
        if result == Ended::Parked {
            self.park(ctx, segment, events, before, carried).await;
            return result;
        }
        let report = segment.save_report();
        let conflicts = report.conflicts.clone();
        let notes = segment.notes();
        // The harness's notes, then what save-back didn't do, after whatever the summary is.
        let explained = |text: &str| with_save_notes(&with_notes(text, &notes), &report);
        let (kind, mut data) = match &result {
            Ended::Failed(error) => {
                let error = crate::secrets::mask_text(&ctx.run.id, &explained(error)).into_owned();
                tracing::info!("Run {}: failed ({error})", ctx.run.id);
                (
                    "run.failed",
                    json!({ "error": error, "usage": usage, "changedFiles": changed, "conflicts": conflicts }),
                )
            }
            Ended::Stopped => {
                let summary = explained(&segment.stop_text());
                tracing::info!("Run {}: stopped", ctx.run.id);
                let mut data = json!({ "status": "stopped", "summary": summary, "usage": usage, "changedFiles": changed, "conflicts": conflicts });
                // A move's stop says what it pushed and what stays here (contracts/github.md, "Moving keeps the code").
                if let Some(report) = crate::git_worktree::take_moved_report(&ctx.run.id) {
                    data["pushed"] = json!(report.pushed);
                    data["unpushed"] = json!(report.unpushed);
                }
                ("run.finished", data)
            }
            Ended::Finished(summary) => {
                let base = if summary.trim().is_empty() {
                    segment.last_message()
                } else {
                    summary.clone()
                };
                let summary = explained(&finish_summary(&base, &changed));
                tracing::info!("Run {}: finished", ctx.run.id);
                (
                    "run.finished",
                    json!({ "status": "finished", "summary": summary, "usage": usage, "changedFiles": changed, "conflicts": conflicts }),
                )
            }
            Ended::Parked => unreachable!("a parked run sends no last event"),
        };
        // A woken lead that ended carries nothing on.
        if carried.is_some()
            && let Some(store) = &self.parked
            && let Err(error) = store.unpark(&ctx.run.id).await
        {
            tracing::warn!(
                "Run {}: could not forget what it carried: {error}",
                ctx.run.id
            );
        }
        // A run that failed as it moved reports no branches: nothing of the move is kept.
        crate::git_worktree::forget_moved(&ctx.run.id);
        // A machine run that ended at the plan's limit says which and when it resets.
        if kind == "run.failed"
            && let Some(limit) = crate::machines::take_plan_limit(&ctx.run.id)
        {
            data["planLimit"] = limit;
        }
        // Masked before it is kept to be sent again (contracts/secrets.md, "Masking").
        crate::secrets::mask_value(&ctx.run.id, &mut data);
        // The last event must reach the API, or the run would never end. One that still can't
        // be written is kept, and the runner tries it again before it forgets the run.
        if let Err(error) = events.send_final(kind, data.clone()).await {
            tracing::error!(
                "Run {}: could not send its last event ({error}); it will be tried again",
                ctx.run.id
            );
            self.undelivered
                .lock()
                .unwrap()
                .insert(ctx.run.id.clone(), (kind.to_string(), data));
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::{ApiError, ExpiredApproval, StorageToken};
    use crate::events::MemoryEvents;
    use crate::harness::{ApprovalRequest, Callbacks, HarnessEvent, HarnessResult, StepStatus};
    use crate::protocol::{ContextModel, Decision};
    use crate::proxy::ProxyOptions;
    use crate::rules::Rule::{Allowed, Ask, Off};
    use crate::rules::rules;
    use crate::segment::Answer;
    use crate::segment::tests::RUN;
    use serde_json::Value;
    use std::time::Duration;
    use tokio_util::sync::CancellationToken;

    /// contracts/agent-runs.md, "Images in a run": the images among the attachments are read
    /// from storage and checked; others stay paths; what can't be sent says why.
    #[tokio::test]
    async fn reads_the_attached_images_and_says_why_one_cant_be_sent() {
        use crate::images::{AttachedImage, Attachment};
        use crate::storage::testing::{FakeStorage, tokens};
        let storage = FakeStorage::default();
        let png = crate::images::tests::png(1280, 720);
        let (shot, notes, fake, huge) = storage.with(|s| {
            (
                // A pasted image, in its chat's own root: read like any file, by its node.
                s.add_bytes(
                    "/Chat files c-1/Pasted image 2026-11-30 at 09.15.02.png",
                    &png,
                    "image/png",
                ),
                s.add_file("/General/notes.md", "# Notes"),
                s.add_bytes("/General/fake.png", b"not an image", "image/png"),
                s.add_bytes("/General/huge.png", &png, "image/png"),
            )
        });
        let url = storage.serve().await;
        let attachment = |id: &str, path: &str, media: &str, size: u64| Attachment {
            node_id: id.into(),
            path: path.into(),
            media_type: Some(media.into()),
            size: Some(size),
        };
        let attachments = vec![
            attachment(
                &shot,
                "/Chat files c-1/Pasted image 2026-11-30 at 09.15.02.png",
                "image/png",
                png.len() as u64,
            ),
            attachment(&notes, "/General/notes.md", "text/markdown", 7),
            attachment(&fake, "/General/fake.png", "image/png", 12),
            attachment(&huge, "/General/huge.png", "image/png", 7_200_000),
            attachment("gone", "/General/gone.png", "image/png", 10),
        ];
        let images =
            attached_images(&attachments, Some(StorageClient::new(&url, tokens(&["t"])))).await;
        assert_eq!(images.len(), 3, "{images:?}");
        let AttachedImage::Ready(ready) = &images[0] else {
            panic!("{images:?}")
        };
        assert_eq!(
            (ready.name.as_str(), ready.width, ready.height),
            ("Pasted image 2026-11-30 at 09.15.02.png", 1280, 720)
        );
        // Too large by what storage says: not even read.
        assert_eq!(
            images[1],
            AttachedImage::NotShown {
                name: "huge.png".into(),
                reason: "it is 7.2 MB, and images go to the model up to 5 MiB".into()
            }
        );
        let AttachedImage::NotShown { name, reason } = &images[2] else {
            panic!("{images:?}")
        };
        assert_eq!(name, "gone.png");
        assert!(reason.starts_with("it couldn't be read ("), "{reason}");
        // No storage: each image says so.
        let none = attached_images(&attachments[..1], None).await;
        assert!(
            matches!(&none[0], AttachedImage::NotShown { reason, .. } if reason.contains("doesn't know where storage is"))
        );
    }

    fn context_model(
        provider: &str,
        id: &str,
        key: Option<&str>,
        base: Option<&str>,
    ) -> ContextModel {
        serde_json::from_value(
            json!({ "provider": provider, "id": id, "apiKey": key, "baseUrl": base }),
        )
        .unwrap()
    }

    #[test]
    fn sends_a_cloud_run_to_otterflo_clouds_gateway_with_its_token_for_every_provider() {
        let keys = DevKeys {
            anthropic: Some("sk-dev-anthropic".into()),
            openai: Some("sk-dev-openai".into()),
        };
        let route = |model: Value| {
            proxy_route(
                &serde_json::from_value(model).unwrap(),
                &keys,
                "https://api.anthropic.com",
                Some(&ModelRef {
                    provider: "anthropic".into(),
                    id: "claude-haiku-5-5".into(),
                }),
            )
        };
        let anthropic = route(json!({ "provider": "anthropic", "id": "claude-sonnet-5-5", "apiKey": "ofcm_run", "baseUrl": "https://api.otterflo.example/models/anthropic", "providerId": "cloud", "keyUnreadable": false })).unwrap();
        assert_eq!(
            (
                anthropic.api,
                anthropic.base_url.as_str(),
                anthropic.api_key.as_deref(),
                anthropic.cloud,
                anthropic.fast_model.as_deref()
            ),
            (
                ProxyApi::Anthropic,
                "https://api.otterflo.example/models/anthropic",
                Some("ofcm_run"),
                true,
                Some("claude-haiku-5-5")
            )
        );
        let openai = route(json!({ "provider": "openai", "id": "gpt-6.2-sol", "apiKey": "ofcm_run", "baseUrl": "https://api.otterflo.example/models/openai/v1", "providerId": "cloud" })).unwrap();
        assert_eq!(
            (
                openai.api,
                openai.base_url.as_str(),
                openai.api_key.as_deref()
            ),
            (
                ProxyApi::OpenAi,
                "https://api.otterflo.example/models/openai/v1",
                Some("ofcm_run")
            )
        );
        // Never the development key, and nothing without the cloud's token and address.
        assert_eq!(
            route(json!({ "provider": "anthropic", "id": "claude-sonnet-5-5", "apiKey": null, "baseUrl": "https://api.otterflo.example/models/anthropic", "providerId": "cloud" })).unwrap_err(),
            "Otterflo Cloud gave this run no token for its models. Start the run again."
        );
        assert!(route(json!({ "provider": "anthropic", "id": "claude-sonnet-5-5", "apiKey": "ofcm_run", "baseUrl": null, "providerId": "cloud" })).is_err());
        assert!(route(json!({ "provider": "mistral", "id": "mistral-large-4", "apiKey": "ofcm_run", "baseUrl": "https://x.example", "providerId": "cloud" })).unwrap_err().starts_with("Otterflo Cloud doesn't serve Mistral models"));
        // Any other run isn't the cloud's.
        assert!(!route(json!({ "provider": "anthropic", "id": "claude-sonnet-5-5", "apiKey": "sk-ws", "providerId": "p1" })).unwrap().cloud);
    }

    #[test]
    fn keeps_the_development_key_to_runs_no_workspace_provider_serves() {
        let keys = DevKeys {
            anthropic: Some("sk-dev-anthropic".into()),
            openai: Some("sk-dev-openai".into()),
        };
        let route = |model: Value| {
            proxy_route(
                &serde_json::from_value(model).unwrap(),
                &keys,
                "https://api.anthropic.com",
                None,
            )
        };
        // No provider and no address of its own: the development key.
        let fallback = route(
            json!({ "provider": "openai", "id": "gpt-6.2-sol", "apiKey": null, "baseUrl": null, "providerId": null, "keyUnreadable": false }),
        );
        assert_eq!(fallback.unwrap().api_key.as_deref(), Some("sk-dev-openai"));
        // A provider the workspace added, without a key: not the server's key.
        let added = route(
            json!({ "provider": "anthropic", "id": "claude-sonnet-5-5", "apiKey": null, "baseUrl": null, "providerId": "5f0e2c1a-0000-4000-8000-000000000001", "keyUnreadable": false }),
        );
        assert_eq!(
            added.unwrap_err(),
            "There is no Anthropic key for this workspace. An owner or admin can add Anthropic under model providers."
        );
        // A custom address never gets the server's key, with or without a provider id.
        for provider_id in [json!(null), json!("5f0e2c1a-0000-4000-8000-000000000002")] {
            let custom = route(
                json!({ "provider": "openai", "id": "gpt-6.2-sol", "apiKey": null, "baseUrl": "https://llm-proxy.example.com/v1", "providerId": provider_id }),
            );
            assert!(custom.unwrap_err().starts_with("There is no OpenAI key"));
            let compatible = route(json!({ "provider": "openai-compatible", "id": "llama", "baseUrl": "https://llm.example.com/v1", "providerId": provider_id })).unwrap();
            assert_eq!(
                (compatible.base_url.as_str(), compatible.api_key),
                ("https://llm.example.com/v1", None)
            );
        }
        // The workspace's own key wins either way.
        let own = route(json!({ "provider": "openai", "id": "gpt-6.2-sol", "apiKey": "sk-ws", "baseUrl": "https://llm-proxy.example.com/v1", "providerId": "5f0e2c1a-0000-4000-8000-000000000002" })).unwrap();
        assert_eq!(
            (own.base_url.as_str(), own.api_key.as_deref()),
            ("https://llm-proxy.example.com/v1", Some("sk-ws"))
        );
        // A key the server can't read fails the run, plainly.
        let unreadable = route(
            json!({ "provider": "anthropic", "id": "claude-sonnet-5-5", "apiKey": null, "baseUrl": null, "providerId": "5f0e2c1a-0000-4000-8000-000000000001", "keyUnreadable": true }),
        );
        assert_eq!(
            unreadable.unwrap_err(),
            "The Anthropic key saved for this workspace can't be read on this server. An owner or admin can add it again under model providers."
        );
        // Contexts from before the fields existed read as no provider and a readable key.
        let older: ContextModel =
            serde_json::from_value(json!({ "provider": "openai", "id": "gpt-6.2-sol" })).unwrap();
        assert_eq!((older.provider_id, older.key_unreadable), (None, false));
        let debug = format!(
            "{:?}",
            context_model("openai", "gpt-6.2-sol", Some("sk-secret"), None)
        );
        assert!(!debug.contains("sk-secret") && debug.contains("key_unreadable: false"));
    }

    #[test]
    fn routes_a_remote_runners_calls_with_its_own_keys_only() {
        let keys = LocalKeys {
            anthropic: Some("sk-local-anthropic".into()),
            compatible_url: Some("http://127.0.0.1:11434/v1".into()),
            ..LocalKeys::default()
        };
        let route = |model: Value| {
            remote_route(
                &serde_json::from_value(model).unwrap(),
                &keys,
                "https://api.anthropic.com",
                None,
            )
        };
        // Its own key, whatever the context says (the API sends none to a remote runner).
        let anthropic = route(json!({ "provider": "anthropic", "id": "claude-sonnet-5-5", "apiKey": "sk-should-not-be-here", "baseUrl": "https://elsewhere.example", "providerId": "p1" })).unwrap();
        assert_eq!(
            (anthropic.base_url.as_str(), anthropic.api_key.as_deref()),
            ("https://api.anthropic.com", Some("sk-local-anthropic"))
        );
        // Its local endpoint for OpenAI-compatible models.
        let local = route(json!({ "provider": "openai-compatible", "id": "llama3.3:70b", "baseUrl": "https://elsewhere.example/v1" })).unwrap();
        assert_eq!(
            (local.base_url.as_str(), local.api_key),
            ("http://127.0.0.1:11434/v1", None)
        );
        // A provider it has no key for says which setting to add.
        assert_eq!(
            route(json!({ "provider": "openai", "id": "gpt-6.2-sol", "apiKey": "sk-ws" }))
                .unwrap_err(),
            "This runner has no OpenAI key. Set OPENAI_API_KEY on the runner's machine."
        );
        assert_eq!(
            route(json!({ "provider": "mistral", "id": "mistral-large" })).unwrap_err(),
            "This runner has no Mistral key. Set MISTRAL_API_KEY on the runner's machine."
        );
        let none = LocalKeys::default();
        assert_eq!(
            remote_route(
                &serde_json::from_value(json!({ "provider": "openai-compatible", "id": "m", "baseUrl": "http://llm:8000/v1" })).unwrap(),
                &none,
                "https://api.anthropic.com",
                None
            )
            .unwrap_err(),
            "This runner has no OpenAI-compatible endpoint. Set OPENAI_COMPATIBLE_URL on the runner's machine."
        );
        assert!(none.providers().is_empty());
        assert_eq!(
            LocalKeys {
                google: Some("g".into()),
                mistral: Some("m".into()),
                ..LocalKeys::default()
            }
            .providers(),
            vec!["mistral".to_string(), "google".to_string()]
        );
    }

    #[test]
    fn routes_model_calls_to_the_provider_with_the_workspace_key_or_the_development_key() {
        let keys = DevKeys {
            anthropic: Some("sk-dev-anthropic".into()),
            openai: Some("sk-dev-openai".into()),
        };
        let anthropic = proxy_route(
            &context_model("anthropic", "claude-sonnet-5-5", Some("sk-ws"), None),
            &keys,
            "https://api.anthropic.com",
            None,
        )
        .unwrap();
        assert_eq!(
            (
                anthropic.api,
                anthropic.base_url.as_str(),
                anthropic.api_key.as_deref()
            ),
            (
                ProxyApi::Anthropic,
                "https://api.anthropic.com",
                Some("sk-ws")
            )
        );
        let openai = proxy_route(
            &context_model("openai", "gpt-6.2-sol", None, None),
            &keys,
            "x",
            None,
        )
        .unwrap();
        assert_eq!(
            (openai.base_url.as_str(), openai.api_key.as_deref()),
            ("https://api.openai.com/v1", Some("sk-dev-openai"))
        );
        assert_eq!(
            proxy_route(
                &context_model("mistral", "mistral-large-4", Some("k"), None),
                &DevKeys::default(),
                "x",
                None
            )
            .unwrap()
            .base_url,
            "https://api.mistral.ai/v1"
        );
        let local = proxy_route(
            &context_model(
                "openai-compatible",
                "llama",
                None,
                Some("http://localhost:11434/v1"),
            ),
            &DevKeys::default(),
            "x",
            None,
        )
        .unwrap();
        assert_eq!(
            (local.base_url.as_str(), local.api_key),
            ("http://localhost:11434/v1", None)
        );
        let no_key = proxy_route(
            &context_model("anthropic", "x", None, None),
            &DevKeys::default(),
            "x",
            None,
        )
        .unwrap_err();
        assert_eq!(
            no_key,
            "There is no Anthropic key for this workspace. An owner or admin can add Anthropic under model providers."
        );
        // Google through its OpenAI-compatible API, with the workspace's key only.
        let google = proxy_route(
            &context_model("google", "gemini-4-hydrogen", Some("k"), None),
            &keys,
            "x",
            None,
        )
        .unwrap();
        assert_eq!(
            (
                google.api,
                google.base_url.as_str(),
                google.api_key.as_deref()
            ),
            (ProxyApi::OpenAi, GOOGLE_OPENAI_URL, Some("k"))
        );
        let keyless = proxy_route(
            &context_model("google", "gemini-4-hydrogen", None, None),
            &keys,
            "x",
            None,
        );
        assert_eq!(
            keyless.unwrap_err(),
            "There is no Google key for this workspace. An owner or admin can add Google under model providers."
        );
        let bedrock = proxy_route(
            &context_model("bedrock", "m", Some("k"), None),
            &keys,
            "x",
            None,
        );
        assert!(
            bedrock
                .unwrap_err()
                .starts_with("Otterflo can't call bedrock models")
        );
        assert_eq!(
            proxy_route(
                &context_model("anthropic", "x", Some("k"), None),
                &DevKeys::default(),
                "http://127.0.0.1:9997",
                None
            )
            .unwrap()
            .base_url,
            "http://127.0.0.1:9997"
        );
    }

    /// A routing table (contracts/model-routing.md, "The routing table") over Anthropic, OpenAI
    /// (on the workspace's own endpoint), Google and Mistral; the context has no Mistral key.
    fn routing_json(openai_base: &str) -> Value {
        json!({
            "classes": ["quick", "analysis", "vision"],
            "table": {
                "quick": { "low": [
                    { "provider": "anthropic", "id": "claude-haiku-5-5", "thinking": "low", "images": true },
                    { "provider": "mistral", "id": "mistral-small-2603", "thinking": null, "images": true }
                ] },
                "analysis": {
                    "high": [
                        { "provider": "openai", "id": "gpt-6.1-terra", "thinking": "high", "images": true },
                        { "provider": "google", "id": "gemini-4-carbon", "thinking": "high", "images": true }
                    ],
                    "low": [{ "provider": "mistral", "id": "mistral-large-4", "thinking": "low", "images": true }]
                },
                "vision": { "max": [{ "provider": "mistral", "id": "mistral-large-4", "thinking": "high", "images": true }] }
            },
            "default": { "provider": "openai", "id": "gpt-6.2-sol", "thinking": "medium", "images": true },
            "credentials": [
                { "provider": "anthropic", "apiKey": "sk-ant-real", "baseUrl": null, "providerId": "p-ant", "keyUnreadable": false, "prices": [] },
                { "provider": "openai", "apiKey": "sk-workspace-real-key", "baseUrl": openai_base, "providerId": "p-oai", "keyUnreadable": false,
                  "prices": [] },
                { "provider": "google", "apiKey": "sk-google-real", "baseUrl": null, "providerId": "p-goo", "keyUnreadable": false, "prices": [] }
            ],
            "classifier": { "provider": "typesafe", "id": "jev-latest", "api": "typesafe-system-one",
                            "baseUrl": "https://classifier.example.com/v1/", "apiKey": "ts-real", "centsPerCall": 0.2 }
        })
    }

    fn routing_of(value: Value) -> ContextRouting {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn builds_a_route_for_each_of_autos_models_it_can_serve() {
        let routing = routing_of(routing_json("https://llm.acme.example/v1"));
        let run_model = context_model(
            "openai",
            "gpt-6.2-sol",
            Some("sk-workspace-real-key"),
            Some("https://llm.acme.example/v1"),
        );
        let run = proxy_route(
            &run_model,
            &DevKeys::default(),
            "https://api.anthropic.com",
            None,
        )
        .unwrap();
        let routes = routed_routes(&routing, &run, false, |model| {
            proxy_route(
                model,
                &DevKeys::default(),
                "https://api.anthropic.com",
                None,
            )
        });
        let built: Vec<(String, String, ProxyApi, String, Option<String>)> = routes
            .iter()
            .map(|r| {
                (
                    r.provider.clone(),
                    r.model.clone(),
                    r.api,
                    r.base_url.clone(),
                    r.api_key.clone(),
                )
            })
            .collect();
        // In the table's order (by class); the run's own model is the run's route; Mistral has no key
        // in the context, so it is left out.
        assert_eq!(
            built,
            [
                (
                    "openai".into(),
                    "gpt-6.1-terra".into(),
                    ProxyApi::OpenAi,
                    "https://llm.acme.example/v1".into(),
                    Some("sk-workspace-real-key".into())
                ),
                (
                    "google".into(),
                    "gemini-4-carbon".into(),
                    ProxyApi::OpenAi,
                    GOOGLE_OPENAI_URL.into(),
                    Some("sk-google-real".into())
                ),
                (
                    "anthropic".into(),
                    "claude-haiku-5-5".into(),
                    ProxyApi::Anthropic,
                    "https://api.anthropic.com".into(),
                    Some("sk-ant-real".into())
                ),
            ]
        );
        assert!(
            routes
                .iter()
                .all(|r| r.fast_model.is_none() && r.routed.is_empty() && r.classifier.is_none())
        );
        // A remote runner serves what its own keys can, whatever the API sent.
        let local = LocalKeys {
            mistral: Some("sk-local-mistral".into()),
            ..LocalKeys::default()
        };
        let remote = routed_routes(&routing, &run, true, |model| {
            remote_route(model, &local, "https://api.anthropic.com", None)
        });
        let names: Vec<&str> = remote.iter().map(|r| r.model.as_str()).collect();
        assert_eq!(names, ["mistral-large-4", "mistral-small-2603"]);
        assert_eq!(remote[0].api_key.as_deref(), Some("sk-local-mistral"));
    }

    /// With private endpoints off, Auto's models on a private network are left out of the routes
    /// and the run file at start; with them on, they stay. The run's own model keeps its own check
    /// (`refused_endpoint`).
    #[tokio::test]
    async fn leaves_out_autos_models_on_private_endpoints_when_they_are_off() {
        let body = json!({
            "run": { "id": RUN, "agent": { "id": "otterflo", "name": "Otterflo", "harness": "otterflo" }, "status": "queued" },
            "instruction": "Hi",
            "model": { "provider": "anthropic", "id": "claude-sonnet-5-5", "apiKey": "sk-ant-real", "providerId": "p-ant" },
            "mcp": { "url": "http://api:4302/mcp", "token": "t" }, "budget": { "maxCostCents": 500, "maxMinutes": 30 },
            "person": { "userId": "u", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
            "routing": {
                "classes": ["analysis"],
                "table": { "analysis": { "high": [
                    { "provider": "openai", "id": "gpt-6.2-sol", "thinking": "high", "images": true },
                    { "provider": "openai-compatible", "id": "local-model", "thinking": "high", "images": false },
                    { "provider": "google", "id": "gemini-4-carbon", "thinking": "high", "images": true }
                ] } },
                "default": { "provider": "anthropic", "id": "claude-sonnet-5-5", "thinking": "high", "images": true },
                "credentials": [
                    { "provider": "anthropic", "apiKey": "sk-ant-real", "baseUrl": null, "providerId": "p-ant", "keyUnreadable": false, "prices": [] },
                    { "provider": "openai", "apiKey": "sk-oai-real", "baseUrl": "http://10.0.0.5/v1", "providerId": "p-oai", "keyUnreadable": false, "prices": [] },
                    { "provider": "openai-compatible", "apiKey": null, "baseUrl": "https://8.8.8.8/v1", "providerId": "p-loc", "keyUnreadable": false,
                      "prices": [{ "model": "local-model", "input": 1, "output": 2, "cachedInput": null }] },
                    { "provider": "google", "apiKey": "sk-goo-real", "baseUrl": null, "providerId": "p-goo", "keyUnreadable": false, "prices": [] }
                ]
            }
        });
        let ctx = RunContext::parse(body.to_string().as_bytes()).unwrap();
        let routing = ctx.routing.as_ref().unwrap();
        let started = |allow_private: bool| {
            let ctx = &ctx;
            async move {
                let mut run = proxy_route(
                    &ctx.model,
                    &DevKeys::default(),
                    "https://api.anthropic.com",
                    None,
                )
                .unwrap();
                run.routed = routed_routes(routing, &run, false, |model| {
                    proxy_route(
                        model,
                        &DevKeys::default(),
                        "https://api.anthropic.com",
                        None,
                    )
                });
                drop_private_routes(&mut run, routing, None, allow_private).await;
                let routed: Vec<String> = run.routed.iter().map(|r| r.model.clone()).collect();
                let file = built_in_run_file(
                    ctx,
                    &run,
                    "ofp_token",
                    "http://p",
                    SANDBOX_WORKDIR,
                    SandboxFiles::of(ctx, false),
                    Vec::new(),
                );
                let listed: Vec<String> = file["routing"]["table"]["analysis"]["high"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|c| c["id"].as_str().unwrap().to_string())
                    .collect();
                (routed, listed)
            }
        };
        // Off: OpenAI on 10.0.0.5 is left out; the public endpoint and Google's own address stay.
        let (routed, listed) = started(false).await;
        assert_eq!(routed, ["local-model", "gemini-4-carbon"]);
        assert_eq!(listed, ["local-model", "gemini-4-carbon"]);
        // On: every model stays.
        let (routed, listed) = started(true).await;
        assert_eq!(routed, ["gpt-6.2-sol", "local-model", "gemini-4-carbon"]);
        assert_eq!(listed, ["gpt-6.2-sol", "local-model", "gemini-4-carbon"]);

        // A remote runner checks its own OpenAI-compatible endpoint, not the API's addresses.
        let local = LocalKeys {
            openai: Some("sk-local-openai".into()),
            google: Some("sk-local-google".into()),
            compatible_url: Some("http://192.168.1.20:11434/v1".into()),
            ..LocalKeys::default()
        };
        let mut remote = remote_route(
            &ctx.model,
            &LocalKeys {
                anthropic: Some("sk-local-ant".into()),
                ..local.clone()
            },
            "https://api.anthropic.com",
            None,
        )
        .unwrap();
        remote.routed = routed_routes(routing, &remote, true, |model| {
            remote_route(model, &local, "https://api.anthropic.com", None)
        });
        drop_private_routes(&mut remote, routing, Some(&local), false).await;
        let names: Vec<&str> = remote.routed.iter().map(|r| r.model.as_str()).collect();
        assert_eq!(names, ["gpt-6.2-sol", "gemini-4-carbon"]);
    }

    #[test]
    fn routes_autos_cloud_models_to_the_gateway_at_the_clouds_prices() {
        let body = json!({
            "run": { "id": RUN, "agent": { "id": "otterflo", "name": "Otterflo", "harness": "otterflo" }, "status": "queued" },
            "instruction": "Hi",
            "model": { "provider": "anthropic", "id": "claude-sonnet-5-5", "apiKey": "ofcm_token", "baseUrl": "https://models.otterflo.example/anthropic", "providerId": "cloud" },
            "mcp": { "url": "http://api:4302/mcp", "token": "t" }, "budget": { "maxCostCents": 500, "maxMinutes": 30 },
            "person": { "userId": "u", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
            "routing": {
                "classes": ["quick"], "table": { "quick": { "low": [{ "provider": "openai", "id": "gpt-6-luna", "thinking": "low", "images": true }] } },
                "default": { "provider": "anthropic", "id": "claude-sonnet-5-5", "thinking": "low", "images": true },
                "credentials": [{ "provider": "openai", "apiKey": "ofcm_token", "baseUrl": "https://models.otterflo.example/openai/v1", "providerId": "cloud",
                                  "prices": [{ "model": "gpt-6-luna", "input": 0.3, "output": 1, "cachedInput": null }] }]
            }
        });
        let ctx = RunContext::parse(body.to_string().as_bytes()).unwrap();
        let run = proxy_route(&ctx.model, &DevKeys::default(), "x", None).unwrap();
        let routes = routed_routes(ctx.routing.as_ref().unwrap(), &run, false, |model| {
            proxy_route(model, &DevKeys::default(), "x", None)
        });
        assert_eq!(routes.len(), 1);
        assert!(routes[0].cloud);
        assert_eq!(
            routes[0].base_url,
            "https://models.otterflo.example/openai/v1"
        );
        assert!(routes[0].prices[0].over_table);
    }

    #[test]
    fn takes_a_classifier_only_with_its_wire_format_address_key_and_a_priced_model() {
        let routing = routing_of(routing_json("https://llm.acme.example/v1"));
        let classifier = classifier_route(&routing).unwrap();
        assert_eq!(
            (
                classifier.model.as_str(),
                classifier.price_model.as_str(),
                classifier.base_url.as_str()
            ),
            (
                "jev-latest",
                "jev-latest",
                "https://classifier.example.com/v1"
            )
        );
        assert!(!format!("{classifier:?}").contains("ts-real"));
        // OpenRouter's ids are priced as TypeSafe's; an older API's centsPerCall is ignored.
        for (id, price_model) in [
            ("typesafe/jev-1.14", "jev-1.14"),
            ("~typesafe/jev-latest", "jev-latest"),
        ] {
            let mut value = routing_json("x");
            value["classifier"]["id"] = json!(id);
            value["classifier"]["centsPerCall"] = json!(-1);
            let route = classifier_route(&routing_of(value)).unwrap();
            assert_eq!(
                (route.model.as_str(), route.price_model.as_str()),
                (id, price_model)
            );
        }
        for change in [
            json!({ "api": "openai" }),
            json!({ "apiKey": "" }),
            json!({ "baseUrl": " " }),
            // A model the price table doesn't have: no classifier, so no unpriced call.
            json!({ "id": "jev-9.9" }),
        ] {
            let mut value = routing_json("x");
            for (key, v) in change.as_object().unwrap() {
                value["classifier"][key] = v.clone();
            }
            assert!(classifier_route(&routing_of(value)).is_none(), "{change}");
        }
        let mut none = routing_json("x");
        none["classifier"] = Value::Null;
        assert!(classifier_route(&routing_of(none)).is_none());
    }

    #[test]
    fn writes_autos_table_into_the_run_file_through_the_proxy() {
        let body = json!({
            "run": { "id": RUN, "kind": "chat", "agent": { "id": "otterflo", "name": "Otterflo", "harness": "otterflo" }, "status": "queued" },
            "instruction": "Compare the quarters",
            "model": { "provider": "openai", "id": "gpt-6.2-sol", "apiKey": "sk-workspace-real-key", "baseUrl": "https://llm.acme.example/v1" },
            "mcp": { "url": "http://api:4302/mcp", "token": "ofr_secret" }, "budget": { "maxCostCents": 500, "maxMinutes": 30 },
            "person": { "userId": "u", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
            "effort": "xhigh",
            "routing": routing_json("https://llm.acme.example/v1"),
        });
        let ctx = RunContext::parse(body.to_string().as_bytes()).unwrap();
        let routing = ctx.routing.as_ref().unwrap();
        let mut run = proxy_route(
            &ctx.model,
            &DevKeys::default(),
            "https://api.anthropic.com",
            None,
        )
        .unwrap();
        run.routed = routed_routes(routing, &run, false, |m| {
            proxy_route(m, &DevKeys::default(), "https://api.anthropic.com", None)
        });
        run.classifier = classifier_route(routing);
        let file = built_in_run_file(
            &ctx,
            &run,
            "ofp_token",
            "http://models.otterflo.internal:4310",
            SANDBOX_WORKDIR,
            SandboxFiles::of(&ctx, false),
            Vec::new(),
        );
        assert_eq!(file["effort"], "xhigh");
        let entry = |provider: &str, id: &str, api: &str, thinking: Value| {
            json!({ "provider": provider, "id": id, "api": api, "baseUrl": "http://models.otterflo.internal:4310/v1",
                    "apiKey": "ofp_token", "thinking": thinking, "images": true })
        };
        // Mistral can't be served: its entries go, and so does a list or class left empty.
        assert_eq!(
            file["routing"],
            json!({
                "classes": ["quick", "analysis", "vision"],
                "table": {
                    "quick": { "low": [entry("anthropic", "claude-haiku-5-5", "anthropic", json!("low"))] },
                    "analysis": { "high": [
                        entry("openai", "gpt-6.1-terra", "openai", json!("high")),
                        entry("google", "gemini-4-carbon", "openai", json!("high"))
                    ] }
                },
                "default": entry("openai", "gpt-6.2-sol", "openai", json!("medium")),
                "classifier": { "provider": "typesafe", "id": "jev-latest", "api": "typesafe-system-one",
                                "baseUrl": "http://models.otterflo.internal:4310/v1", "apiKey": "ofp_token" },
            })
        );
        let text = file.to_string();
        for secret in [
            "sk-workspace-real-key",
            "sk-ant-real",
            "sk-google-real",
            "ts-real",
            "ofr_secret",
        ] {
            assert!(!text.contains(secret), "a key is in the run file");
        }
        // Without a default the proxy serves, the agent works on its model alone.
        let mut other = body.clone();
        other["routing"]["default"] = json!({ "provider": "mistral", "id": "mistral-large-4", "thinking": null, "images": true });
        let ctx = RunContext::parse(other.to_string().as_bytes()).unwrap();
        assert!(
            built_in_run_file(
                &ctx,
                &run,
                "ofp_token",
                "http://p",
                SANDBOX_WORKDIR,
                SandboxFiles::of(&ctx, false),
                Vec::new(),
            )
            .get("routing")
            .is_none()
        );
    }

    #[test]
    fn routes_the_agents_small_calls_to_the_fast_model_on_the_runs_provider() {
        let model = context_model("anthropic", "claude-sonnet-5-5", Some("sk-ws"), None);
        let fast = |provider: &str, id: &str| ModelRef {
            provider: provider.into(),
            id: id.into(),
        };
        let route = proxy_route(
            &model,
            &DevKeys::default(),
            "x",
            Some(&fast("anthropic", "claude-haiku-5-5")),
        )
        .unwrap();
        assert_eq!(
            (route.model.as_str(), route.fast_model.as_deref()),
            ("claude-sonnet-5-5", Some("claude-haiku-5-5"))
        );
        assert_eq!(
            proxy_route(
                &model,
                &DevKeys::default(),
                "x",
                Some(&fast("openai", "gpt-6-luna"))
            )
            .unwrap()
            .fast_model,
            None
        );
        assert_eq!(
            proxy_route(
                &model,
                &DevKeys::default(),
                "x",
                Some(&fast("anthropic", "claude-sonnet-5-5"))
            )
            .unwrap()
            .fast_model,
            None
        );
    }

    #[test]
    fn gives_the_internet_only_to_runs_whose_webfetch_rule_is_allowed_up_to_the_ceiling() {
        let on = Networks::PerRun { egress: true };
        let off = Networks::PerRun { egress: false };
        assert_eq!(
            sandbox_network(&rules(&[("webfetch", Allowed)]), on),
            SandboxNetwork::Egress
        );
        assert_eq!(
            sandbox_network(&rules(&[("*", Allowed)]), on),
            SandboxNetwork::Egress
        );
        assert_eq!(
            sandbox_network(&rules(&[("webfetch", Ask)]), on),
            SandboxNetwork::Internal
        );
        assert_eq!(sandbox_network(&Rules::new(), on), SandboxNetwork::Internal);
        assert_eq!(
            sandbox_network(&rules(&[("*", Allowed), ("webfetch", Off)]), on),
            SandboxNetwork::Internal
        );
        // The server's setting is the ceiling.
        assert_eq!(
            sandbox_network(&rules(&[("webfetch", Allowed)]), off),
            SandboxNetwork::Internal
        );
        // A runner on the host reaches its sandboxes through egress only.
        assert_eq!(
            sandbox_network(&rules(&[("webfetch", Off)]), Networks::EgressOnly),
            SandboxNetwork::Egress
        );
        assert!(web_allowed(&rules(&[("webfetch", Allowed)]), true));
        assert!(!web_allowed(&rules(&[("webfetch", Allowed)]), false));
        assert!(!web_allowed(&rules(&[("webfetch", Ask)]), true));
    }

    #[tokio::test]
    async fn sends_a_last_event_again_and_forgets_the_run_only_once_it_is_stored() {
        use crate::records::{MemoryStore, RunRecord, RunStore};
        let store = MemoryStore::default();
        let record = RunRecord {
            run_id: RUN.into(),
            owner: "runner-test".into(),
            agent: "OpenCode".into(),
            harness: "opencode".into(),
            started_at: 0,
            lease: None,
        };
        store.open(&record).await.unwrap();
        let writer = crate::events::tests::Flaky::default();
        writer
            .failing
            .lock()
            .unwrap()
            .insert("run.finished".into(), 1);
        let undelivered = Mutex::new(HashMap::from([(
            RUN.to_string(),
            (
                "run.finished".to_string(),
                json!({ "status": "finished", "summary": "Done.\u{0}" }),
            ),
        )]));
        // Redis is still down: the event waits, and so does the run's record.
        assert!(redeliver(&undelivered, &writer, &store).await.is_empty());
        assert_eq!(store.list().await.unwrap(), [record]);
        assert!(undelivered.lock().unwrap().contains_key(RUN));
        // It is back: the event goes out, made safe, and the run is forgotten.
        assert_eq!(redeliver(&undelivered, &writer, &store).await, [RUN]);
        assert!(store.list().await.unwrap().is_empty());
        assert!(undelivered.lock().unwrap().is_empty());
        assert_eq!(writer.memory.of(RUN)[0].1["summary"], "Done.");
    }

    #[tokio::test(start_paused = true)]
    async fn ends_a_run_that_cannot_start_and_keeps_the_event_when_it_cannot_go_out() {
        let setup = setup(Box::new(|_run, _callbacks, _stop| {
            Box::pin(async { unreachable!("a run that can't start starts nothing") })
        }))
        .await;
        assert!(
            setup
                .coding
                .fail_unstartable(RUN, "Alex Morgan is no longer in this workspace.")
                .await
        );
        let events = setup.memory.of(RUN);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].0, "run.failed");
        assert_eq!(
            events[0].1["error"],
            "The run could not start: Alex Morgan is no longer in this workspace."
        );
        // Redis stays down past every try.
        let writer = Arc::new(crate::events::tests::Flaky::default());
        writer
            .failing
            .lock()
            .unwrap()
            .insert("run.failed".into(), usize::MAX);
        let coding = Coding {
            writer: writer.clone(),
            ..setup.coding
        };
        assert!(
            !coding
                .fail_unstartable("run-2", "The API is out of reach.")
                .await
        );
        assert_eq!(coding.undelivered.lock().unwrap()["run-2"].0, "run.failed");
    }

    #[test]
    fn sums_up_a_run() {
        assert_eq!(
            finish_summary("Updated the plan.\n\nDetails follow.", &[]),
            "Updated the plan."
        );
        assert_eq!(
            finish_summary("", &["/General/a.md".into()]),
            "Done. Changed /General/a.md."
        );
        assert_eq!(
            finish_summary("", &["/a".into(), "/b".into()]),
            "Done. Changed 2 files."
        );
        assert_eq!(finish_summary("", &[]), "Done.");
        assert_eq!(finish_summary(&"x".repeat(400), &[]).chars().count(), 280);
        assert_eq!(finish_summary(&"🦦".repeat(400), &[]).chars().count(), 280);
        assert_eq!(with_conflicts("Done.", &[]), "Done.");
        assert_eq!(
            with_conflicts("Done.", &["/a.md".into()]),
            "Done. Not saved, because someone else changed it during the run: /a.md."
        );
        assert_eq!(
            with_conflicts("Done.", &["/a.md".into(), "/b.md".into()]),
            "Done. Not saved, because someone else changed them during the run: 2 files."
        );
        // What save-back didn't do follows the summary, whatever the agent wrote.
        let report = SaveReport {
            conflicts: vec!["/Data/plan.md".into()],
            skipped: vec![
                ("/Data/export.csv".into(), "Larger than 100 MiB.".into()),
                (
                    "/Data/locked.md".into(),
                    "It could not be read in the sandbox.".into(),
                ),
            ],
            deleted: vec![
                "/Data/a.md".into(),
                "/Data/b.md".into(),
                "/Data/c.md".into(),
                "/Data/d.md".into(),
            ],
            save_error: None,
        };
        let summary = finish_summary("Exported the data.\n\nIt took a while.", &[]);
        assert_eq!(
            with_save_notes(&summary, &report),
            "Exported the data. Not saved, because someone else changed it during the run: /Data/plan.md. \
Not saved: /Data/export.csv (Larger than 100 MiB) and /Data/locked.md (It could not be read in the sandbox). \
Deleted in the sandbox but kept in the workspace: /Data/a.md, /Data/b.md, /Data/c.md and 1 more."
        );
        let failed = SaveReport {
            save_error: Some("The storage service could not be reached. The run's sandbox is kept for an hour, so they can be recovered.".into()),
            ..SaveReport::default()
        };
        assert_eq!(
            with_save_notes("Stopped before it finished.", &failed),
            "Stopped before it finished. The changed files could not be saved: The storage service could not be reached. The run's sandbox is kept for an hour, so they can be recovered."
        );
        assert_eq!(with_save_notes("Done.", &SaveReport::default()), "Done.");
    }

    #[test]
    fn takes_images_by_harness_id_and_reports_what_it_can_run() {
        let defaults = HashMap::from([(
            "opencode".to_string(),
            "otterflo-sandbox:opencode-2.3.2".to_string(),
        )]);
        assert_eq!(parse_images(None, &defaults), defaults);
        let images = parse_images(
            Some("opencode=registry.example.com/opencode:2.3.2, nonsense"),
            &defaults,
        );
        assert_eq!(images["opencode"], "registry.example.com/opencode:2.3.2");
        let reported = HashMap::from([
            ("opencode|runner-a".to_string(), "5000".to_string()),
            ("claude-code|runner-a".to_string(), "5000".to_string()),
            ("opencode|agents-x".to_string(), "500".to_string()),
            ("opencode|runner-b".to_string(), "5000".to_string()),
        ]);
        let (stale, set) = report_changes(
            &reported,
            &["opencode".into(), "sandbox:docker".into()],
            "runner-a",
            1000,
        );
        // Lapsed reports go, and this runner's own for what it can't run now.
        assert_eq!(stale, ["claude-code|runner-a", "opencode|agents-x"]);
        assert_eq!(set, ["opencode|runner-a", "sandbox:docker|runner-a"]);
    }

    // --- Whole runs with a fake harness: the proxy, approvals, budgets, stops and files ---------

    struct FakeApi {
        expired: Mutex<Vec<String>>,
        tokens: Mutex<usize>,
        /// `turn-ended`: each body as sent, and the answers, in order (finish once they run out).
        turns: Mutex<Vec<Value>>,
        answers: Mutex<std::collections::VecDeque<crate::api::TurnAnswer>>,
        /// The spend each borrow reported so far.
        borrows: Mutex<Vec<f64>>,
    }

    #[async_trait]
    impl Api for FakeApi {
        async fn context(&self, _run_id: &str) -> Result<RunContext, ApiError> {
            Err(ApiError {
                status: 404,
                message: "Run not found.".into(),
            })
        }
        async fn storage_token(&self, run_id: &str) -> Result<StorageToken, ApiError> {
            *self.tokens.lock().unwrap() += 1;
            let expires = (chrono::Utc::now() + chrono::Duration::minutes(10)).to_rfc3339();
            Ok(serde_json::from_value(
                json!({ "token": format!("storage-token-for-{run_id}"), "expiresAt": expires }),
            )
            .unwrap())
        }
        async fn expire_approval(
            &self,
            _run_id: &str,
            approval_id: &str,
        ) -> Result<ExpiredApproval, ApiError> {
            self.expired.lock().unwrap().push(approval_id.into());
            Ok(ExpiredApproval {
                status: "expired".into(),
                decision: None,
                message: None,
                expired: 1,
            })
        }
        /// Every secret asked for, with a value made from its reference.
        async fn secret_values(
            &self,
            _run_id: &str,
            refs: &[String],
        ) -> Result<crate::secrets::SecretValues, ApiError> {
            let secrets: Vec<Value> = refs
                .iter()
                .map(|r| json!({ "name": "IGNORED", "valueRef": r, "value": format!("{r}-value-0123456789") }))
                .collect();
            Ok(serde_json::from_value(json!({ "secrets": secrets, "refused": [] })).unwrap())
        }
        async fn turn_ended(
            &self,
            _run_id: &str,
            ended: &crate::api::TurnEnded,
        ) -> Result<crate::api::TurnAnswer, ApiError> {
            self.turns
                .lock()
                .unwrap()
                .push(serde_json::to_value(ended).unwrap());
            Ok(self
                .answers
                .lock()
                .unwrap()
                .pop_front()
                .unwrap_or(crate::api::TurnAnswer::Finish))
        }
        async fn borrow_spend(
            &self,
            _run_id: &str,
            spent_cents: f64,
            _min_cents: f64,
            want_cents: f64,
        ) -> Result<crate::api::SpendGrant, crate::api::BorrowError> {
            self.borrows.lock().unwrap().push(spent_cents);
            Ok(crate::api::SpendGrant {
                granted_cents: want_cents,
                borrowed_cents: want_cents,
                held_cents: want_cents,
            })
        }
    }

    /// Approvals answered from a channel the test controls.
    struct TestApprovals {
        api: Arc<FakeApi>,
        answer: Mutex<Option<Answer>>,
    }

    #[async_trait]
    impl Approvals for TestApprovals {
        async fn wait(&self, _approval_id: &str, cancel: CancellationToken) -> Option<Answer> {
            if let Some(answer) = self.answer.lock().unwrap().clone() {
                return Some(answer);
            }
            cancel.cancelled().await;
            None
        }
        async fn expire(
            &self,
            run_id: &str,
            approval_id: &str,
        ) -> Result<ExpiredApproval, ApiError> {
            self.api.expire_approval(run_id, approval_id).await
        }
    }

    type Script = Box<
        dyn Fn(
                HarnessRun,
                Arc<dyn Callbacks>,
                CancellationToken,
            ) -> futures::future::BoxFuture<'static, HarnessResult>
            + Send
            + Sync,
    >;

    struct ScriptedHarness {
        script: Script,
        seen: Mutex<Option<HarnessRun>>,
    }

    #[async_trait]
    impl Harness for ScriptedHarness {
        fn id(&self) -> &str {
            "opencode"
        }
        fn image(&self) -> &str {
            "otterflo-sandbox:test"
        }
        async fn run(
            &self,
            run: HarnessRun,
            callbacks: Arc<dyn Callbacks>,
            stop: CancellationToken,
        ) -> HarnessResult {
            *self.seen.lock().unwrap() = Some(run.clone());
            (self.script)(run, callbacks, stop).await
        }
    }

    /// The calls a fake model got: the authorization header and the body.
    type Calls = Arc<Mutex<Vec<(Option<String>, Value)>>>;

    /// A model provider for the proxy: Chat Completions with fixed usage.
    async fn fake_model(usage: Value) -> (String, Calls) {
        let calls: Calls = Arc::default();
        let seen = calls.clone();
        let app = axum::Router::new().fallback(
            move |headers: axum::http::HeaderMap, body: axum::body::Bytes| {
                let seen = seen.clone();
                let usage = usage.clone();
                async move {
                    let auth = headers
                        .get("authorization")
                        .and_then(|v| v.to_str().ok())
                        .map(str::to_string);
                    seen.lock()
                        .unwrap()
                        .push((auth, serde_json::from_slice(&body).unwrap_or(Value::Null)));
                    axum::Json(json!({ "id": "chatcmpl-1", "choices": [], "usage": usage }))
                }
            },
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!(
            "http://127.0.0.1:{}/v1",
            listener.local_addr().unwrap().port()
        );
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (url, calls)
    }

    struct Setup {
        coding: Coding,
        memory: Arc<MemoryEvents>,
        api: Arc<FakeApi>,
        harness: Arc<ScriptedHarness>,
    }

    async fn setup(script: Script) -> Setup {
        let memory = Arc::new(MemoryEvents::default());
        let api = Arc::new(FakeApi {
            expired: Mutex::default(),
            tokens: Mutex::new(0),
            turns: Mutex::default(),
            answers: Mutex::default(),
            borrows: Mutex::default(),
        });
        let proxy = Arc::new(
            ModelProxy::start(ProxyOptions {
                host: "127.0.0.1".into(),
                port: 0,
                public_url: None,
                allow_private: true,
                relay: None,
            })
            .await
            .unwrap(),
        );
        let harness = Arc::new(ScriptedHarness {
            script,
            seen: Mutex::new(None),
        });
        let coding = Coding {
            api: api.clone(),
            writer: memory.clone(),
            proxy,
            harnesses: Mutex::new(HashMap::from([(
                "opencode".to_string(),
                harness.clone() as Arc<dyn Harness>,
            )])),
            keys: DevKeys::default(),
            local_keys: None,
            anthropic_url: "https://api.anthropic.com".into(),
            mcp_url: Some("http://mcp.otterflo.internal/mcp".into()),
            storage_url: None,
            networks: Networks::PerRun { egress: false },
            allow_private: true,
            consumer: "runner-test".into(),
            undelivered: Mutex::default(),
            sessions: None,
            git: None,
            server_repos: false,
            view: None,
            host_view: None,
            registry: None,
            helpers_yield: crate::turns::DEFAULT_YIELD,
            parked: None,
        };
        Setup {
            coding,
            memory,
            api,
            harness,
        }
    }

    fn context(base_url: &str, budget: (f64, f64), timeout: f64) -> Arc<RunContext> {
        let body = json!({
            "run": { "id": RUN, "workspaceId": "w", "kind": "task", "agent": { "id": "opencode", "name": "OpenCode", "harness": "opencode" }, "status": "queued" },
            "instruction": "Work on the task MKT-1: Draft launch emails",
            "model": { "provider": "openai", "id": "gpt-6.2-sol", "apiKey": "sk-workspace-real-key", "baseUrl": base_url },
            "mcp": { "url": "http://api:4302/mcp", "token": format!("ofr_test.{RUN}") },
            "rules": { "write_file": "allowed", "restore_version": "off", "shell": "ask", "*": "ask" },
            "budget": { "maxCostCents": budget.0, "maxMinutes": budget.1 },
            "person": { "userId": "b7c1a3e0-0000-4000-8000-000000000001", "name": "Alex Morgan" },
            "workspace": { "id": "w", "name": "Acme" },
            "folder": "/Marketing/Spring launch", "storageUrl": "http://storage.test",
            "fastModel": { "provider": "openai", "id": "gpt-6-luna" }, "approvalTimeoutSeconds": timeout,
            "workspaceMap": "# Workspace map\n",
        });
        Arc::new(RunContext::parse(body.to_string().as_bytes()).unwrap())
    }

    async fn call_model(run: &HarnessRun, model: &str) -> u16 {
        reqwest::Client::new()
            .post(format!(
                "{}/chat/completions",
                run.model.base_url.as_deref().unwrap()
            ))
            .bearer_auth(run.model.api_key.as_deref().unwrap())
            .body(json!({ "model": model, "max_tokens": 100, "messages": [] }).to_string())
            .send()
            .await
            .unwrap()
            .status()
            .as_u16()
    }

    fn kinds(events: &[(String, Value)]) -> Vec<String> {
        events
            .iter()
            .map(|(kind, _)| kind.clone())
            .filter(|kind| kind != "message.delta")
            .collect()
    }

    #[tokio::test]
    async fn runs_a_coding_agent_through_the_proxy_with_an_approval_files_usage_and_conflicts() {
        let (model_url, calls) =
            fake_model(json!({ "prompt_tokens": 1000, "completion_tokens": 100 })).await;
        let setup = setup(Box::new(|run, callbacks, _stop| {
            Box::pin(async move {
                let token = run.files.as_ref().unwrap().tokens.token().await.unwrap();
                assert!(token.starts_with("storage-token-for-"));
                callbacks.event(HarnessEvent::Delta("Let me check the tests. ".into()));
                assert_eq!(call_model(&run, "whatever-the-agent-likes").await, 200);
                callbacks.event(HarnessEvent::StepStarted {
                    step_id: "s1".into(),
                    name: "shell".into(),
                    server: "sandbox".into(),
                    title: "Run npm test".into(),
                    input: Some(
                        json!({ "command": "npm test", "cwd": "/Marketing/Spring launch" }),
                    ),
                    paths: Vec::new(),
                    parent: None,
                });
                let request = ApprovalRequest {
                    tool: "shell".into(),
                    title: "Run npm test".into(),
                    details: "It runs in the sandbox.".into(),
                    input: json!({ "command": "npm test", "apiKey": "sk-oops" }),
                };
                let answer = callbacks.request_approval(request).await.unwrap();
                assert_eq!(answer.decision, Decision::AllowOnce);
                callbacks.event(HarnessEvent::StepFinished {
                    step_id: "s1".into(),
                    status: StepStatus::Ok,
                    summary: "Done".into(),
                    paths: Vec::new(),
                });
                callbacks.event(HarnessEvent::Delta("Drafted the three emails.".into()));
                HarnessResult {
                    status: Status::Finished,
                    summary: "Drafted the three emails.".into(),
                    changed_files: vec!["/Marketing/Spring launch/emails.md".into()],
                    conflicts: vec!["/Marketing/Spring launch/plan.md".into()],
                    skipped: vec![],
                    deleted: vec![],
                    save_error: None,
                    notes: vec![],
                }
            })
        }))
        .await;
        let approvals = Arc::new(TestApprovals {
            api: setup.api.clone(),
            answer: Mutex::new(Some(Answer {
                decision: Decision::AllowOnce,
                message: None,
            })),
        });
        let ended = setup
            .coding
            .run(context(&model_url, (500.0, 30.0), 300.0), approvals, |_| {})
            .await;
        assert_eq!(ended, Ended::Finished("Drafted the three emails.".into()));
        let events = setup.memory.of(RUN);
        // The text before an approval makes one message, the text after it another.
        assert_eq!(
            kinds(&events),
            [
                "run.started",
                "step.started",
                "message.completed",
                "approval.requested",
                "step.finished",
                "message.completed",
                "run.finished"
            ]
        );
        let card = &events
            .iter()
            .find(|(k, _)| k == "approval.requested")
            .unwrap()
            .1["approval"];
        assert_eq!(
            card["input"],
            json!({ "command": "npm test", "apiKey": "[removed]" })
        );
        let (_, finished) = events.last().unwrap();
        // 1,000 input and 100 output tokens of gpt-6.2-sol: 0.2 + 0.1 cents.
        assert_eq!(
            *finished,
            json!({
                "status": "finished",
                "summary": "Drafted the three emails. Not saved, because someone else changed it during the run: /Marketing/Spring launch/plan.md.",
                "usage": { "inputTokens": 1000, "outputTokens": 100, "costCents": 0.3 },
                "changedFiles": ["/Marketing/Spring launch/emails.md"],
                "conflicts": ["/Marketing/Spring launch/plan.md"],
            })
        );
        // The provider got the workspace's key and the run's model; the sandbox only had the proxy token.
        let run = setup.harness.seen.lock().unwrap().clone().unwrap();
        let calls = calls.lock().unwrap().clone();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].0.as_deref(), Some("Bearer sk-workspace-real-key"));
        assert_eq!(calls[0].1["model"], "gpt-6.2-sol");
        assert!(run.model.api_key.as_deref().unwrap().starts_with("ofp_"));
        assert_eq!(run.mcp_servers[0].url, "http://mcp.otterflo.internal/mcp");
        assert_eq!(
            run.mcp_servers[0].headers,
            vec![(
                "Authorization".to_string(),
                format!("Bearer ofr_test.{RUN}")
            )]
        );
        let mut kept: Vec<(&str, Rule)> = run.rules.iter().collect();
        kept.sort_by_key(|(key, _)| key.to_string());
        assert_eq!(
            kept,
            [
                ("*", Ask),
                ("otterflo:*", Allowed),
                ("otterflo:restore_version", Off),
                ("shell", Ask)
            ]
        );
        assert_eq!(
            run.files.as_ref().unwrap().folder,
            "/Marketing/Spring launch"
        );
        // Written into the workdir after the copy (contracts/workspace-map.md).
        assert_eq!(run.workspace_map.as_deref(), Some("# Workspace map\n"));
        // A context without `skills`: an API from before them, so none written and none removed.
        assert_eq!(run.skills, None);
        assert_eq!(run.network, SandboxNetwork::Internal);
        assert_eq!(run.model.fast_id.as_deref(), Some("gpt-6-luna"));
        assert_eq!(
            run.labels.get(RUNNER_LABEL).map(String::as_str),
            Some("runner-test")
        );
        // Once the run ends, its proxy token stops working.
        assert_eq!(call_model(&run, "x").await, 401);
    }

    #[tokio::test]
    async fn stops_a_coding_agent_at_its_spending_limit_and_the_proxy_refuses_its_next_call() {
        // 260,000 input tokens of gpt-6.2-sol cost 52 cents, over a 70-cent budget less its reservation.
        let (model_url, calls) =
            fake_model(json!({ "prompt_tokens": 260_000, "completion_tokens": 0 })).await;
        let refused = Arc::new(Mutex::new(0u16));
        let seen = refused.clone();
        let setup = setup(Box::new(move |run, _callbacks, stop| {
            let seen = seen.clone();
            Box::pin(async move {
                assert_eq!(call_model(&run, "m").await, 200);
                assert_eq!(call_model(&run, "m").await, 200);
                stop.cancelled().await;
                *seen.lock().unwrap() = call_model(&run, "m").await;
                HarnessResult {
                    status: Status::Stopped,
                    summary: "Stopped.".into(),
                    changed_files: vec![],
                    conflicts: vec![],
                    skipped: vec![],
                    deleted: vec![],
                    save_error: None,
                    notes: vec![],
                }
            })
        }))
        .await;
        let approvals = Arc::new(TestApprovals {
            api: setup.api.clone(),
            answer: Mutex::new(None),
        });
        let ended = setup
            .coding
            .run(context(&model_url, (100.0, 30.0), 300.0), approvals, |_| {})
            .await;
        assert_eq!(ended, Ended::Stopped);
        let (_, finished) = setup.memory.of(RUN).last().unwrap().clone();
        assert_eq!(
            finished["summary"],
            "Stopped: the run reached its spending limit of $1.00."
        );
        assert_eq!(finished["usage"]["costCents"], 104.0);
        assert_eq!(*refused.lock().unwrap(), 403);
        assert_eq!(calls.lock().unwrap().len(), 2);
    }

    #[test]
    fn tells_the_built_in_agent_what_its_working_folder_holds_and_whether_it_is_saved() {
        let context = |kind: &str, folder: Option<&str>, swarm: Value| {
            let body = json!({
                "run": { "id": RUN, "workspaceId": "w", "kind": kind, "agent": { "id": "otterflo", "name": "Otterflo", "harness": "otterflo" }, "status": "queued" },
                "instruction": "Make the chart.",
                "model": { "provider": "anthropic", "id": "claude-sonnet-5-5", "apiKey": "sk-x", "baseUrl": null },
                "mcp": { "url": "http://api:4302/mcp", "token": format!("ofr_test.{RUN}") },
                "rules": {}, "budget": { "maxCostCents": 500, "maxMinutes": 30 },
                "person": { "userId": "u", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
                "folder": folder, "storageUrl": "http://storage.test", "swarm": swarm,
            });
            RunContext::parse(body.to_string().as_bytes()).unwrap()
        };
        let files = |view: &'static str, saved: bool| SandboxFiles { view, saved };
        let task = context("task", Some("/Marketing/Spring launch"), Value::Null);
        let chat = context("chat", None, Value::Null);
        // A task's folder is saved: as it writes through the view, or from its copy at the end.
        assert_eq!(SandboxFiles::of(&task, true), files("full", true));
        assert_eq!(SandboxFiles::of(&task, false), files("folder", true));
        // A chat's view is read only, and without it its working folder holds nothing of the
        // workspace: it saves files for people with save_file.
        assert_eq!(SandboxFiles::of(&chat, true), files("full", false));
        assert_eq!(SandboxFiles::of(&chat, false), files("none", false));
        // A helper's copy is saved only when its scope has paths to change.
        let helper = |write: Value| {
            context(
                "task",
                Some("/Engineering/web"),
                json!({ "role": "helper", "depth": 1, "canStartHelpers": false,
                        "helper": { "leadAgent": "Otterflo", "scope": { "write": write, "shared": [] } } }),
            )
        };
        assert_eq!(
            SandboxFiles::of(&helper(json!([])), false),
            files("folder", false)
        );
        assert_eq!(
            SandboxFiles::of(&helper(json!(["/Engineering/web/src"])), false),
            files("folder", true)
        );
        assert_eq!(
            SandboxFiles::of(&helper(json!(["/Engineering/web/src"])), true),
            files("full", true)
        );
    }

    #[tokio::test]
    async fn runs_the_built_in_agent_on_auto_with_each_call_on_its_own_model_and_announced() {
        let (model_url, calls) =
            fake_model(json!({ "prompt_tokens": 1000, "completion_tokens": 100 })).await;
        let setup = setup(Box::new(|run, _callbacks, _stop| {
            Box::pin(async move {
                let file = run.run_file.clone().unwrap();
                let candidate = &file["routing"]["table"]["analysis"]["high"][0];
                assert_eq!(candidate["id"], "gpt-6.1-terra");
                // The agent calls the routed model as the run file names it: the proxy and the run's token.
                let status = reqwest::Client::new()
                    .post(format!("{}/chat/completions", candidate["baseUrl"].as_str().unwrap()))
                    .bearer_auth(candidate["apiKey"].as_str().unwrap())
                    .body(json!({ "model": "gpt-6.1-terra", "max_tokens": 100, "messages": [], "reasoning_effort": "high" }).to_string())
                    .send()
                    .await
                    .unwrap()
                    .status();
                assert_eq!(status, 200);
                HarnessResult::new(Status::Finished, "Compared them.")
            })
        }))
        .await;
        setup.coding.harnesses.lock().unwrap().insert(
            crate::protocol::BUILT_IN_HARNESS.into(),
            setup.harness.clone() as Arc<dyn Harness>,
        );
        let mut routing = routing_json(&model_url);
        routing["classifier"] = Value::Null;
        let body = json!({
            "run": { "id": RUN, "workspaceId": "w", "kind": "chat", "agent": { "id": "otterflo", "name": "Otterflo", "harness": "otterflo" }, "status": "queued" },
            "instruction": "Compare the quarters.",
            "model": { "provider": "openai", "id": "gpt-6.2-sol", "apiKey": "sk-workspace-real-key", "baseUrl": model_url },
            "mcp": { "url": "http://api:4302/mcp", "token": format!("ofr_test.{RUN}") },
            "rules": { "*": "ask" },
            "budget": { "maxCostCents": 500, "maxMinutes": 30 },
            "person": { "userId": "b7c1a3e0-0000-4000-8000-000000000001", "name": "Alex Morgan" },
            "workspace": { "id": "w", "name": "Acme" },
            "effort": "high",
            "routing": routing,
        });
        let ctx = Arc::new(RunContext::parse(body.to_string().as_bytes()).unwrap());
        let approvals = Arc::new(TestApprovals {
            api: setup.api.clone(),
            answer: Mutex::new(None),
        });
        let ended = setup.coding.run(ctx, approvals, |_| {}).await;
        assert_eq!(ended, Ended::Finished("Compared them.".into()));
        let calls = calls.lock().unwrap().clone();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].0.as_deref(), Some("Bearer sk-workspace-real-key"));
        assert_eq!(calls[0].1["model"], "gpt-6.1-terra");
        let events = setup.memory.of(RUN);
        let routed: Vec<&Value> = events
            .iter()
            .filter(|(kind, _)| kind == "model.routed")
            .map(|(_, data)| data)
            .collect();
        assert_eq!(
            routed,
            [
                &json!({ "model": { "provider": "openai", "id": "gpt-6.1-terra" }, "thinking": "high" })
            ]
        );
        // Priced at GPT-6.1 Terra's own price: 1,000 input and 100 output tokens at $1 and $5 per million.
        let (_, finished) = events.last().unwrap();
        assert_eq!(finished["usage"]["costCents"], 0.15);
        assert_eq!(
            setup
                .harness
                .seen
                .lock()
                .unwrap()
                .clone()
                .unwrap()
                .run_file
                .unwrap()["effort"],
            "high"
        );
    }

    #[tokio::test]
    async fn runs_the_built_in_agent_in_a_coding_agents_sandbox_with_its_run_file() {
        let setup = setup(Box::new(|_run, _callbacks, _stop| {
            Box::pin(async { HarnessResult::new(Status::Finished, "Saved the notes.") })
        }))
        .await;
        setup.coding.harnesses.lock().unwrap().insert(
            crate::protocol::BUILT_IN_HARNESS.into(),
            setup.harness.clone() as Arc<dyn Harness>,
        );
        let body = json!({
            "run": { "id": RUN, "workspaceId": "w", "kind": "task", "taskId": "MKT-1", "agent": { "id": "otterflo", "name": "Otterflo", "harness": "otterflo" }, "status": "queued" },
            "instruction": "Tidy the launch notes.",
            "history": [{ "role": "user", "content": "Earlier.", "name": "Alex Morgan" }],
            "model": { "provider": "google", "id": "gemini-4-carbon", "apiKey": "sk-google-real-key", "baseUrl": null },
            "mcp": { "url": "http://api:4302/mcp", "token": format!("ofr_test.{RUN}") },
            "rules": { "*": "ask" },
            "budget": { "maxCostCents": 500, "maxMinutes": 30 },
            "person": { "userId": "b7c1a3e0-0000-4000-8000-000000000001", "name": "Alex Morgan" },
            "workspace": { "id": "w", "name": "Acme" },
            "folder": "/Marketing/Spring launch", "storageUrl": "http://storage.test",
            "approvalTimeoutSeconds": 300,
            "guide": "## Instructions for every agent\n\nWrite in American English.\n",
            "workspaceMap": "# Workspace map\n\n- /Marketing/ · team Marketing (MKT)\n",
            "swarm": { "role": "lead", "depth": 0, "canStartHelpers": true },
            "skills": [{ "id": "s-1", "name": "launch-email", "title": "Launch email", "scope": "team",
                         "where": "Fernway", "path": "/Fernway/Skills/Launch email",
                         "files": [{ "path": "SKILL.md", "size": 5, "content": "IyBIaQo=" }] }],
        });
        let ctx = Arc::new(RunContext::parse(body.to_string().as_bytes()).unwrap());
        let approvals = Arc::new(TestApprovals {
            api: setup.api.clone(),
            answer: Mutex::new(None),
        });
        let ended = setup.coding.run(ctx, approvals, |_| {}).await;
        assert_eq!(ended, Ended::Finished("Saved the notes.".into()));
        let run = setup.harness.seen.lock().unwrap().clone().unwrap();
        // A coding agent's sandbox (contracts/builtin-agent.md, "Sandbox"): the task's folder
        // copied into /workspace and saved back, and the run's network (webfetch asks: no internet).
        assert_eq!(run.workdir, SANDBOX_WORKDIR);
        assert_eq!(
            run.files.as_ref().unwrap().folder,
            "/Marketing/Spring launch"
        );
        assert_eq!(run.network, SandboxNetwork::Internal);
        // The run file says where: its working folder, a copy of the task's folder saved when
        // the run ends, its scratch folder, and no repos.
        assert_eq!(
            run.run_file.as_ref().unwrap()["sandbox"],
            json!({ "workspace": "/workspace", "scratch": "/home/agent/scratch", "view": "folder", "saved": "folder", "repos": [] })
        );
        // No copies of skills: its guide lists them (contracts/skills.md, "Delivery").
        assert!(run.skills.is_none());
        let file = run.run_file.unwrap();
        assert!(file.get("skills").is_none(), "{file}");
        assert_eq!(file["version"], 1);
        assert_eq!(file["run"]["taskId"], "MKT-1");
        assert_eq!(file["instruction"], "Tidy the launch notes.");
        assert_eq!(file["history"][0]["content"], "Earlier.");
        assert_eq!(
            (
                file["person"]["name"].as_str(),
                file["workspace"]["name"].as_str()
            ),
            (Some("Alex Morgan"), Some("Acme"))
        );
        assert_eq!(
            (
                file["folder"].as_str(),
                file["approvalTimeoutSeconds"].as_f64()
            ),
            (Some("/Marketing/Spring launch"), Some(300.0))
        );
        assert_eq!(file["rules"], json!({ "*": "ask" }));
        assert_eq!(file["mcpToolTimeoutMs"], 360_000);
        // A lead's part, for its prompt's lines (contracts/builtin-agent.md, "Run file").
        assert_eq!(
            file["swarm"],
            json!({ "role": "lead", "depth": 0, "canStartHelpers": true })
        );
        // The workspace map is in the run file (contracts/workspace-map.md), not in the sandbox's files.
        assert!(
            file["workspaceMap"]
                .as_str()
                .unwrap()
                .contains("/Marketing/")
        );
        assert!(run.workspace_map.is_none());
        // The workspace's guide: the instruction sections coding agents read in their AGENTS.md
        // (contracts/builtin-agent.md, "Run file").
        assert_eq!(
            file["guide"],
            "## Instructions for every agent\n\nWrite in American English.\n"
        );
        // Google through the proxy, as Chat Completions, with the run's token.
        let model = &file["model"];
        assert_eq!(
            (
                model["provider"].as_str(),
                model["id"].as_str(),
                model["api"].as_str()
            ),
            (Some("google"), Some("gemini-4-carbon"), Some("openai"))
        );
        assert!(
            model["baseUrl"].as_str().unwrap().ends_with("/v1"),
            "{model}"
        );
        assert_eq!(model["apiKey"].as_str(), run.model.api_key.as_deref());
        assert!(model["fastId"].is_null());
        // Never the real key or the MCP token.
        let text = file.to_string();
        assert!(
            !text.contains("sk-google-real-key") && !text.contains("ofr_test"),
            "{text}"
        );
        let (_, finished) = setup.memory.of(RUN).last().unwrap().clone();
        assert_eq!(finished["summary"], "Saved the notes.");
    }

    #[tokio::test]
    async fn says_what_save_back_did_not_do_after_the_summary_however_the_run_ends() {
        let folder = "/Marketing/Spring launch";
        let skipped = vec![(
            format!("{folder}/export.csv"),
            "Larger than 100 MiB.".to_string(),
        )];
        let deleted = vec![format!("{folder}/old.md")];
        let notes = format!(
            " Not saved: {folder}/export.csv (Larger than 100 MiB). Deleted in the sandbox but kept in the workspace: {folder}/old.md."
        );
        let cases = [
            (
                Status::Finished,
                None,
                "run.finished",
                "Exported the data.".to_string() + &notes,
            ),
            (
                Status::Failed,
                Some(
                    "The storage service is not reachable. The run's sandbox is kept for an hour, so they can be recovered.",
                ),
                "run.failed",
                "Exported the data.\n\nIt took a while.".to_string()
                    + &notes
                    + " The changed files could not be saved: The storage service is not reachable. The run's sandbox is kept for an hour, so they can be recovered.",
            ),
            (
                Status::Stopped,
                None,
                "run.finished",
                "Stopped before it finished.".to_string() + &notes,
            ),
        ];
        for (status, save_error, kind, expected) in cases {
            let (skipped, deleted) = (skipped.clone(), deleted.clone());
            let setup = setup(Box::new(move |_run, _callbacks, _stop| {
                let (skipped, deleted) = (skipped.clone(), deleted.clone());
                Box::pin(async move {
                    HarnessResult {
                        status,
                        summary: "Exported the data.\n\nIt took a while.".into(),
                        changed_files: vec![],
                        conflicts: vec![],
                        skipped,
                        deleted,
                        save_error: save_error.map(str::to_string),
                        notes: vec![],
                    }
                })
            }))
            .await;
            let approvals = Arc::new(TestApprovals {
                api: setup.api.clone(),
                answer: Mutex::new(None),
            });
            setup
                .coding
                .run(
                    context("http://127.0.0.1:9/v1", (500.0, 30.0), 300.0),
                    approvals,
                    |_| {},
                )
                .await;
            let (last, data) = setup.memory.of(RUN).last().unwrap().clone();
            assert_eq!(last, kind);
            let text = if kind == "run.failed" {
                &data["error"]
            } else {
                &data["summary"]
            };
            assert_eq!(text, &json!(expected), "{status:?}");
        }
    }

    #[tokio::test]
    async fn says_the_agent_stopped_at_its_turn_limit_after_the_summary_however_the_run_ends() {
        let limit = crate::acp::TURN_LIMIT_NOTE;
        let not_saved = " Not saved: /Marketing/Spring launch/export.csv (Larger than 100 MiB).";
        let cases = [
            (
                Status::Finished,
                "run.finished",
                format!("Exported half the data. {limit}{not_saved}"),
            ),
            (
                Status::Failed,
                "run.failed",
                format!("Exported half the data.\n\nThen it ran out of room. {limit}{not_saved}"),
            ),
            (
                Status::Stopped,
                "run.finished",
                format!("Stopped before it finished. {limit}{not_saved}"),
            ),
        ];
        for (status, kind, expected) in cases {
            let setup = setup(Box::new(move |_run, _callbacks, _stop| {
                Box::pin(async move {
                    HarnessResult {
                        notes: vec![limit.to_string()],
                        skipped: vec![(
                            "/Marketing/Spring launch/export.csv".into(),
                            "Larger than 100 MiB.".into(),
                        )],
                        ..HarnessResult::new(
                            status,
                            "Exported half the data.\n\nThen it ran out of room.",
                        )
                    }
                })
            }))
            .await;
            let approvals = Arc::new(TestApprovals {
                api: setup.api.clone(),
                answer: Mutex::new(None),
            });
            setup
                .coding
                .run(
                    context("http://127.0.0.1:9/v1", (500.0, 30.0), 300.0),
                    approvals,
                    |_| {},
                )
                .await;
            let (last, data) = setup.memory.of(RUN).last().unwrap().clone();
            assert_eq!(last, kind);
            let text = if kind == "run.failed" {
                &data["error"]
            } else {
                &data["summary"]
            };
            assert_eq!(text, &json!(expected), "{status:?}");
        }
    }

    #[tokio::test]
    async fn expires_an_approval_nobody_answered_and_tells_the_agent_to_carry_on() {
        let (model_url, _) = fake_model(json!({})).await;
        let answer = Arc::new(Mutex::new(None));
        let seen = answer.clone();
        let setup = setup(Box::new(move |_run, callbacks, _stop| {
            let seen = seen.clone();
            Box::pin(async move {
                let request = ApprovalRequest {
                    tool: "shell".into(),
                    title: "Run npm test".into(),
                    details: "d".into(),
                    input: json!({}),
                };
                *seen.lock().unwrap() = callbacks.request_approval(request).await;
                HarnessResult {
                    status: Status::Finished,
                    summary: "Went on without the tests.".into(),
                    changed_files: vec![],
                    conflicts: vec![],
                    skipped: vec![],
                    deleted: vec![],
                    save_error: None,
                    notes: vec![],
                }
            })
        }))
        .await;
        let approvals = Arc::new(TestApprovals {
            api: setup.api.clone(),
            answer: Mutex::new(None),
        });
        setup
            .coding
            .run(context(&model_url, (500.0, 30.0), 1.0), approvals, |_| {})
            .await;
        let decision = answer.lock().unwrap().clone().unwrap();
        assert!(decision.expired && decision.decision == Decision::Deny);
        assert_eq!(
            decision.message.as_deref(),
            Some(
                "Nobody answered the approval for shell within 1 second, so it did not run. Don't wait for it: carry on without it, or say what you need in your last message."
            )
        );
        assert_eq!(setup.api.expired.lock().unwrap().len(), 1);
    }

    /// contracts/agent-runs.md, "Plan first": a planning run's agent config asks where the rules
    /// change at approval, and its permission requests read the run's live rules: the ones the
    /// `rules` control replaces on its segment.
    #[tokio::test]
    async fn a_planning_runs_agent_config_asks_and_its_live_rules_are_the_segments() {
        let (model_url, _) = fake_model(json!({})).await;
        let approved = rules(&[
            ("*", Ask),
            ("read", Allowed),
            ("shell", Allowed),
            ("restore_version", Off),
            ("write_file", Allowed),
        ]);
        let tracked: Arc<Mutex<Option<Arc<crate::segment::Segment>>>> = Arc::default();
        let (segment, after) = (tracked.clone(), approved.clone());
        let setup = setup(Box::new(move |run, _callbacks, _stop| {
            let (segment, after) = (segment.clone(), after.clone());
            Box::pin(async move {
                let live = run.live_rules.clone().unwrap();
                assert_eq!(live.rules().get("shell"), Some(Off));
                // While it plans, no `*` lets a tool through.
                assert_eq!(live.rules().get("*"), Some(Off));
                assert_eq!(live.after_plan(), Some(after.clone()));
                let segment = segment.lock().unwrap().clone().unwrap();
                segment.live_rules().set(after.clone());
                assert_eq!((live.rules(), live.after_plan()), (after, None));
                HarnessResult::new(Status::Finished, "Planned, then fixed it.")
            })
        }))
        .await;
        let mut ctx = (*context(&model_url, (500.0, 30.0), 300.0)).clone();
        ctx.rules = rules(&[
            ("*", Ask),
            ("read", Allowed),
            ("shell", Off),
            ("restore_version", Off),
            ("write_file", Off),
        ]);
        ctx.plan = Some(crate::protocol::PlanContext {
            status: "planning".into(),
            rules: approved,
        });
        let approvals = Arc::new(TestApprovals {
            api: setup.api.clone(),
            answer: Mutex::new(None),
        });
        let ended = setup
            .coding
            .run(Arc::new(ctx), approvals, move |segment| {
                *tracked.lock().unwrap() = Some(segment);
            })
            .await;
        assert!(matches!(ended, Ended::Finished(_)), "{ended:?}");
        // Neither planning's Offs nor approval's Allowed: Off only where it stays Off, and a tool
        // with no rule of its own asks, so the runner holds it back while the run plans.
        let run = setup.harness.seen.lock().unwrap().clone().unwrap();
        assert_eq!(
            run.rules,
            rules(&[
                ("*", Ask),
                ("read", Allowed),
                ("shell", Ask),
                ("otterflo:restore_version", Off),
                ("glob", Allowed),
                ("grep", Allowed),
                ("skill", Allowed),
                ("webfetch", Ask),
                ("otterflo:*", Allowed)
            ])
        );
    }

    #[tokio::test]
    async fn stops_a_coding_agent_when_asked_also_while_it_waits_for_an_approval() {
        let (model_url, _) = fake_model(json!({})).await;
        let setup = setup(Box::new(|_run, callbacks, _stop| {
            Box::pin(async move {
                let request = ApprovalRequest {
                    tool: "edit".into(),
                    title: "Edit emails.md".into(),
                    details: "d".into(),
                    input: json!({}),
                };
                assert_eq!(callbacks.request_approval(request).await, None);
                HarnessResult {
                    status: Status::Stopped,
                    summary: "Stopped.".into(),
                    changed_files: vec![],
                    conflicts: vec![],
                    skipped: vec![],
                    deleted: vec![],
                    save_error: None,
                    notes: vec![],
                }
            })
        }))
        .await;
        let approvals = Arc::new(TestApprovals {
            api: setup.api.clone(),
            answer: Mutex::new(None),
        });
        let tracked: Arc<Mutex<Option<Arc<Segment>>>> = Arc::default();
        let keep = tracked.clone();
        let running = setup.coding.run(
            context(&model_url, (500.0, 30.0), 300.0),
            approvals,
            move |segment| *keep.lock().unwrap() = Some(segment),
        );
        let stopper = async {
            for _ in 0..100 {
                let waiting = tracked
                    .lock()
                    .unwrap()
                    .as_ref()
                    .is_some_and(|s| s.waiting());
                if waiting {
                    tracked
                        .lock()
                        .unwrap()
                        .as_ref()
                        .unwrap()
                        .abort(StopReason::Stop);
                    return;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        };
        let (ended, _) = tokio::join!(running, stopper);
        assert_eq!(ended, Ended::Stopped);
        let (_, finished) = setup.memory.of(RUN).last().unwrap().clone();
        assert_eq!(finished["summary"], "Stopped before it finished.");
    }

    #[tokio::test]
    async fn ends_with_a_clear_message_when_the_runner_stops() {
        let (model_url, _) = fake_model(json!({})).await;
        let setup = setup(Box::new(|_run, _callbacks, stop| {
            Box::pin(async move {
                stop.cancelled().await;
                HarnessResult {
                    status: Status::Stopped,
                    summary: "Stopped.".into(),
                    changed_files: vec!["/Marketing/Spring launch/emails.md".into()],
                    conflicts: vec![],
                    skipped: vec![],
                    deleted: vec![],
                    save_error: None,
                    notes: vec![],
                }
            })
        }))
        .await;
        let approvals = Arc::new(TestApprovals {
            api: setup.api.clone(),
            answer: Mutex::new(None),
        });
        let ended = setup.coding.run(
            context(&model_url, (500.0, 30.0), 300.0),
            approvals,
            |segment| {
                let segment = segment.clone();
                tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(50)).await;
                    segment.abort(StopReason::Shutdown);
                });
            },
        );
        let ended = ended.await;
        let message = "The runner stopped while OpenCode was working on this run. It can't pick up where it left off yet, so start the run again. The file it changed was saved.";
        assert_eq!(ended, Ended::Failed(message.into()));
        let (kind, failed) = setup.memory.of(RUN).last().unwrap().clone();
        assert_eq!(kind, "run.failed");
        assert_eq!(failed["error"], message);
        assert_eq!(
            failed["changedFiles"],
            json!(["/Marketing/Spring launch/emails.md"])
        );
    }

    #[tokio::test]
    async fn fails_a_run_whose_model_coding_agents_cannot_use_before_it_starts_a_sandbox() {
        let setup = setup(Box::new(|_run, _callbacks, _stop| {
            Box::pin(async { unreachable!("no harness run") })
        }))
        .await;
        let approvals = Arc::new(TestApprovals {
            api: setup.api.clone(),
            answer: Mutex::new(None),
        });
        let mut google: RunContext = (*context("x", (500.0, 30.0), 300.0)).clone();
        google.model = context_model("google", "gemini-4-hydrogen", Some("k"), None);
        let ended = setup
            .coding
            .run(Arc::new(google), approvals.clone(), |_| {})
            .await;
        assert_eq!(ended, Ended::Failed("Coding agents can't use Google models on this server yet. Pick an Anthropic, OpenAI, Mistral or OpenAI-compatible model.".into()));
        let mut claude: RunContext = (*context("x", (500.0, 30.0), 300.0)).clone();
        claude.run.agent = crate::protocol::AgentRef {
            id: "claude-code".into(),
            name: "Claude Code".into(),
            harness: "claude-code".into(),
        };
        let ended = setup
            .coding
            .run(Arc::new(claude), approvals.clone(), |_| {})
            .await;
        assert_eq!(
            ended,
            Ended::Failed(
                "Claude Code can't run on this runner: its sandbox image is not on this machine."
                    .into()
            )
        );
        let mut unreadable: RunContext = (*context("x", (500.0, 30.0), 300.0)).clone();
        unreadable.model.provider_id = Some("5f0e2c1a-0000-4000-8000-000000000003".into());
        unreadable.model.api_key = None;
        unreadable.model.key_unreadable = true;
        let ended = setup
            .coding
            .run(Arc::new(unreadable), approvals, |_| {})
            .await;
        assert_eq!(ended, Ended::Failed("The OpenAI key saved for this workspace can't be read on this server. An owner or admin can add it again under model providers.".into()));
        assert!(setup.harness.seen.lock().unwrap().is_none());
    }

    #[tokio::test]
    async fn an_internal_sandbox_gets_the_registry_proxy_and_its_summary_names_what_was_refused() {
        const REGISTRY_RUN: &str = "6f0c1a2b-0000-4000-8000-0000000000aa";
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let registry = Arc::new(
            crate::registry_proxy::RegistryProxy::start(
                crate::registry_proxy::RegistryProxyOptions {
                    host: "127.0.0.1".into(),
                    port,
                    public_url: format!("http://127.0.0.1:{port}"),
                    no_proxy: vec!["models.otterflo.internal".into()],
                    connect_to: Default::default(),
                },
            )
            .await
            .unwrap(),
        );
        let setup = setup(Box::new(|run, _callbacks, _stop| {
            Box::pin(async move {
                // The agent's process and the run's installs find the run's variables.
                assert!(crate::registry_proxy::has(&run.run_id));
                let env = crate::registry_proxy::env_for(&run.run_id);
                let proxy = reqwest::Url::parse(&env["HTTPS_PROXY"]).unwrap();
                assert!(env["NO_PROXY"].starts_with("models.otterflo.internal,"));
                // A git dependency asks the proxy for GitHub, and is refused.
                use base64::Engine;
                let auth = base64::engine::general_purpose::STANDARD.encode(format!(
                    "{}:{}",
                    proxy.username(),
                    proxy.password().unwrap()
                ));
                let mut stream = tokio::net::TcpStream::connect((
                    proxy.host_str().unwrap(),
                    proxy.port().unwrap(),
                ))
                .await
                .unwrap();
                use tokio::io::{AsyncReadExt, AsyncWriteExt};
                stream
                    .write_all(format!("CONNECT github.com:443 HTTP/1.1\r\nHost: github.com:443\r\nProxy-Authorization: Basic {auth}\r\n\r\n").as_bytes())
                    .await
                    .unwrap();
                let mut answer = String::new();
                stream.read_to_string(&mut answer).await.unwrap();
                assert!(answer.starts_with("HTTP/1.1 403"), "{answer}");
                HarnessResult::new(Status::Finished, "Updated the plan.")
            })
        }))
        .await;
        let coding = Coding {
            registry: Some(registry.clone()),
            ..setup.coding
        };
        let approvals = Arc::new(TestApprovals {
            api: setup.api.clone(),
            answer: Mutex::new(None),
        });
        let mut ctx: RunContext = (*context("x", (500.0, 30.0), 300.0)).clone();
        ctx.run.id = REGISTRY_RUN.into();
        let ended = coding.run(Arc::new(ctx), approvals, |_| {}).await;
        assert!(matches!(ended, Ended::Finished(_)), "{ended:?}");
        let finished = setup
            .memory
            .of(REGISTRY_RUN)
            .into_iter()
            .find(|(kind, _)| kind == "run.finished")
            .expect("run.finished");
        let summary = finished.1["summary"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        assert!(
            summary.contains("This run's sandbox reaches package registries only, so it could not reach github.com."),
            "{summary}"
        );
        // Its token ends with the run.
        assert!(!crate::registry_proxy::has(REGISTRY_RUN));
        assert!(registry.refused(REGISTRY_RUN).is_empty());
        // run.started says nothing of a view this runner doesn't mount.
        let started = setup.memory.of(REGISTRY_RUN)[0].clone();
        assert_eq!(started.0, "run.started");
        assert!(started.1.get("workspaceView").is_none());
    }

    #[tokio::test]
    async fn fails_a_run_with_repos_on_a_runner_without_the_git_proxy_before_it_starts_a_sandbox() {
        let setup = setup(Box::new(|_run, _callbacks, _stop| {
            Box::pin(async { unreachable!("no harness run") })
        }))
        .await;
        let approvals = Arc::new(TestApprovals {
            api: setup.api.clone(),
            answer: Mutex::new(None),
        });
        let mut ctx: RunContext = (*context("x", (500.0, 30.0), 300.0)).clone();
        ctx.repos = serde_json::from_value(json!([{
            "mountId": "m1", "path": "/Marketing/Spring launch/app", "repo": "acme/app",
            "baseBranch": "main", "branch": "otterflo/MKT-1-x", "gitProxyUrl": "http://git/acme/app.git",
            "gitToken": "ofg_x", "author": { "name": "OpenCode for Alex Morgan", "email": "agents@otterflo.invalid" },
        }]))
        .unwrap();
        let ended = setup.coding.run(Arc::new(ctx), approvals, |_| {}).await;
        assert_eq!(
            ended,
            Ended::Failed("This task works on acme/app, and this runner can't check repos out (its git proxy is off).".into())
        );
        assert!(setup.harness.seen.lock().unwrap().is_none());
    }

    /// A server's view on its host (contracts/run-locations.md, "The workspace's files there"):
    /// chat runs mount it as task runs do, now that a `view: true` runner's chat runs get storage
    /// tokens; a run with no storage service to read still copies nothing in.
    #[tokio::test]
    async fn on_a_server_chat_runs_mount_the_view_as_task_runs_do() {
        let setup = setup(Box::new(|_run, _callbacks, _stop| {
            Box::pin(async { unreachable!("no harness run") })
        }))
        .await;
        let proxy = Arc::new(
            crate::storage_proxy::StorageProxy::start(crate::storage_proxy::StorageProxyOptions {
                host: "127.0.0.1".into(),
                port: 0,
                public_url: "http://127.0.0.1:4312/".into(),
            })
            .await
            .unwrap(),
        );
        let coding = Coding {
            view: Some(proxy.clone()),
            host_view: Some(Arc::new(crate::host_view::HostViews {
                helper: "/run/otterflo-view-helper/helper.sock".into(),
                layout: crate::view_helper::Layout::for_data_dir(std::path::Path::new(
                    "/var/lib/otterflo-runner",
                )),
                proxy,
            })),
            ..setup.coding
        };
        let task = context("x", (500.0, 30.0), 300.0);
        assert!(coding.mounts_view(&task));
        let mut chat: RunContext = (*task).clone();
        chat.folder = None;
        assert!(coding.mounts_view(&chat), "a chat run on a server");
        chat.storage_url = None;
        assert!(!coding.mounts_view(&chat), "no storage service to read");
    }

    /// A person's or a team's own server (contracts/run-locations.md, "Repos on a server"): no
    /// git proxy of its own, so its task's repos are checked out at the context's address on the
    /// deployment's, with the run's id, and its internal sandbox reaches that name through the
    /// registry proxy.
    #[tokio::test]
    async fn a_servers_task_checks_its_repos_out_through_the_deployments_proxy_by_the_registry_proxy()
     {
        const SERVER_RUN: &str = "6f0c1a2b-0000-4000-8000-0000000000ab";
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let front = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let front_at = front.local_addr().unwrap();
        tokio::spawn(async move { while front.accept().await.is_ok() {} });
        let registry = Arc::new(
            crate::registry_proxy::RegistryProxy::start(
                crate::registry_proxy::RegistryProxyOptions {
                    host: "127.0.0.1".into(),
                    port,
                    public_url: format!("http://127.0.0.1:{port}"),
                    no_proxy: vec!["models.otterflo.internal".into()],
                    connect_to: HashMap::from([("git.otterflo.example".to_string(), front_at)]),
                },
            )
            .await
            .unwrap(),
        );
        let setup = setup(Box::new(|run, _callbacks, _stop| {
            Box::pin(async move {
                let checkouts = crate::git_worktree::of_run(&run.run_id);
                assert_eq!(checkouts.len(), 1);
                let checkout = &checkouts[0];
                assert_eq!(checkout.url, "https://git.otterflo.example/acme/app.git");
                assert_eq!(checkout.relative, "app");
                let route = checkout.server.as_ref().expect("a server's checkout");
                assert_eq!(route.run_id, run.run_id);
                let proxy = route.proxy.clone().expect("through the registry proxy");
                assert!(proxy.starts_with("http://otterflo:ofi_"), "{proxy}");
                assert!(run.instruction.contains("acme/app is checked out at app"));
                // The run's token reaches the git proxy's name, on 443.
                let proxy = reqwest::Url::parse(&proxy).unwrap();
                use base64::Engine;
                let auth = base64::engine::general_purpose::STANDARD.encode(format!(
                    "{}:{}",
                    proxy.username(),
                    proxy.password().unwrap()
                ));
                let mut stream = tokio::net::TcpStream::connect((
                    proxy.host_str().unwrap(),
                    proxy.port().unwrap(),
                ))
                .await
                .unwrap();
                use tokio::io::{AsyncReadExt, AsyncWriteExt};
                stream
                    .write_all(format!("CONNECT git.otterflo.example:443 HTTP/1.1\r\nHost: git.otterflo.example:443\r\nProxy-Authorization: Basic {auth}\r\n\r\n").as_bytes())
                    .await
                    .unwrap();
                let mut answer = [0u8; 12];
                stream.read_exact(&mut answer).await.unwrap();
                assert_eq!(&answer, b"HTTP/1.1 200");
                HarnessResult::new(Status::Finished, "Fixed the login page.")
            })
        }))
        .await;
        let coding = Coding {
            registry: Some(registry.clone()),
            server_repos: true,
            ..setup.coding
        };
        let approvals = Arc::new(TestApprovals {
            api: setup.api.clone(),
            answer: Mutex::new(None),
        });
        let mut ctx: RunContext = (*context("x", (500.0, 30.0), 300.0)).clone();
        ctx.run.id = SERVER_RUN.into();
        ctx.repos = serde_json::from_value(json!([{
            "mountId": "m1", "path": "/Marketing/Spring launch/app", "repo": "acme/app",
            "baseBranch": "main", "branch": "otterflo/MKT-1-x", "gitProxyUrl": "https://git.otterflo.example/acme/app.git",
            "gitToken": "ofg_x", "author": { "name": "OpenCode for Alex Morgan", "email": "agents@otterflo.invalid" },
        }]))
        .unwrap();
        let ended = coding.run(Arc::new(ctx), approvals, |_| {}).await;
        assert!(matches!(ended, Ended::Finished(_)), "{ended:?}");
        assert!(crate::git_worktree::of_run(SERVER_RUN).is_empty());
        assert!(!crate::registry_proxy::has(SERVER_RUN));
    }

    /// contracts/builtin-agent.md, "Sandbox" and "Run file": the built-in agent gets the run's repo
    /// checkouts as a coding agent does, listed in its run file's `sandbox.repos` where the
    /// checkout is made, and no repo lines after its instruction (its prompt says it). Still no
    /// secrets.
    #[tokio::test]
    async fn gives_the_built_in_agent_the_runs_checkouts_in_its_run_file_not_its_instruction() {
        const REPO_RUN: &str = "6f0c1a2b-0000-4000-8000-0000000000ac";
        let setup = setup(Box::new(|run, _callbacks, _stop| {
            Box::pin(async move {
                // Registered for the sandbox code, as a coding agent's: checked out at app.
                let checkouts = crate::git_worktree::of_run(&run.run_id);
                assert_eq!(checkouts.len(), 1);
                assert_eq!(checkouts[0].relative, "app");
                assert_eq!(run.workdir, SANDBOX_WORKDIR);
                // Its prompt says where the repos are, from the run file: not its instruction.
                assert_eq!(run.instruction, "Fix the login page.");
                let file = run.run_file.as_ref().unwrap();
                assert_eq!(
                    file["sandbox"]["repos"],
                    json!([{ "path": "/workspace/app", "repo": "acme/app", "branch": "otterflo/MKT-1-fix-login",
                             "base": "main", "branchMade": false, "sparse": false, "pushRule": "ask" }])
                );
                // Never the repo's token, its git proxy address or the author.
                let text = file.to_string();
                assert!(
                    !text.contains("ofg_") && !text.contains("git.otterflo.example") && !text.contains("agents@otterflo.invalid"),
                    "{text}"
                );
                HarnessResult::new(Status::Finished, "Fixed the login page.")
            })
        }))
        .await;
        setup.coding.harnesses.lock().unwrap().insert(
            crate::protocol::BUILT_IN_HARNESS.into(),
            setup.harness.clone() as Arc<dyn Harness>,
        );
        let coding = Coding {
            server_repos: true,
            ..setup.coding
        };
        let approvals = Arc::new(TestApprovals {
            api: setup.api.clone(),
            answer: Mutex::new(None),
        });
        let body = json!({
            "run": { "id": REPO_RUN, "workspaceId": "w", "kind": "task", "taskId": "MKT-1", "agent": { "id": "otterflo", "name": "Otterflo", "harness": "otterflo" }, "status": "queued" },
            "instruction": "Fix the login page.",
            "model": { "provider": "anthropic", "id": "claude-sonnet-5-5", "apiKey": "sk-ant-real-key", "baseUrl": null },
            "mcp": { "url": "http://api:4302/mcp", "token": format!("ofr_test.{REPO_RUN}") },
            "rules": { "git_push": "ask", "*": "ask" },
            "budget": { "maxCostCents": 500, "maxMinutes": 30 },
            "person": { "userId": "b7c1a3e0-0000-4000-8000-000000000001", "name": "Alex Morgan" },
            "workspace": { "id": "w", "name": "Acme" },
            "folder": "/Engineering", "storageUrl": "http://storage.test",
            "repos": [{
                "mountId": "m1", "path": "/Engineering/app", "repo": "acme/app", "baseBranch": "main",
                "branch": "otterflo/MKT-1-fix-login", "branchMade": false,
                "gitProxyUrl": "https://git.otterflo.example/acme/app.git", "gitToken": "ofg_x",
                "author": { "name": "Otterflo for Alex Morgan", "email": "agents@otterflo.invalid" },
            }],
            "secrets": [],
        });
        let ctx = Arc::new(RunContext::parse(body.to_string().as_bytes()).unwrap());
        let ended = coding.run(ctx, approvals, |_| {}).await;
        assert_eq!(ended, Ended::Finished("Fixed the login page.".into()));
        assert!(setup.harness.seen.lock().unwrap().is_some(), "it ran");
        assert!(crate::git_worktree::of_run(REPO_RUN).is_empty());
    }

    // --- Secrets (contracts/secrets.md) ----------------------------------------------------------

    const SECRET_RUN: &str = "6a1d0f2e-5ec2-4000-8000-0000000000c1";
    const SECRET_VALUE: &str = "ref-stripe-value-0123456789";

    fn secret_context() -> Arc<RunContext> {
        let body = json!({
            "run": { "id": SECRET_RUN, "workspaceId": "w", "kind": "task", "agent": { "id": "opencode", "name": "OpenCode", "harness": "opencode" }, "status": "queued" },
            "instruction": "Work on the task DEV-12: Charge the test card",
            "model": { "provider": "openai", "id": "gpt-6.2-sol", "apiKey": "sk-workspace-real-key", "baseUrl": "http://127.0.0.1:9/v1" },
            "mcp": { "url": "http://api:4302/mcp", "token": format!("ofr_test.{SECRET_RUN}") },
            "rules": { "*": "ask" },
            "budget": { "maxCostCents": 100, "maxMinutes": 30 },
            "person": { "userId": "b7c1a3e0-0000-4000-8000-000000000001", "name": "Alex Morgan" },
            "workspace": { "id": "w", "name": "Acme" },
            "secrets": [{ "name": "STRIPE_SECRET_KEY", "valueRef": "ref-stripe", "ask": false, "scope": "/Development/web" }],
        });
        Arc::new(RunContext::parse(body.to_string().as_bytes()).unwrap())
    }

    #[tokio::test]
    async fn gives_the_agent_its_secrets_and_masks_them_in_every_event() {
        let setup = setup(Box::new(|run, callbacks, _stop| {
            Box::pin(async move {
                // What the agent's process gets where acp.rs starts it: its own variables win.
                let mut env = BTreeMap::from([(
                    "OPENCODE_CONFIG".to_string(),
                    "/etc/otterflo/opencode.json".to_string(),
                )]);
                crate::secrets::add_env(&run.run_id, &mut env);
                assert_eq!(env["STRIPE_SECRET_KEY"], SECRET_VALUE);
                assert_eq!(env["OPENCODE_CONFIG"], "/etc/otterflo/opencode.json");
                assert!(run.instruction.contains(
                    "Set as environment variables in your sandbox for this run: STRIPE_SECRET_KEY."
                ));
                assert!(!run.instruction.contains(SECRET_VALUE));
                callbacks.event(HarnessEvent::Delta("The key is ref-stri".into()));
                callbacks.event(HarnessEvent::Delta(format!(
                    "pe-value-0123456789, and {SECRET_VALUE}."
                )));
                callbacks.event(HarnessEvent::StepStarted {
                    step_id: "s1".into(),
                    name: "shell".into(),
                    server: "sandbox".into(),
                    title: format!("echo {SECRET_VALUE}"),
                    input: Some(json!({ "command": format!("curl -u {SECRET_VALUE}: https://api.stripe.example") })),
                    paths: Vec::new(),
                    parent: None,
                });
                callbacks.event(HarnessEvent::StepFinished {
                    step_id: "s1".into(),
                    status: StepStatus::Ok,
                    summary: format!("Printed {SECRET_VALUE}"),
                    paths: Vec::new(),
                });
                HarnessResult::new(
                    Status::Finished,
                    format!("Charged the test card with {SECRET_VALUE}."),
                )
            })
        }))
        .await;
        let approvals = Arc::new(TestApprovals {
            api: setup.api.clone(),
            answer: Mutex::new(None),
        });
        let ended = setup.coding.run(secret_context(), approvals, |_| {}).await;
        assert!(matches!(ended, Ended::Finished(_)));
        let events = setup.memory.of(SECRET_RUN);
        for (kind, data) in &events {
            assert!(
                !data.to_string().contains("value-0123456789"),
                "{kind}: {data}"
            );
        }
        let text: String = events
            .iter()
            .filter(|(kind, _)| kind == "message.delta")
            .map(|(_, data)| data["text"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(
            text,
            "The key is [secret: STRIPE_SECRET_KEY], and [secret: STRIPE_SECRET_KEY]."
        );
        let started = &events.iter().find(|(k, _)| k == "step.started").unwrap().1;
        assert_eq!(started["title"], "echo [secret: STRIPE_SECRET_KEY]");
        assert_eq!(
            started["input"]["command"],
            "curl -u [secret: STRIPE_SECRET_KEY]: https://api.stripe.example"
        );
        let (kind, finished) = events.last().unwrap();
        assert_eq!(kind, "run.finished");
        assert_eq!(
            finished["summary"],
            "Charged the test card with [secret: STRIPE_SECRET_KEY]."
        );
        // The values leave memory with the run.
        assert!(crate::secrets::env_for(SECRET_RUN).is_empty());

        // A failed run's error is masked too.
        let failing = setup_failing().await;
        let approvals = Arc::new(TestApprovals {
            api: failing.api.clone(),
            answer: Mutex::new(None),
        });
        let ended = failing
            .coding
            .run(secret_context(), approvals, |_| {})
            .await;
        assert!(matches!(ended, Ended::Failed(_)));
        let events = failing.memory.of(SECRET_RUN);
        let (kind, failed) = events.last().unwrap();
        assert_eq!(kind, "run.failed");
        assert_eq!(
            failed["error"],
            "The agent said: export STRIPE_SECRET_KEY=[secret: STRIPE_SECRET_KEY]"
        );
    }

    async fn setup_failing() -> Setup {
        setup(Box::new(|_run, _callbacks, _stop| {
            Box::pin(async move {
                HarnessResult::new(
                    Status::Failed,
                    format!("The agent said: export STRIPE_SECRET_KEY={SECRET_VALUE}"),
                )
            })
        }))
        .await
    }

    /// A lead's context: a run that may start helpers, woken at `wake` when given; it spends the
    /// workspace's money in slices.
    fn lead_context(base_url: &str, wake: Option<u64>) -> Arc<RunContext> {
        let mut body: Value = serde_json::from_str(
            &serde_json::to_string(&json!({
                "run": { "id": RUN, "workspaceId": "w", "kind": "task", "agent": { "id": "opencode", "name": "OpenCode", "harness": "opencode" }, "status": "queued" },
                "instruction": "Work on the task MKT-1: Draft launch emails",
                "model": { "provider": "openai", "id": "gpt-6.2-sol", "apiKey": "sk-workspace-real-key", "baseUrl": base_url },
                "mcp": { "url": "http://api:4302/mcp", "token": format!("ofr_test.{RUN}") },
                "rules": { "*": "allowed" },
                "budget": { "maxCostCents": 500, "maxMinutes": 30 },
                "spend": { "borrow": true, "sliceCents": 100 },
                "person": { "userId": "b7c1a3e0-0000-4000-8000-000000000001", "name": "Alex Morgan" },
                "workspace": { "id": "w", "name": "Acme" },
                "folder": "/Marketing/Spring launch", "storageUrl": "http://storage.test",
                "swarm": { "role": "lead", "depth": 0, "canStartHelpers": true },
            }))
            .unwrap(),
        )
        .unwrap();
        if let Some(turn) = wake {
            body["swarm"]["wake"] =
                json!({ "reason": "helpers", "text": "Your helpers have news.", "turn": turn });
        }
        Arc::new(RunContext::parse(body.to_string().as_bytes()).unwrap())
    }

    /// contracts/agent-swarms.md, "Waiting and waking": a lead's turn ends while its helpers work
    /// and `turn-ended` answers `park`. The run sends no last event; `run.parked` says what it used
    /// and saved so far, and the runner's records keep that for its next claim. Woken, that claim
    /// names its turn, reports the run's totals at each turn's end and to the ledger, and ends
    /// with them, every turn's files included.
    #[tokio::test]
    async fn parks_a_lead_without_a_last_event_and_its_wake_carries_on_with_the_runs_totals() {
        let (model_url, _) =
            fake_model(json!({ "prompt_tokens": 1000, "completion_tokens": 100 })).await;
        let setup = setup(Box::new(|run, callbacks, _stop| {
            Box::pin(async move {
                let swarm = run.swarm.clone().expect("a lead's run has its turns");
                assert_eq!(call_model(&run, "gpt-6.2-sol").await, 200);
                let woken = swarm.context.wake.is_some();
                let said = if woken {
                    "Combined their work."
                } else {
                    "Started 2 helpers."
                };
                callbacks.event(HarnessEvent::Delta(said.into()));
                let answer = swarm
                    .turns
                    .ended(swarm.turns.first(), "end_turn", Some(said.into()))
                    .await;
                HarnessResult {
                    changed_files: vec![if woken {
                        "/Marketing/Spring launch/emails.md".into()
                    } else {
                        "/Marketing/Spring launch/plan.md".into()
                    }],
                    ..HarnessResult::new(
                        if answer == crate::api::TurnAnswer::Park {
                            Status::Parked
                        } else {
                            Status::Finished
                        },
                        said,
                    )
                }
            })
        }))
        .await;
        let store = Arc::new(crate::records::MemoryStore::default());
        let coding = Coding {
            parked: Some(store.clone()),
            ..setup.coding
        };
        let approvals = || {
            Arc::new(TestApprovals {
                api: setup.api.clone(),
                answer: Mutex::new(None),
            })
        };

        // The first claim parks.
        setup
            .api
            .answers
            .lock()
            .unwrap()
            .push_back(crate::api::TurnAnswer::Park);
        let ended = coding
            .run(lead_context(&model_url, None), approvals(), |_| {})
            .await;
        assert_eq!(ended, Ended::Parked);
        let events = setup.memory.of(RUN);
        assert_eq!(
            kinds(&events),
            ["run.started", "message.completed", "run.parked"]
        );
        // 1,000 input and 100 output tokens of gpt-6.2-sol: 0.3 cents.
        assert_eq!(
            events.last().unwrap().1,
            json!({
                "turn": 1,
                "usage": { "inputTokens": 1000, "outputTokens": 100, "costCents": 0.3 },
                "workingSeconds": 0,
                "changedFiles": ["/Marketing/Spring launch/plan.md"],
                "conflicts": [],
            })
        );
        assert_eq!(
            setup.api.turns.lock().unwrap()[0],
            json!({
                "turn": 1,
                "stopReason": "end_turn",
                "usage": { "inputTokens": 1000, "outputTokens": 100, "costCents": 0.3, "workingSeconds": 0 },
                "spentCents": 0.3,
                "summary": "Started 2 helpers.",
            })
        );
        let parked = store.parked.lock().unwrap()[RUN].clone();
        assert_eq!(parked.turn, 1);
        assert_eq!(parked.carried.cost_cents, Some(0.3));

        // Woken: the next claim, at turn 2, carries on from the first.
        setup.memory.events.lock().unwrap().clear();
        let ended = coding
            .run(lead_context(&model_url, Some(2)), approvals(), |_| {})
            .await;
        assert_eq!(ended, Ended::Finished("Combined their work.".into()));
        let events = setup.memory.of(RUN);
        assert_eq!(events[0].0, "run.started");
        assert_eq!(events[0].1["turn"], 2);
        assert_eq!(
            setup.api.turns.lock().unwrap()[1],
            json!({
                "turn": 2,
                "stopReason": "end_turn",
                "usage": { "inputTokens": 2000, "outputTokens": 200, "costCents": 0.6, "workingSeconds": 0 },
                "spentCents": 0.6,
                "summary": "Combined their work.",
            })
        );
        let (kind, finished) = events.last().unwrap();
        assert_eq!(kind, "run.finished");
        assert_eq!(
            finished["usage"],
            json!({ "inputTokens": 2000, "outputTokens": 200, "costCents": 0.6 })
        );
        assert_eq!(
            finished["changedFiles"],
            json!([
                "/Marketing/Spring launch/plan.md",
                "/Marketing/Spring launch/emails.md"
            ])
        );
        // The ledger heard the run's spend so far at each claim's first borrow.
        assert_eq!(*setup.api.borrows.lock().unwrap(), [0.0, 0.3]);
        // Nothing is carried on once it ended.
        assert!(store.parked.lock().unwrap().is_empty());
    }
}
