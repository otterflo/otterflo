//! The runner protocol, as contracts/agent-runs.md has it under "Runner protocol" and "Events".
//! Runners share one consumer group, so each run goes to one of them.

use crate::prices::CustomPrice;
use crate::rules::Rules;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fmt;

/// API → runners: `runId`.
pub const RUNS_STREAM: &str = "otterflo:runs";
/// API → runners: `runId`, `type`, and for `resume` `approvalId`, `decision`, `message`, `by`;
/// for `rules` `rules` (JSON text).
pub const RUN_CONTROL_STREAM: &str = "otterflo:run-control";
/// Runners → API: `runId`, `type`, `data` (JSON).
pub const RUN_EVENTS_STREAM: &str = "otterflo:run-events";
/// The runners' consumer group on the runs and control streams.
pub const RUNNER_GROUP: &str = "runner";
/// Redis pub/sub between runner instances: control messages for runs another one works on.
pub const RUNNER_CONTROL_CHANNEL: &str = "otterflo:runner:control";
/// `<harness id>|<runner>` → until when (ms since the epoch) it can run that harness.
pub const AGENTS_AVAILABLE_KEY: &str = "otterflo:agents:available";
/// In that hash, `sandbox:docker|<runner>` says the runner can start sandboxes now.
pub const SANDBOX_REPORT: &str = "sandbox:docker";
/// In the same report, while this runner runs people's cloud machines (`MACHINES=on` on E2B)
/// and can start Claude Code (contracts/agent-runs.md, "A person's cloud machine").
pub const MACHINES_REPORT: &str = "sandbox:machines";
/// The built-in agent's harness: its own sandbox image, speaking ACP.
pub const BUILT_IN_HARNESS: &str = "otterflo";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Decision {
    AllowOnce,
    AlwaysAllow,
    Deny,
}

impl Decision {
    pub fn parse(value: &str) -> Option<Decision> {
        match value {
            "allow_once" => Some(Decision::AllowOnce),
            "always_allow" => Some(Decision::AlwaysAllow),
            "deny" => Some(Decision::Deny),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonRef {
    pub user_id: String,
    pub name: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Budget {
    pub max_cost_cents: f64,
    pub max_minutes: f64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgentRef {
    pub id: String,
    pub name: String,
    pub harness: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModelRef {
    pub provider: String,
    pub id: String,
}

/// The run, as the API describes it. The rest of its fields pass through in `run.started`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunInfo {
    pub id: String,
    #[serde(default)]
    pub workspace_id: String,
    /// `task` or `chat`: a chat's repos open no pull request when it ends (contracts/github.md,
    /// "Chats"). Empty when the API didn't say.
    #[serde(default)]
    pub kind: String,
    pub agent: AgentRef,
    pub status: String,
    #[serde(default)]
    pub finished_at: Option<String>,
    /// What the run used so far, as the API keeps it: a woken lead's earlier turns
    /// (contracts/agent-swarms.md, "Waiting and waking"). Zero for a run that hasn't worked yet.
    #[serde(default)]
    pub usage: Option<RunUsageInfo>,
    /// The files the run changed so far, as the API keeps them: a woken lead's earlier turns'.
    #[serde(default)]
    pub changed_files: Vec<String>,
    #[serde(default)]
    pub conflicts: Vec<String>,
}

/// A run's usage as the API keeps it (`Run.usage`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunUsageInfo {
    #[serde(default)]
    pub input_tokens: u64,
    #[serde(default)]
    pub output_tokens: u64,
    /// None: a model without a price, so the cost isn't known.
    #[serde(default)]
    pub cost_cents: Option<f64>,
}

/// The paths a helper may change (contracts/agent-swarms.md, "Scope"), as workspace paths.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct HelperScope {
    /// Only this helper changes them while it works: everything else in its folder is read only
    /// to it.
    #[serde(default)]
    pub write: Vec<String>,
    /// Text files several helpers may change, only through `write_file` with `baseVersion`:
    /// never in the sandbox.
    #[serde(default)]
    pub shared: Vec<String>,
}

/// A helper's part of the context: who leads it and what it may change.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SwarmHelper {
    pub lead_agent: String,
    #[serde(default)]
    pub scope: HelperScope,
    /// `lead_branch` or `pull_requests` (contracts/agent-swarms.md, "Repos").
    #[serde(default)]
    pub combine: String,
}

/// A lead's last wake: why, the turn's prompt, and the turn it starts.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SwarmWake {
    /// `helpers`, `message` or `timeout`.
    pub reason: String,
    pub text: String,
    pub turn: u64,
}

/// The context's `swarm` (contracts/agent-swarms.md, "Runner protocol"): a lead, a run that may
/// start helpers, or a helper. A run with it calls `turn-ended` when each of its agent's prompts
/// ends; a run without it ends as it always did.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SwarmContext {
    /// `lead` or `helper`.
    pub role: String,
    #[serde(default)]
    pub depth: u32,
    /// The run gets the helper tools (`start_helpers` and the rest).
    #[serde(default)]
    pub can_start_helpers: bool,
    #[serde(default)]
    pub helper: Option<SwarmHelper>,
    /// Set on a lead's context once it was woken: its `text` is the turn's prompt.
    #[serde(default)]
    pub wake: Option<SwarmWake>,
}

impl SwarmContext {
    /// A helper's scope: what save-back, the view and the git proxy hold it to. None for a lead.
    pub fn scope(&self) -> Option<&HelperScope> {
        self.helper
            .as_ref()
            .filter(|_| self.role == "helper")
            .map(|helper| &helper.scope)
    }
}

/// A message of the run's `history`, oldest first: a chat's earlier messages, and for a woken lead
/// its own earlier turns (contracts/agent-swarms.md, "Runner protocol").
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct HistoryMessage {
    /// `user` or `assistant`.
    pub role: String,
    pub content: String,
    #[serde(default)]
    pub name: String,
}

/// The run's model with its key. The key stays in memory: never log it or send it to Redis.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextModel {
    pub provider: String,
    pub id: String,
    #[serde(default)]
    pub api_key: Option<String>,
    #[serde(default)]
    pub base_url: Option<String>,
    /// The workspace's model provider that serves the run. None: no provider does, so the
    /// server's development key may.
    #[serde(default)]
    pub provider_id: Option<String>,
    /// The provider's saved key can't be decrypted on this server.
    #[serde(default)]
    pub key_unreadable: bool,
    /// The workspace's prices for the provider's models the runner's table doesn't have.
    #[serde(default)]
    pub prices: Vec<CustomPrice>,
}

impl ContextModel {
    /// The run is on Otterflo Cloud's models.
    pub fn is_cloud(&self) -> bool {
        self.provider_id.as_deref() == Some(CLOUD_PROVIDER_ID)
    }
}

impl fmt::Debug for ContextModel {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ContextModel")
            .field("provider", &self.provider)
            .field("id", &self.id)
            .field("api_key", &self.api_key.as_ref().map(|_| "[hidden]"))
            .field("base_url", &self.base_url)
            .field("provider_id", &self.provider_id)
            .field("key_unreadable", &self.key_unreadable)
            .field("prices", &self.prices)
            .finish()
    }
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpAccess {
    pub url: String,
    pub token: String,
}

impl fmt::Debug for McpAccess {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("McpAccess")
            .field("url", &self.url)
            .field("token", &"[hidden]")
            .finish()
    }
}

/// How a run spends money: it borrows it from the workspace's budgets in slices
/// (contracts/spend.md, "Slices").
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpendTerms {
    pub borrow: bool,
    /// What the proxy borrows at least, in cents.
    pub slice_cents: f64,
}

#[derive(Clone, Debug, Deserialize)]
pub struct WorkspaceRef {
    pub id: String,
    pub name: String,
}

/// A run's generated files (`agentFiles`).
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct AgentFiles {
    pub files: Vec<AgentFile>,
    #[serde(default)]
    pub generation: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct AgentFile {
    /// Relative to the run's folder: `AGENTS.md`, `CLAUDE.md`, `.otterflo/MAP.md`.
    pub path: String,
    pub content: String,
}

/// A plan-first run's plan while it plans (contracts/agent-runs.md, "Plan first").
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
pub struct PlanContext {
    /// `planning` until the person approves the plan.
    #[serde(default)]
    pub status: String,
    /// The rules the run gets once its plan is approved, shaped as its `rules`.
    #[serde(default)]
    pub rules: Rules,
}

/// A field that is there, null or not: `Some(None)` for null, while a missing one stays `None`.
fn present<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

/// One model the router may pick (contracts/model-routing.md, "The routing table"): its thinking
/// level, and whether it sees images.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RouteCandidate {
    pub provider: String,
    pub id: String,
    #[serde(default)]
    pub thinking: Option<String>,
    #[serde(default)]
    pub images: bool,
}

/// The key and address for one provider of a routing table: what the context's `model` carries
/// for the run's own model. The key stays in memory: never log it or send it to Redis.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutingCredential {
    pub provider: String,
    #[serde(default)]
    pub api_key: Option<String>,
    #[serde(default)]
    pub base_url: Option<String>,
    #[serde(default)]
    pub provider_id: Option<String>,
    #[serde(default)]
    pub key_unreadable: bool,
    #[serde(default)]
    pub prices: Vec<CustomPrice>,
}

impl RoutingCredential {
    /// The run's model as `model` would carry it, for one of this provider's candidates.
    pub fn model(&self, id: &str) -> ContextModel {
        ContextModel {
            provider: self.provider.clone(),
            id: id.to_string(),
            api_key: self.api_key.clone(),
            base_url: self.base_url.clone(),
            provider_id: self.provider_id.clone(),
            key_unreadable: self.key_unreadable,
            prices: self.prices.clone(),
        }
    }
}

impl fmt::Debug for RoutingCredential {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RoutingCredential")
            .field("provider", &self.provider)
            .field("api_key", &self.api_key.as_ref().map(|_| "[hidden]"))
            .field("base_url", &self.base_url)
            .field("provider_id", &self.provider_id)
            .field("key_unreadable", &self.key_unreadable)
            .field("prices", &self.prices)
            .finish()
    }
}

/// The deployment's classifier for Auto (contracts/model-routing.md, "Classifier"): server
/// runners only. Its calls are priced per token from the price table (`classifier_price_id`);
/// an older API's `centsPerCall` is ignored. The key stays in memory: never log it.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClassifierContext {
    pub provider: String,
    pub id: String,
    /// The classifier's wire format: `typesafe-system-one`, the only one the proxy forwards.
    pub api: String,
    pub base_url: String,
    pub api_key: String,
}

impl fmt::Debug for ClassifierContext {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ClassifierContext")
            .field("provider", &self.provider)
            .field("id", &self.id)
            .field("api", &self.api)
            .field("base_url", &self.base_url)
            .field("api_key", &"[hidden]")
            .finish()
    }
}

/// The classifier wire format the proxy forwards (`POST /systemone`).
pub const CLASSIFIER_API: &str = "typesafe-system-one";

/// The provider the price table names classifier models under.
pub const CLASSIFIER_PRICE_PROVIDER: &str = "typesafe";

/// The price table's id for a classifier model (contracts/model-routing.md, "Classifier"): Jev is
/// priced as TypeSafe's whichever service serves it, so OpenRouter's `typesafe/jev-1.14` and
/// `~typesafe/jev-latest` are `jev-1.14` and `jev-latest`, under `CLASSIFIER_PRICE_PROVIDER`.
pub fn classifier_price_id(id: &str) -> String {
    let id = id.trim().trim_start_matches('~');
    id.strip_prefix("typesafe/").unwrap_or(id).to_string()
}

/// A run on Auto (contracts/model-routing.md, "The routing table"): by class, then effort, the
/// models the router tries in order; the default (the context's `model`); each provider's key;
/// and the classifier, if the deployment has one.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextRouting {
    #[serde(default)]
    pub classes: Vec<String>,
    #[serde(default)]
    pub table: BTreeMap<String, BTreeMap<String, Vec<RouteCandidate>>>,
    pub default: RouteCandidate,
    #[serde(default)]
    pub credentials: Vec<RoutingCredential>,
    #[serde(default)]
    pub classifier: Option<ClassifierContext>,
}

impl ContextRouting {
    /// Every model the table names, the default first, each once.
    pub fn models(&self) -> Vec<&RouteCandidate> {
        let mut out: Vec<&RouteCandidate> = vec![&self.default];
        for efforts in self.table.values() {
            for candidates in efforts.values() {
                for candidate in candidates {
                    if !out
                        .iter()
                        .any(|seen| seen.provider == candidate.provider && seen.id == candidate.id)
                    {
                        out.push(candidate);
                    }
                }
            }
        }
        out
    }

    /// The key and address for a provider's models, if the API sent one.
    pub fn credential(&self, provider: &str) -> Option<&RoutingCredential> {
        self.credentials.iter().find(|c| c.provider == provider)
    }
}

/// `GET /internal/runs/:runId/context`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunContext {
    pub run: RunInfo,
    /// The run as the API sent it, for `run.started`.
    #[serde(skip)]
    pub run_raw: Value,
    pub instruction: String,
    /// The files attached to the run's chat message (contracts/agent-runs.md, "Images in a run"):
    /// the images among them go to the model with the first prompt. Empty from an API before them.
    #[serde(default)]
    pub attachments: Vec<crate::images::Attachment>,
    pub model: ContextModel,
    pub mcp: McpAccess,
    /// The rules now: while the run plans first, every change tool is Off in them.
    #[serde(default)]
    pub rules: Rules,
    /// `{ status: "planning", rules }` while the run plans first (contracts/agent-runs.md, "Plan
    /// first"): `rules` are its rules once the plan is approved. None (missing or null): it
    /// doesn't plan, or an API from before plans.
    #[serde(default)]
    pub plan: Option<PlanContext>,
    pub budget: Budget,
    /// Null: the run spends no money from the workspace's budgets (a person's own plan, or a run
    /// from before budgets), so the proxy borrows nothing.
    #[serde(default)]
    pub spend: Option<SpendTerms>,
    pub person: PersonRef,
    pub workspace: WorkspaceRef,
    /// The workspace folder a task run works in, such as "/Marketing/Spring launch".
    #[serde(default)]
    pub folder: Option<String>,
    /// The storage service as the API reaches it.
    #[serde(default)]
    pub storage_url: Option<String>,
    /// Where an agent's small, quick calls go.
    #[serde(default)]
    pub fast_model: Option<ModelRef>,
    /// How long a coding agent's approval card waits (MCP_APPROVAL_TIMEOUT_SECONDS).
    #[serde(default)]
    pub approval_timeout_seconds: Option<f64>,
    /// The inline workspace map for the run's person (contracts/workspace-map.md), or null.
    #[serde(default)]
    pub workspace_map: Option<String>,
    /// The run's generated files (contracts/agents-anywhere.md, "In a run"): `AGENTS.md`,
    /// `CLAUDE.md` and, past their size, `.otterflo/MAP.md`, served read only at the run's folder.
    /// `None`: an API from before them, so the workspace map is served as before. `Some(None)`:
    /// null, so nothing is.
    #[serde(default, deserialize_with = "present")]
    pub agent_files: Option<Option<AgentFiles>>,
    /// The skills a coding agent gets as copies in its own skills folder (contracts/skills.md,
    /// "In a sandbox"). `None`: an API from before skills, so nothing is written or removed.
    /// `Some(None)` (null) or an empty list: none this run, and a session's earlier run's go.
    /// Never in the built-in agent's run file (`SHARED_KEYS`): its guide lists them.
    #[serde(default, deserialize_with = "present")]
    pub skills: Option<Option<Vec<crate::skills::ContextSkill>>>,
    /// The run's session (contracts/agent-runs.md, "Sessions"): its sandbox is the session's,
    /// paused between runs. None: a sandbox of its own, as a run without a session.
    #[serde(default)]
    pub session: Option<crate::sessions::SessionRef>,
    /// The GitHub repos mounted in a task run's folder (contracts/github.md, "Runs"): checked out
    /// in the sandbox, fetched and pushed through the git proxy.
    #[serde(default)]
    pub repos: Vec<crate::git_proxy::RepoContext>,
    /// What the API wants of each repo's turns, by mount id (contracts/git-changes.md,
    /// "Capturing a turn's changes" and "Drop"): `repos[].changes` and `repos[].drops`, read from
    /// the context as it came (`parse`). A repo missing here: an API from before them, so nothing
    /// is captured and nothing dropped.
    #[serde(skip)]
    pub repo_turns: std::collections::HashMap<String, RepoTurns>,
    /// The secrets the run may get, without their values (contracts/secrets.md, "API to
    /// runner"): fetched right before its agent starts.
    #[serde(default)]
    pub secrets: Vec<crate::secrets::SecretRef>,
    /// The person's cloud machine the run works on (contracts/agent-runs.md, "A person's cloud
    /// machine"), or null: a run on the person's own Claude plan, in a box of their machine.
    #[serde(default)]
    pub machine: Option<crate::machines::MachineRef>,
    /// A lead's or a helper's part (contracts/agent-swarms.md, "Runner protocol"), or None: a run
    /// that neither leads nor helps, or an API from before them.
    #[serde(default)]
    pub swarm: Option<SwarmContext>,
    /// The run's history: a woken lead's agent that can't load its session starts from it.
    #[serde(default)]
    pub history: Vec<HistoryMessage>,
    /// The run's messages its agent doesn't have yet (contracts/agent-runs.md, "Messages while a
    /// run works"): sent before this runner held the run. Its inbox starts with them. Empty from an
    /// API from before them.
    #[serde(default)]
    pub messages: Vec<crate::inbox::RunMessage>,
    /// How hard the run works (contracts/model-routing.md, "Effort"): `low` to `ultra`. None: an
    /// API from before it; the agent works at `medium`.
    #[serde(default)]
    pub effort: Option<String>,
    /// The run is on Auto: the models the built-in agent's router picks from
    /// (contracts/model-routing.md). None: the run's `model` alone.
    #[serde(default)]
    pub routing: Option<ContextRouting>,
    /// The context's own values the built-in agent's run file passes on, as the API sent them
    /// (`SHARED_KEYS`). Never the model's key or the MCP token.
    #[serde(skip)]
    pub shared: serde_json::Map<String, Value>,
}

/// One repo's part in turn changes (contracts/git-changes.md): whether the API keeps its turns'
/// changes (`changes`), and the turns of its conversation someone undid before they were pushed,
/// which this run drops from its checkout before its agent starts (`drops`, oldest first).
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoTurns {
    #[serde(default)]
    pub changes: bool,
    #[serde(default)]
    pub drops: Vec<TurnDrop>,
}

/// A turn to drop from the checkout: `repos[].drops[]`. `title` is the turn's first words, for the
/// "Undo: <title>" commit and what the agent is told.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnDrop {
    pub undo_id: String,
    pub run_id: String,
    pub turn: u64,
    pub start_sha: String,
    pub end_sha: String,
    #[serde(default)]
    pub title: String,
}

/// `repos[].changes` and `repos[].drops` by `repos[].mountId`. The repos themselves are
/// `RepoContext`s (git_proxy.rs), which don't carry these: they are read here from the raw
/// context, and a repo whose fields don't parse is left out, as from an API from before them.
fn repo_turns(raw: &Value) -> std::collections::HashMap<String, RepoTurns> {
    raw.get("repos")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|repo| {
            let mount = repo.get("mountId")?.as_str()?.to_string();
            let turns: RepoTurns = serde_json::from_value(repo.clone()).ok()?;
            (turns.changes || !turns.drops.is_empty()).then_some((mount, turns))
        })
        .collect()
}

/// What the built-in agent's run file passes on from the context (contracts/builtin-agent.md).
/// `guide` is the instruction sections of the run's AGENTS.md, which coding agents read from
/// their sandbox's agent files: the built-in agent gets none of those, so it gets them here.
/// `effort` is how hard its model works, when the API sends one.
pub const SHARED_KEYS: [&str; 11] = [
    "instruction",
    "history",
    "person",
    "workspace",
    "folder",
    "rules",
    "approvalTimeoutSeconds",
    "guide",
    "workspaceMap",
    "swarm",
    // contracts/model-routing.md, "Effort": the agent maps it to its model's thinking level.
    "effort",
];

/// `model.providerId` of a run on Otterflo Cloud's models (contracts/cloud-services.md, "How a run
/// uses it"): `apiKey` is the run's token for the cloud's model gateway (`ofcm_…`) and `baseUrl`
/// the gateway's address for the model's provider; `prices` are the cloud's.
pub const CLOUD_PROVIDER_ID: &str = "cloud";

impl RunContext {
    pub fn parse(body: &[u8]) -> Result<RunContext, serde_json::Error> {
        let raw: Value = serde_json::from_slice(body)?;
        let mut context: RunContext = serde_json::from_value(raw.clone())?;
        // A cloud run pays the cloud's rates: they win over the runner's table.
        if context.model.is_cloud() {
            for price in &mut context.model.prices {
                price.over_table = true;
            }
        }
        if let Some(routing) = &mut context.routing {
            for credential in &mut routing.credentials {
                if credential.provider_id.as_deref() == Some(CLOUD_PROVIDER_ID) {
                    for price in &mut credential.prices {
                        price.over_table = true;
                    }
                }
            }
        }
        context.run_raw = raw.get("run").cloned().unwrap_or(Value::Null);
        context.repo_turns = repo_turns(&raw);
        context.shared = SHARED_KEYS
            .iter()
            .filter_map(|key| raw.get(*key).map(|value| (key.to_string(), value.clone())))
            .collect();
        Ok(context)
    }

    pub fn is_coding(&self) -> bool {
        self.run.agent.harness != BUILT_IN_HARNESS
    }

    /// While the run plans first: the rules it gets once its plan is approved.
    pub fn planning(&self) -> Option<&Rules> {
        self.plan
            .as_ref()
            .filter(|plan| plan.status == "planning")
            .map(|plan| &plan.rules)
    }

    /// The rules the run works by once any plan of its is approved. What the runner sets up for
    /// the whole run at its start (dependency installs, the sandbox's network, what the agent is
    /// told about pushes) goes by them.
    pub fn rules_after_plan(&self) -> &Rules {
        self.planning().unwrap_or(&self.rules)
    }
}

/// `hold` and `release`: the MCP server holds one of the run's tool calls for an approval, or no
/// longer does. The run's clock stops while one is held.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Control {
    /// `reason: "moved"`: a move's stop. The run commits what is uncommitted in its checkouts as
    /// "WIP: moved from <from>", pushes its branches under `git_push`, and reports them on its
    /// `run.finished` (contracts/github.md, "Moving keeps the code").
    #[serde(rename = "stop")]
    Stop {
        #[serde(rename = "runId")]
        run_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        from: Option<String>,
    },
    #[serde(rename = "resume")]
    Resume {
        #[serde(rename = "runId")]
        run_id: String,
        #[serde(rename = "approvalId")]
        approval_id: String,
        decision: Decision,
        message: Option<String>,
        by: Option<PersonRef>,
    },
    #[serde(rename = "hold")]
    Hold {
        #[serde(rename = "runId")]
        run_id: String,
        #[serde(rename = "approvalId")]
        approval_id: String,
    },
    #[serde(rename = "release")]
    Release {
        #[serde(rename = "runId")]
        run_id: String,
        #[serde(rename = "approvalId")]
        approval_id: String,
    },
    /// The MCP server answered a lead's `wait_for_helpers` with `yield`: its turn ends after
    /// `HELPERS_YIELD_SECONDS` of working time if it hasn't ended (contracts/agent-swarms.md,
    /// "Runner protocol").
    #[serde(rename = "yield")]
    Yield {
        #[serde(rename = "runId")]
        run_id: String,
    },
    /// A lead's `message_helper` with `interrupt`: the helper's turn ends now, and `turn-ended`
    /// answers the message as its next prompt.
    #[serde(rename = "steer")]
    Steer {
        #[serde(rename = "runId")]
        run_id: String,
    },
    /// A person's message for the run while its agent works (contracts/agent-runs.md, "Messages
    /// while a run works"): to the agent after its current step (`steer`) or its current work
    /// (`follow_up`), never ending its turn. Not the swarm `steer` above.
    #[serde(rename = "message")]
    Message {
        #[serde(rename = "runId")]
        run_id: String,
        #[serde(flatten)]
        message: crate::inbox::RunMessage,
    },
    /// Its sender took a message back before the agent had it.
    #[serde(rename = "drop_message")]
    DropMessage {
        #[serde(rename = "runId")]
        run_id: String,
        #[serde(rename = "messageId")]
        message_id: String,
    },
    /// A plan-first run's plan was approved (contracts/agent-runs.md, "Plan first"): its sandbox
    /// tools and pushes follow `rules` from now on, and it no longer plans. JSON text in a control
    /// stream entry, an object between runners and in a remote runner's work poll.
    #[serde(rename = "rules")]
    Rules {
        #[serde(rename = "runId")]
        run_id: String,
        #[serde(deserialize_with = "some_rules")]
        rules: Rules,
    },
}

/// A `rules` control's rules: an object with a rule in it. Anything else drops the control, since
/// no rules at all would run every tool by its default.
fn some_rules<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<Rules, D::Error> {
    let rules = Rules::deserialize(deserializer)?;
    if rules.is_empty() {
        return Err(serde::de::Error::custom("the control has no rules"));
    }
    Ok(rules)
}

impl Control {
    pub fn run_id(&self) -> &str {
        match self {
            Control::Stop { run_id, .. }
            | Control::Resume { run_id, .. }
            | Control::Hold { run_id, .. }
            | Control::Release { run_id, .. }
            | Control::Yield { run_id }
            | Control::Steer { run_id }
            | Control::Message { run_id, .. }
            | Control::DropMessage { run_id, .. }
            | Control::Rules { run_id, .. } => run_id,
        }
    }

    /// A move's stop: the place it moves from, as people know it (None for any other control).
    pub fn moved_from(&self) -> Option<String> {
        match self {
            Control::Stop {
                reason: Some(reason),
                from,
                ..
            } if reason == "moved" => Some(
                from.as_deref()
                    .map(str::trim)
                    .filter(|from| !from.is_empty())
                    .unwrap_or("this runner")
                    .chars()
                    .take(200)
                    .collect(),
            ),
            _ => None,
        }
    }
}

pub fn is_uuid(value: &str) -> bool {
    let groups: Vec<&str> = value.split('-').collect();
    groups.len() == 5
        && groups
            .iter()
            .zip([8, 4, 4, 4, 12])
            .all(|(group, len)| group.len() == len && group.chars().all(|c| c.is_ascii_hexdigit()))
}

fn field<'a>(fields: &'a [(String, String)], name: &str) -> Option<&'a str> {
    fields
        .iter()
        .find(|(key, _)| key == name)
        .map(|(_, value)| value.as_str())
}

/// The run id in an `otterflo:runs` entry.
pub fn parse_run_entry(fields: &[(String, String)]) -> Option<String> {
    field(fields, "runId")
        .filter(|id| is_uuid(id))
        .map(str::to_string)
}

/// A control message in an `otterflo:run-control` entry.
pub fn parse_control_entry(fields: &[(String, String)]) -> Option<Control> {
    let run_id = field(fields, "runId").filter(|id| is_uuid(id))?.to_string();
    let approval = || {
        field(fields, "approvalId")
            .filter(|id| is_uuid(id))
            .map(str::to_string)
    };
    match field(fields, "type")? {
        "stop" => Some(Control::Stop {
            run_id,
            reason: field(fields, "reason").map(str::to_string),
            from: field(fields, "from").map(str::to_string),
        }),
        "hold" => Some(Control::Hold {
            run_id,
            approval_id: approval()?,
        }),
        "release" => Some(Control::Release {
            run_id,
            approval_id: approval()?,
        }),
        "yield" => Some(Control::Yield { run_id }),
        "steer" => Some(Control::Steer { run_id }),
        "message" => Some(Control::Message {
            run_id,
            message: crate::inbox::RunMessage {
                message_id: field(fields, "messageId")
                    .filter(|id| is_uuid(id))?
                    .to_string(),
                text: field(fields, "text")
                    .filter(|text| !text.trim().is_empty())?
                    .to_string(),
                name: field(fields, "name").unwrap_or_default().to_string(),
                delivery: crate::inbox::Delivery::parse(field(fields, "delivery")?)?,
            },
        }),
        "drop_message" => Some(Control::DropMessage {
            run_id,
            message_id: field(fields, "messageId")
                .filter(|id| is_uuid(id))?
                .to_string(),
        }),
        "rules" => {
            let rules = serde_json::from_str::<Value>(field(fields, "rules")?).ok()?;
            Some(Control::Rules {
                run_id,
                rules: some_rules(rules).ok()?,
            })
        }
        "resume" => {
            let approval_id = approval()?;
            let decision = Decision::parse(field(fields, "decision")?)?;
            let message = field(fields, "message")
                .map(str::trim)
                .filter(|m| !m.is_empty())
                .map(str::to_string);
            let by = field(fields, "by").and_then(|by| serde_json::from_str::<PersonRef>(by).ok());
            Some(Control::Resume {
                run_id,
                approval_id,
                decision,
                message,
                by,
            })
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RUN: &str = "3f8e1c2a-0000-4000-8000-000000000001";

    fn fields(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    #[test]
    fn reads_run_and_control_entries() {
        assert_eq!(
            parse_run_entry(&fields(&[("runId", RUN)])).as_deref(),
            Some(RUN)
        );
        assert_eq!(parse_run_entry(&fields(&[("runId", "nope")])), None);
        assert_eq!(
            parse_control_entry(&fields(&[("runId", RUN), ("type", "stop")])),
            Some(Control::Stop {
                run_id: RUN.into(),
                reason: None,
                from: None
            })
        );
        // A move's stop names where it moves from (contracts/github.md, "Moving keeps the code").
        let moved = parse_control_entry(&fields(&[
            ("runId", RUN),
            ("type", "stop"),
            ("reason", "moved"),
            ("from", "alex-server"),
        ]))
        .unwrap();
        assert_eq!(moved.moved_from().as_deref(), Some("alex-server"));
        let unnamed: Control = serde_json::from_str(&format!(
            r#"{{"type":"stop","runId":"{RUN}","reason":"moved"}}"#
        ))
        .unwrap();
        assert_eq!(unnamed.moved_from().as_deref(), Some("this runner"));
        let plain: Control =
            serde_json::from_str(&format!(r#"{{"type":"stop","runId":"{RUN}"}}"#)).unwrap();
        assert_eq!(plain.moved_from(), None);
        assert_eq!(
            parse_control_entry(&fields(&[
                ("runId", RUN),
                ("type", "resume"),
                ("approvalId", RUN),
                ("decision", "deny"),
                ("message", " Not now "),
                ("by", r#"{"userId":"u","name":"Alex Morgan"}"#),
            ])),
            Some(Control::Resume {
                run_id: RUN.into(),
                approval_id: RUN.into(),
                decision: Decision::Deny,
                message: Some("Not now".into()),
                by: Some(PersonRef {
                    user_id: "u".into(),
                    name: "Alex Morgan".into()
                }),
            })
        );
        assert_eq!(
            parse_control_entry(&fields(&[
                ("runId", RUN),
                ("type", "resume"),
                ("approvalId", RUN),
                ("decision", "maybe")
            ])),
            None
        );
        let loose = parse_control_entry(&fields(&[
            ("runId", RUN),
            ("type", "resume"),
            ("approvalId", RUN),
            ("decision", "allow_once"),
            ("by", "not json"),
        ]));
        assert!(matches!(
            loose,
            Some(Control::Resume {
                by: None,
                message: None,
                ..
            })
        ));
    }

    #[test]
    fn reads_hold_and_release() {
        assert_eq!(
            parse_control_entry(&fields(&[
                ("runId", RUN),
                ("type", "hold"),
                ("approvalId", RUN)
            ])),
            Some(Control::Hold {
                run_id: RUN.into(),
                approval_id: RUN.into()
            })
        );
        assert_eq!(
            parse_control_entry(&fields(&[
                ("runId", RUN),
                ("type", "release"),
                ("approvalId", RUN)
            ])),
            Some(Control::Release {
                run_id: RUN.into(),
                approval_id: RUN.into()
            })
        );
        assert_eq!(
            parse_control_entry(&fields(&[("runId", RUN), ("type", "hold")])),
            None
        );
    }

    #[test]
    fn sends_control_messages_between_runners_as_json() {
        let resume = Control::Resume {
            run_id: RUN.into(),
            approval_id: RUN.into(),
            decision: Decision::AllowOnce,
            message: None,
            by: None,
        };
        let text = serde_json::to_string(&resume).unwrap();
        assert!(text.contains(r#""type":"resume""#) && text.contains(r#""decision":"allow_once""#));
        assert_eq!(serde_json::from_str::<Control>(&text).unwrap(), resume);
    }

    #[test]
    fn reads_a_context_and_keeps_the_key_out_of_logs() {
        let body = serde_json::json!({
            "run": { "id": RUN, "workspaceId": "w", "kind": "task", "agent": { "id": "opencode", "name": "OpenCode", "harness": "opencode" }, "status": "queued", "extra": 1 },
            "instruction": "Work on MKT-1", "history": [],
            "model": { "provider": "anthropic", "id": "claude-sonnet-5-5", "apiKey": "sk-secret", "baseUrl": null },
            "mcp": { "url": "http://api:4302/mcp", "token": "ofr_secret", "expiresAt": "2026-11-22T00:00:00Z" },
            "rules": { "shell": "ask", "*": "ask" }, "budget": { "maxCostCents": 500, "maxMinutes": 30 },
            "person": { "userId": "u", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
            "folder": "/Marketing/Spring launch", "storageUrl": "http://storage:4303",
            "fastModel": { "provider": "anthropic", "id": "claude-haiku-5-5" }, "approvalTimeoutSeconds": 300,
        });
        let context = RunContext::parse(body.to_string().as_bytes()).unwrap();
        assert!(context.is_coding());
        assert_eq!(context.run_raw["extra"], 1);
        assert_eq!(context.approval_timeout_seconds, Some(300.0));
        let printed = format!("{context:?}");
        assert!(!printed.contains("sk-secret") && !printed.contains("ofr_secret"));
        // A context from before budgets: no spend terms, no prices.
        assert_eq!(context.spend, None);
        assert!(context.model.prices.is_empty());
    }

    #[test]
    fn reads_effort_and_routing_and_keeps_their_keys_out_of_logs() {
        let body = serde_json::json!({
            "run": { "id": RUN, "agent": { "id": "otterflo", "name": "Otterflo", "harness": "otterflo" }, "status": "queued" },
            "instruction": "Plan the launch", "history": [],
            "model": { "provider": "anthropic", "id": "claude-sonnet-5-5", "apiKey": "sk-ant", "baseUrl": null },
            "mcp": { "url": "http://api:4302/mcp", "token": "ofr_secret", "expiresAt": "2026-11-22T00:00:00Z" },
            "budget": { "maxCostCents": 500, "maxMinutes": 30 },
            "person": { "userId": "u", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
            "effort": "high",
            "routing": {
                "classes": ["quick", "analysis"],
                "table": {
                    "quick": { "high": [{ "provider": "anthropic", "id": "claude-haiku-5-5", "thinking": "high", "images": true }] },
                    "analysis": { "high": [
                        { "provider": "openai", "id": "gpt-6.2-sol", "thinking": "high", "images": true },
                        { "provider": "anthropic", "id": "claude-sonnet-5-5", "thinking": "high", "images": true }
                    ] }
                },
                "default": { "provider": "anthropic", "id": "claude-sonnet-5-5", "thinking": "high", "images": true },
                "credentials": [
                    { "provider": "anthropic", "apiKey": "sk-ant", "baseUrl": null, "providerId": "cloud", "keyUnreadable": false,
                      "prices": [{ "model": "claude-haiku-5-5", "input": 1, "output": 5, "cachedInput": null }] },
                    { "provider": "openai", "apiKey": "sk-oai", "baseUrl": null, "providerId": "p-1", "keyUnreadable": false,
                      "prices": [{ "model": "gpt-6.2-sol", "input": 1, "output": 5, "cachedInput": null }] }
                ],
                "classifier": { "provider": "typesafe", "id": "jev-latest", "api": "typesafe-system-one", "baseUrl": "https://classifier.example.com/v1", "apiKey": "ts-secret", "centsPerCall": 0.1 }
            }
        });
        let context = RunContext::parse(body.to_string().as_bytes()).unwrap();
        assert_eq!(context.effort.as_deref(), Some("high"));
        // The run file passes the effort on as it came.
        assert_eq!(context.shared["effort"], "high");
        let routing = context.routing.as_ref().unwrap();
        let models: Vec<String> = routing
            .models()
            .iter()
            .map(|m| format!("{}/{}", m.provider, m.id))
            .collect();
        assert_eq!(
            models,
            [
                "anthropic/claude-sonnet-5-5",
                "openai/gpt-6.2-sol",
                "anthropic/claude-haiku-5-5"
            ]
        );
        // A cloud credential's prices are the cloud's, over the table; a workspace's are not.
        assert!(routing.credential("anthropic").unwrap().prices[0].over_table);
        assert!(!routing.credential("openai").unwrap().prices[0].over_table);
        assert_eq!(routing.classifier.as_ref().unwrap().id, "jev-latest");
        let printed = format!("{context:?}");
        for secret in ["sk-ant", "sk-oai", "ts-secret", "ofr_secret"] {
            assert!(!printed.contains(secret), "a key is in the log");
        }
        // A context from before them: no effort, no routing, nothing passed on.
        let mut old = body.clone();
        old.as_object_mut().unwrap().remove("effort");
        old.as_object_mut().unwrap().remove("routing");
        let context = RunContext::parse(old.to_string().as_bytes()).unwrap();
        assert!(context.effort.is_none() && context.routing.is_none());
        assert!(!context.shared.contains_key("effort"));
    }

    #[test]
    fn tells_agent_files_from_null_from_an_api_before_them() {
        let mut body = serde_json::json!({
            "run": { "id": RUN, "agent": { "id": "claude-code", "name": "Claude Code", "harness": "claude-code" }, "status": "queued" },
            "instruction": "Hi",
            "model": { "provider": "anthropic", "id": "claude-sonnet-5-5" },
            "mcp": { "url": "http://api:4302/internal/mcp", "token": "ofr_x" },
            "budget": { "maxCostCents": 500, "maxMinutes": 30 },
            "person": { "userId": "u", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
        });
        assert_eq!(
            RunContext::parse(body.to_string().as_bytes())
                .unwrap()
                .agent_files,
            None
        );
        body["agentFiles"] = serde_json::Value::Null;
        assert_eq!(
            RunContext::parse(body.to_string().as_bytes())
                .unwrap()
                .agent_files,
            Some(None)
        );
        body["agentFiles"] = serde_json::json!({ "generation": 7, "files": [{ "path": "AGENTS.md", "content": "# Acme" }] });
        assert_eq!(
            RunContext::parse(body.to_string().as_bytes())
                .unwrap()
                .agent_files,
            Some(Some(AgentFiles {
                generation: 7,
                files: vec![AgentFile {
                    path: "AGENTS.md".into(),
                    content: "# Acme".into()
                }]
            }))
        );
    }

    /// contracts/skills.md, "In a sandbox": `skills` missing (an API from before skills) is told
    /// from null and `[]` (none this run); the built-in agent's run file never passes it on.
    #[test]
    fn tells_skills_from_none_from_an_api_before_them() {
        let mut body = serde_json::json!({
            "run": { "id": RUN, "agent": { "id": "claude-code", "name": "Claude Code", "harness": "claude-code" }, "status": "queued" },
            "instruction": "Hi",
            "model": { "provider": "anthropic", "id": "claude-sonnet-5-5" },
            "mcp": { "url": "http://api:4302/internal/mcp", "token": "ofr_x" },
            "budget": { "maxCostCents": 500, "maxMinutes": 30 },
            "person": { "userId": "u", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
        });
        let parse = |body: &Value| RunContext::parse(body.to_string().as_bytes()).unwrap();
        assert_eq!(parse(&body).skills, None);
        body["skills"] = Value::Null;
        assert_eq!(parse(&body).skills, Some(None));
        body["skills"] = serde_json::json!([]);
        assert_eq!(parse(&body).skills, Some(Some(Vec::new())));
        body["skills"] = serde_json::json!([
            { "id": "1b77e9f2-0000-4000-8000-000000000001", "name": "launch-email", "title": "Launch email",
              "scope": "team", "where": "Fernway", "path": "/Fernway/Skills/Launch email",
              "files": [
                  { "path": "SKILL.md", "size": 15, "content": "IyBMYXVuY2ggZW1haWwK" },
                  { "path": "assets/big.pdf", "size": 900000, "content": null },
              ] },
            { "id": "1b77e9f2-0000-4000-8000-000000000002", "name": "client-kickoff", "title": "Client kickoff",
              "scope": "workspace", "where": "Acme Studio", "path": "/Skills/Client kickoff",
              "files": [{ "path": "SKILL.md", "size": 5, "content": "IyBIaQo=" }] },
        ]);
        let context = parse(&body);
        let skills = context.skills.clone().unwrap().unwrap();
        assert_eq!(skills.len(), 2);
        assert_eq!(
            (skills[0].name.as_str(), skills[0].place.as_str()),
            ("launch-email", "Fernway")
        );
        assert_eq!(
            skills[0].files[0].content.as_deref(),
            Some("IyBMYXVuY2ggZW1haWwK")
        );
        assert_eq!(skills[0].files[1].content, None);
        assert_eq!(skills[1].scope, "workspace");
        assert_eq!(skills[1].path, "/Skills/Client kickoff");
        assert!(!SHARED_KEYS.contains(&"skills"));
        assert!(!context.shared.contains_key("skills"));
    }

    #[test]
    fn keeps_the_guide_for_the_built_in_agent_and_nothing_from_an_api_before_it() {
        let mut body = serde_json::json!({
            "run": { "id": RUN, "agent": { "id": "otterflo", "name": "Otterflo", "harness": "otterflo" }, "status": "queued" },
            "instruction": "Hi",
            "model": { "provider": "anthropic", "id": "claude-sonnet-5-5" },
            "mcp": { "url": "http://api:4302/internal/mcp", "token": "ofr_x" },
            "budget": { "maxCostCents": 500, "maxMinutes": 30 },
            "person": { "userId": "u", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
        });
        assert!(
            !RunContext::parse(body.to_string().as_bytes())
                .unwrap()
                .shared
                .contains_key("guide")
        );
        body["guide"] =
            serde_json::json!("## Instructions for every agent\n\nWrite in American English.\n");
        let context = RunContext::parse(body.to_string().as_bytes()).unwrap();
        assert_eq!(
            context.shared["guide"],
            "## Instructions for every agent\n\nWrite in American English.\n"
        );
        body["guide"] = serde_json::Value::Null;
        assert_eq!(
            RunContext::parse(body.to_string().as_bytes())
                .unwrap()
                .shared["guide"],
            serde_json::Value::Null
        ); // How hard its model works, when the API says (contracts/builtin-agent.md, "Run file").
        assert!(!context.shared.contains_key("effort"));
        body["effort"] = serde_json::json!("high");
        assert_eq!(
            RunContext::parse(body.to_string().as_bytes())
                .unwrap()
                .shared["effort"],
            "high"
        );
    }

    #[test]
    fn reads_the_spend_terms_and_the_workspace_prices() {
        let body = serde_json::json!({
            "run": { "id": RUN, "agent": { "id": "otterflo", "name": "Otterflo", "harness": "otterflo" }, "status": "queued" },
            "instruction": "Hi",
            "model": { "provider": "openai-compatible", "id": "llama3.3:70b", "baseUrl": "http://llm:8000/v1",
                       "prices": [{ "model": "llama3.3:70b", "input": 0.6, "output": 2.4, "cachedInput": null }] },
            "mcp": { "url": "http://api:4302/internal/mcp", "token": "ofr_x" },
            "budget": { "maxCostCents": 500, "maxMinutes": 30 },
            "spend": { "borrow": true, "sliceCents": 100 },
            "person": { "userId": "u", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
        });
        let context = RunContext::parse(body.to_string().as_bytes()).unwrap();
        assert_eq!(
            context.spend,
            Some(SpendTerms {
                borrow: true,
                slice_cents: 100.0
            })
        );
        assert_eq!(context.model.prices.len(), 1);
        assert_eq!(context.model.prices[0].output, 2.4);
        assert!(!context.model.prices[0].over_table);
    }

    #[test]
    fn reads_a_cloud_run_whose_prices_are_otterflo_clouds() {
        let body = serde_json::json!({
            "run": { "id": RUN, "agent": { "id": "opencode", "name": "OpenCode", "harness": "opencode" }, "status": "queued" },
            "instruction": "Hi",
            "model": { "provider": "anthropic", "id": "claude-sonnet-5-5", "apiKey": "ofcm_secret", "baseUrl": "https://cloud.otterflo.com/models/anthropic",
                       "providerId": "cloud", "keyUnreadable": false,
                       "prices": [
                           { "model": "claude-sonnet-5-5", "input": 2, "output": 10, "cachedInput": 0.1 },
                           { "model": "claude-haiku-5-5", "input": 0.1, "output": 0.5, "cachedInput": 0.01,
                             "longContext": { "over": 100000, "input": 0.5, "output": 2.5, "cachedInput": 0.05 } }
                       ] },
            "mcp": { "url": "http://api:4302/internal/mcp", "token": "ofr_x" },
            "budget": { "maxCostCents": 500, "maxMinutes": 30 },
            "person": { "userId": "u", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
        });
        let context = RunContext::parse(body.to_string().as_bytes()).unwrap();
        assert!(context.model.is_cloud());
        assert!(context.model.prices.iter().all(|price| price.over_table));
        assert!(!format!("{context:?}").contains("ofcm_secret"));
        // The cloud's long-context tier comes through, and a call over its threshold counts at it,
        // as the cloud's model gateway counts it: 150,000 in and 2,000 out at $0.50 and $2.50.
        let now = chrono::Utc::now();
        let haiku = |input| {
            crate::prices::step_cost_cents_with(
                &context.model.prices,
                "anthropic",
                "claude-haiku-5-5",
                crate::prices::StepUsage::tokens(input, 2_000, 0),
                now,
            )
            .unwrap()
        };
        assert!((haiku(150_000) - 8.0).abs() < 1e-9);
        assert!((haiku(100_000) - 1.1).abs() < 1e-9);
        assert_eq!(
            crate::prices::highest_rates_with(
                &context.model.prices,
                "anthropic",
                "claude-haiku-5-5",
                now
            )
            .map(|rates| (rates.input, rates.output)),
            Some((0.5, 2.5))
        );
    }

    /// contracts/git-changes.md: each repo's `changes` and `drops`, by its mount, read beside the
    /// repo itself; a repo with neither, or from an API from before them, isn't listed.
    #[test]
    fn reads_which_repos_keep_their_turns_and_the_turns_to_drop() {
        let repo = |mount: &str| {
            serde_json::json!({ "mountId": mount, "path": "/Engineering/app", "repo": "acme/app", "baseBranch": "main",
                "branch": "otterflo/chat-4f0e2a77-rate-limit", "branchMade": true, "gitProxyUrl": "http://proxy:4311/acme/app.git",
                "gitToken": "ofg_x", "author": { "name": "Claude Code for Alex Morgan", "email": "agents@otterflo.invalid" } })
        };
        let mut kept = repo("m-1");
        kept["changes"] = serde_json::json!(true);
        kept["drops"] = serde_json::json!([{ "undoId": "u-1", "runId": RUN, "turn": 2,
            "startSha": "a".repeat(40), "endSha": "b".repeat(40), "title": "Add a Retry-After header" }]);
        let mut broken = repo("m-3");
        broken["drops"] = serde_json::json!("not a list");
        let body = serde_json::json!({
            "run": { "id": RUN, "agent": { "id": "opencode", "name": "OpenCode", "harness": "opencode" }, "status": "queued" },
            "instruction": "Hi",
            "model": { "provider": "anthropic", "id": "claude-sonnet-5-5" },
            "mcp": { "url": "http://api:4302/internal/mcp", "token": "ofr_x" },
            "budget": { "maxCostCents": 500, "maxMinutes": 30 },
            "person": { "userId": "u", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
            "repos": [kept, repo("m-2"), broken],
        });
        let context = RunContext::parse(body.to_string().as_bytes()).unwrap();
        assert_eq!(context.repos.len(), 3);
        assert_eq!(context.repo_turns.len(), 1);
        let turns = &context.repo_turns["m-1"];
        assert!(turns.changes);
        assert_eq!(
            turns.drops,
            [TurnDrop {
                undo_id: "u-1".into(),
                run_id: RUN.into(),
                turn: 2,
                start_sha: "a".repeat(40),
                end_sha: "b".repeat(40),
                title: "Add a Retry-After header".into(),
            }]
        );
    }

    #[test]
    fn knows_a_uuid() {
        assert!(is_uuid(RUN));
        assert!(is_uuid("3F8E1C2A-0000-4000-8000-00000000000A"));
        assert!(!is_uuid("3f8e1c2a-0000-4000-8000-00000000000"));
        assert!(!is_uuid("3f8e1c2a00004000800000000000001"));
    }

    /// contracts/agent-swarms.md, "Runner protocol": a lead's and a helper's `swarm`, a woken
    /// lead's history and its usage so far; `yield` and `steer` on the control stream.
    #[test]
    fn reads_a_leads_and_a_helpers_swarm_and_their_controls() {
        let body = serde_json::json!({
            "run": { "id": RUN, "agent": { "id": "opencode", "name": "OpenCode", "harness": "opencode" }, "status": "queued",
                     "usage": { "inputTokens": 1200, "outputTokens": 300, "costCents": 4.5 }, "changedFiles": ["/Engineering/plan.md"], "conflicts": [] },
            "instruction": "Work on DEV-13",
            "history": [{ "role": "user", "content": "Rebuild the pricing page.", "name": "Alex Morgan" }],
            "model": { "provider": "anthropic", "id": "claude-sonnet-5-5" },
            "mcp": { "url": "http://api:4302/internal/mcp", "token": "ofr_x" },
            "budget": { "maxCostCents": 120, "maxMinutes": 15 },
            "person": { "userId": "u", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
            "swarm": { "role": "helper", "depth": 1, "canStartHelpers": false,
                       "helper": { "leadAgent": "Claude Code", "scope": { "write": ["/Engineering/web/src/pricing"], "shared": ["/Engineering/web/prices.json"] }, "combine": "lead_branch" } },
        });
        let context = RunContext::parse(body.to_string().as_bytes()).unwrap();
        let swarm = context.swarm.clone().unwrap();
        assert_eq!(swarm.role, "helper");
        assert_eq!(swarm.depth, 1);
        assert!(!swarm.can_start_helpers);
        let scope = swarm.scope().unwrap();
        assert_eq!(scope.write, ["/Engineering/web/src/pricing"]);
        assert_eq!(scope.shared, ["/Engineering/web/prices.json"]);
        assert_eq!(swarm.helper.as_ref().unwrap().lead_agent, "Claude Code");
        assert_eq!(context.history[0].name, "Alex Morgan");
        assert_eq!(context.run.usage.unwrap().cost_cents, Some(4.5));
        assert_eq!(context.run.changed_files, ["/Engineering/plan.md"]);
        // The built-in agent's run file passes it on.
        assert_eq!(context.shared["swarm"]["role"], "helper");

        // A woken lead: no scope, and the turn its claim starts.
        let lead = serde_json::json!({ "role": "lead", "depth": 0, "canStartHelpers": true,
            "wake": { "reason": "helpers", "text": "Your helpers have news.", "turn": 3 } });
        let lead: SwarmContext = serde_json::from_value(lead).unwrap();
        assert_eq!(lead.scope(), None);
        assert_eq!(lead.wake.as_ref().unwrap().turn, 3);
        // A run that neither leads nor helps, and an API from before them: no swarm.
        let mut plain = body.clone();
        plain["swarm"] = serde_json::Value::Null;
        assert!(
            RunContext::parse(plain.to_string().as_bytes())
                .unwrap()
                .swarm
                .is_none()
        );
        plain.as_object_mut().unwrap().remove("swarm");
        assert!(
            RunContext::parse(plain.to_string().as_bytes())
                .unwrap()
                .swarm
                .is_none()
        );

        assert_eq!(
            parse_control_entry(&fields(&[("runId", RUN), ("type", "yield")])),
            Some(Control::Yield { run_id: RUN.into() })
        );
        assert_eq!(
            parse_control_entry(&fields(&[("runId", RUN), ("type", "steer")])),
            Some(Control::Steer { run_id: RUN.into() })
        );
        // Between runners, and in a remote runner's work poll, as JSON.
        let steer: Control =
            serde_json::from_str(&format!(r#"{{"type":"steer","runId":"{RUN}"}}"#)).unwrap();
        assert_eq!(steer.run_id(), RUN);
        assert_eq!(
            serde_json::to_string(&Control::Yield { run_id: RUN.into() }).unwrap(),
            format!(r#"{{"type":"yield","runId":"{RUN}"}}"#)
        );
    }

    #[test]
    fn reads_a_persons_message_for_a_working_run_apart_from_the_swarms_steer() {
        const MESSAGE: &str = "3f8e1c2a-0000-4000-8000-0000000000aa";
        let message = crate::inbox::RunMessage {
            message_id: MESSAGE.into(),
            text: "Use the blue logo.".into(),
            name: "Alex Morgan".into(),
            delivery: crate::inbox::Delivery::Steer,
        };
        assert_eq!(
            parse_control_entry(&fields(&[
                ("runId", RUN),
                ("type", "message"),
                ("messageId", MESSAGE),
                ("text", "Use the blue logo."),
                ("name", "Alex Morgan"),
                ("delivery", "steer"),
            ])),
            Some(Control::Message {
                run_id: RUN.into(),
                message: message.clone()
            })
        );
        assert_eq!(
            parse_control_entry(&fields(&[
                ("runId", RUN),
                ("type", "drop_message"),
                ("messageId", MESSAGE)
            ])),
            Some(Control::DropMessage {
                run_id: RUN.into(),
                message_id: MESSAGE.into()
            })
        );
        // Nothing half-made.
        for bad in [
            vec![
                ("runId", RUN),
                ("type", "message"),
                ("messageId", MESSAGE),
                ("text", "x"),
                ("delivery", "interrupt"),
            ],
            vec![
                ("runId", RUN),
                ("type", "message"),
                ("messageId", "nope"),
                ("text", "x"),
                ("delivery", "steer"),
            ],
            vec![
                ("runId", RUN),
                ("type", "message"),
                ("messageId", MESSAGE),
                ("text", " "),
                ("delivery", "steer"),
            ],
            vec![("runId", RUN), ("type", "drop_message")],
        ] {
            assert_eq!(parse_control_entry(&fields(&bad)), None);
        }
        // Between runners, and in a remote runner's work poll, as JSON.
        let json = format!(
            r#"{{"type":"message","runId":"{RUN}","messageId":"{MESSAGE}","text":"Use the blue logo.","name":"Alex Morgan","delivery":"steer"}}"#
        );
        let read: Control = serde_json::from_str(&json).unwrap();
        assert_eq!(read.run_id(), RUN);
        assert_eq!(
            serde_json::to_value(&read).unwrap(),
            serde_json::from_str::<serde_json::Value>(&json).unwrap()
        );
        let dropped: Control = serde_json::from_str(&format!(
            r#"{{"type":"drop_message","runId":"{RUN}","messageId":"{MESSAGE}"}}"#
        ))
        .unwrap();
        assert_eq!(dropped.run_id(), RUN);
        // The context's messages, and an API from before them.
        let context = RunContext::parse(
            serde_json::json!({
                "run": { "id": RUN, "agent": { "id": "opencode", "name": "OpenCode", "harness": "opencode" }, "status": "queued" },
                "instruction": "Draft the launch post.",
                "model": { "provider": "anthropic", "id": "claude-sonnet-5-5" },
                "mcp": { "url": "http://api:4302/internal/mcp", "token": "ofr_x" },
                "budget": { "maxCostCents": 120, "maxMinutes": 15 },
                "person": { "userId": "u", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
                "messages": [{ "messageId": MESSAGE, "text": "Use the blue logo.", "name": "Alex Morgan", "delivery": "steer" }],
            })
            .to_string()
            .as_bytes(),
        )
        .unwrap();
        assert_eq!(context.messages, [message]);
    }

    /// contracts/agent-runs.md, "Plan first": a planning run's `plan`, and the `rules` control
    /// that ends its planning: JSON text in a control stream entry, an object as JSON.
    #[test]
    fn reads_a_planning_runs_plan_and_the_rules_control() {
        use crate::rules::Rule::{Allowed, Ask, Off};
        use crate::rules::rules;
        let mut body = serde_json::json!({
            "run": { "id": RUN, "agent": { "id": "claude-code", "name": "Claude Code", "harness": "claude-code" }, "status": "queued" },
            "instruction": "Fix the login page",
            "model": { "provider": "anthropic", "id": "claude-sonnet-5-5" },
            "mcp": { "url": "http://api:4302/internal/mcp", "token": "ofr_x" },
            "rules": { "*": "ask", "shell": "off", "read": "allowed" },
            "plan": { "status": "planning", "rules": { "*": "ask", "shell": "allowed", "read": "allowed" } },
            "budget": { "maxCostCents": 500, "maxMinutes": 30 },
            "person": { "userId": "u", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
        });
        let parse = |body: &Value| RunContext::parse(body.to_string().as_bytes()).unwrap();
        let context = parse(&body);
        // Read through `serde_json::Value`, as every context is: its keys come sorted.
        let approved = rules(&[("*", Ask), ("read", Allowed), ("shell", Allowed)]);
        assert_eq!(context.planning(), Some(&approved));
        assert_eq!(context.rules_after_plan(), &approved);
        assert_eq!(context.rules.get("shell"), Some(Off));
        // The built-in agent's run file passes no plan on.
        assert!(!context.shared.contains_key("plan"));
        // Not planning: null, missing (an API from before plans), or another status.
        for plan in [
            Value::Null,
            serde_json::json!({ "status": "approved", "rules": { "shell": "allowed" } }),
        ] {
            body["plan"] = plan;
            let context = parse(&body);
            assert_eq!(context.planning(), None);
            assert_eq!(context.rules_after_plan(), &context.rules);
        }
        body.as_object_mut().unwrap().remove("plan");
        assert_eq!(parse(&body).plan, None);

        let control = parse_control_entry(&fields(&[
            ("runId", RUN),
            ("type", "rules"),
            ("rules", r#"{"*":"ask","shell":"allowed"}"#),
        ]))
        .unwrap();
        let expected = Control::Rules {
            run_id: RUN.into(),
            rules: rules(&[("*", Ask), ("shell", Allowed)]),
        };
        assert_eq!(control, expected);
        assert_eq!(control.run_id(), RUN);
        // Rules that can't be read drop the control: no rules at all would run every default.
        for bad in [
            "not json",
            "null",
            "[]",
            r#""allowed""#,
            "{}",
            r#"{"shell":"yes"}"#,
        ] {
            assert_eq!(
                parse_control_entry(&fields(&[
                    ("runId", RUN),
                    ("type", "rules"),
                    ("rules", bad)
                ])),
                None,
                "{bad}"
            );
        }
        assert_eq!(
            parse_control_entry(&fields(&[("runId", RUN), ("type", "rules")])),
            None
        );
        // Between runners and in a remote runner's work poll, `rules` is an object.
        let text = serde_json::to_string(&expected).unwrap();
        assert_eq!(
            text,
            format!(
                r#"{{"type":"rules","runId":"{RUN}","rules":{{"*":"ask","shell":"allowed"}}}}"#
            )
        );
        assert_eq!(serde_json::from_str::<Control>(&text).unwrap(), expected);
        for bad in ["null", "{}", r#""{\"shell\":\"allowed\"}""#] {
            assert!(
                serde_json::from_str::<Control>(&format!(
                    r#"{{"type":"rules","runId":"{RUN}","rules":{bad}}}"#
                ))
                .is_err(),
                "{bad}"
            );
        }
    }
}
