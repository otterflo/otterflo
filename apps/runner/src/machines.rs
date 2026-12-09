//! A person's cloud machine (contracts/agent-runs.md, "A person's cloud machine"): one E2B
//! sandbox per person per workspace, long lived and paused when idle, where the person signed in
//! to Claude themselves through Claude Code's own sign-in. Only chat and task runs they start run
//! on it, each in its conversation's box (`machine_box.rs`), with Claude Code talking to Anthropic
//! itself (`machine_network.rs`); the sign-in is a terminal relayed to them (`machine_terminal.rs`).
//!
//! The runner never reads, copies, moves or forwards anything of Claude Code's sign-in: from
//! `claude auth status` it keeps the method, the email, the plan and when the sign-in ends.
//!
//! This module holds the machines' records (`otterflo:runner:machines`), their lifecycle (made,
//! woken, paused, forgotten), the control stream the API sends them (`otterflo:machine-control`),
//! a run's machine (opened before its harness, closed after), and what a machine run adds to the
//! rest of the runner: its environment, its plan limits, and token-shaped text kept from
//! everything that leaves the machine through Otterflo ("Hardening").

use crate::api::Api;
use crate::e2b::{E2bProvider, E2bSandbox, MachineCreate};
use crate::machine_box::{self, BoxSandbox};
use crate::protocol::RunContext;
use crate::sandbox::{CreateOptions, ErrorCode, ExecOptions, Sandbox, SandboxNetwork, command};
use async_trait::async_trait;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Value, json};
use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio_util::sync::CancellationToken;

/// The label a machine's sandbox carries, with its id. It never carries the runner's label, so
/// no sweep of runs' sandboxes ever removes one.
pub const MACHINE_LABEL: &str = "dev.otterflo.machine";
pub const MACHINES_KEY: &str = "otterflo:runner:machines";
pub const CONTROL_STREAM: &str = "otterflo:machine-control";
const CONTROL_GROUP: &str = "runner";

pub const SIGNED_OUT: &str = "Claude Code in your cloud machine isn't signed in. Sign in to Claude again, then start the run again.";
pub const NO_MACHINE: &str =
    "Your cloud machine isn't set up. Set it up again and sign in to Claude.";
pub const LOST: &str = "Your cloud machine was lost. Set it up again and sign in to Claude.";
pub const BUSY: &str =
    "Your cloud machine was busy for an hour, so this run didn't start. Start it again.";
/// How long a run waits for a place on its machine.
const BUSY_WAIT: Duration = Duration::from_secs(3600);
const LOGOUT_WAIT: Duration = Duration::from_secs(15);
/// Claude Code's own binary, linked when the machine is set up.
pub const CLAUDE: &str = "/usr/local/bin/claude";

/// The run context's `machine` (contracts/agent-runs.md, "Which runs").
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct MachineRef {
    pub id: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct MachineSettings {
    /// Paused once it has had no run and no terminal this long (`MACHINE_IDLE_SECONDS`).
    pub idle_seconds: u64,
    /// Forgotten, with a sign-out first, after this many days unused (`MACHINE_RETENTION_DAYS`).
    pub retention_days: u64,
    /// Runs at once on one machine (`MACHINE_RUNS`).
    pub runs: usize,
    /// Its memory (`MACHINE_MEMORY_MB`); None: the template's.
    pub memory_mb: Option<u64>,
}

pub const DEFAULT_SETTINGS: MachineSettings = MachineSettings {
    idle_seconds: 120,
    retention_days: 30,
    runs: 2,
    memory_mb: None,
};

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

// --- Records --------------------------------------------------------------------------------------

/// What a runner keeps of a machine, in `otterflo:runner:machines` by its id. Only runners read it.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MachineRecord {
    pub machine_id: String,
    pub sandbox_id: String,
    /// The runner that last made, woke or used it: the one that pauses it.
    pub holder: String,
    /// `ready`, `pausing` or `paused`.
    pub state: String,
    /// The network of the runs going on it.
    #[serde(default)]
    pub network: Option<String>,
    /// What keeps it awake: `<runner>|<run id>`, or `<runner>|terminal:<id>`.
    #[serde(default, deserialize_with = "list_or_empty")]
    pub runs: Vec<String>,
    pub last_used_ms: i64,
    pub created_ms: i64,
    /// Its boxes, by name.
    #[serde(default, deserialize_with = "map_or_empty")]
    pub boxes: BTreeMap<String, BoxRecord>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BoxRecord {
    pub session_id: String,
    /// Its process 1, as the machine sees it.
    pub init: u32,
    pub last_used_ms: i64,
}

/// Redis' Lua writes an empty list as `{}`.
fn list_or_empty<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<String>, D::Error> {
    Ok(match Value::deserialize(d)? {
        Value::Array(items) => items
            .into_iter()
            .filter_map(|item| item.as_str().map(str::to_string))
            .collect(),
        _ => Vec::new(),
    })
}

fn map_or_empty<'de, D: Deserializer<'de>>(d: D) -> Result<BTreeMap<String, BoxRecord>, D::Error> {
    Ok(match Value::deserialize(d)? {
        Value::Object(map) => map
            .into_iter()
            .filter_map(|(k, v)| serde_json::from_value(v).ok().map(|v| (k, v)))
            .collect(),
        _ => BTreeMap::new(),
    })
}

/// Whether a run got its place on the machine.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Join {
    Joined,
    /// `MACHINE_RUNS` runs go on it, or runs with another network, or it is pausing.
    Busy,
    /// No such machine on record.
    Missing,
}

#[async_trait]
pub trait MachineStore: Send + Sync {
    async fn get(&self, machine_id: &str) -> anyhow::Result<Option<MachineRecord>>;
    async fn put(&self, record: &MachineRecord) -> anyhow::Result<()>;
    async fn remove(&self, machine_id: &str) -> anyhow::Result<()>;
    async fn list(&self) -> anyhow::Result<Vec<MachineRecord>>;
    /// Takes a place for `member`, atomically: at most `max`, all with one network, never while
    /// it pauses. The joiner becomes its holder.
    async fn join(
        &self,
        machine_id: &str,
        member: &str,
        network: &str,
        max: usize,
        holder: &str,
    ) -> anyhow::Result<Join>;
    /// Gives `members` their places back.
    async fn leave(&self, machine_id: &str, members: &[String], now: i64) -> anyhow::Result<()>;
    /// Marks it `pausing` when nothing keeps it awake, `holder` holds it and it was last used
    /// before `before`. True when it did.
    async fn claim_pause(
        &self,
        machine_id: &str,
        holder: &str,
        before: i64,
    ) -> anyhow::Result<bool>;
    async fn set_state(&self, machine_id: &str, state: &str) -> anyhow::Result<()>;
    async fn put_box(&self, machine_id: &str, name: &str, record: &BoxRecord)
    -> anyhow::Result<()>;
    async fn remove_box(&self, machine_id: &str, name: &str) -> anyhow::Result<()>;
    /// The sessions the API ended (`otterflo:sessions:ended`).
    async fn ended_sessions(&self) -> anyhow::Result<HashSet<String>>;
}

const JOIN: &str = r#"
local v = redis.call('HGET', KEYS[1], ARGV[1])
if not v then return 'missing' end
local r = cjson.decode(v)
local runs = r['runs']
if type(runs) ~= 'table' then runs = {} end
for _, id in ipairs(runs) do if id == ARGV[2] then return 'joined' end end
if r['state'] == 'pausing' then return 'busy' end
if #runs >= tonumber(ARGV[4]) then return 'busy' end
if #runs > 0 and r['network'] ~= ARGV[3] then return 'busy' end
table.insert(runs, ARGV[2])
r['runs'] = runs
r['network'] = ARGV[3]
r['holder'] = ARGV[5]
redis.call('HSET', KEYS[1], ARGV[1], cjson.encode(r))
return 'joined'
"#;

const LEAVE: &str = r#"
local v = redis.call('HGET', KEYS[1], ARGV[1])
if not v then return 0 end
local r = cjson.decode(v)
local drop = {}
for i = 3, #ARGV do drop[ARGV[i]] = true end
local kept = {}
local runs = r['runs']
if type(runs) ~= 'table' then runs = {} end
for _, id in ipairs(runs) do if not drop[id] then table.insert(kept, id) end end
r['runs'] = kept
if #kept == 0 then r['network'] = nil end
r['lastUsedMs'] = tonumber(ARGV[2])
redis.call('HSET', KEYS[1], ARGV[1], cjson.encode(r))
return 1
"#;

const CLAIM_PAUSE: &str = r#"
local v = redis.call('HGET', KEYS[1], ARGV[1])
if not v then return 0 end
local r = cjson.decode(v)
local runs = r['runs']
if type(runs) == 'table' and #runs > 0 then return 0 end
if r['state'] ~= 'ready' or r['holder'] ~= ARGV[2] then return 0 end
if tonumber(r['lastUsedMs']) >= tonumber(ARGV[3]) then return 0 end
r['state'] = 'pausing'
redis.call('HSET', KEYS[1], ARGV[1], cjson.encode(r))
return 1
"#;

const SET_FIELD: &str = r#"
local v = redis.call('HGET', KEYS[1], ARGV[1])
if not v then return 0 end
local r = cjson.decode(v)
if ARGV[2] == 'state' then r['state'] = ARGV[3] end
if ARGV[2] == 'box' then
  local boxes = r['boxes']
  if type(boxes) ~= 'table' then boxes = {} end
  boxes[ARGV[3]] = cjson.decode(ARGV[4])
  r['boxes'] = boxes
end
if ARGV[2] == 'unbox' then
  local boxes = r['boxes']
  if type(boxes) == 'table' then boxes[ARGV[3]] = nil end
  r['boxes'] = boxes
end
redis.call('HSET', KEYS[1], ARGV[1], cjson.encode(r))
return 1
"#;

pub struct RedisMachineStore {
    redis: redis::aio::ConnectionManager,
}

impl RedisMachineStore {
    pub fn new(redis: redis::aio::ConnectionManager) -> Self {
        Self { redis }
    }

    async fn eval(&self, script: &str, args: &[&str]) -> anyhow::Result<redis::Value> {
        let mut redis = self.redis.clone();
        let mut cmd = redis::cmd("EVAL");
        cmd.arg(script).arg(1).arg(MACHINES_KEY);
        for arg in args {
            cmd.arg(*arg);
        }
        Ok(cmd.query_async(&mut redis).await?)
    }
}

#[async_trait]
impl MachineStore for RedisMachineStore {
    async fn get(&self, machine_id: &str) -> anyhow::Result<Option<MachineRecord>> {
        let mut redis = self.redis.clone();
        let value: Option<String> = redis::cmd("HGET")
            .arg(MACHINES_KEY)
            .arg(machine_id)
            .query_async(&mut redis)
            .await?;
        Ok(value.and_then(|value| serde_json::from_str(&value).ok()))
    }

    async fn put(&self, record: &MachineRecord) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        let _: i64 = redis::cmd("HSET")
            .arg(MACHINES_KEY)
            .arg(&record.machine_id)
            .arg(serde_json::to_string(record)?)
            .query_async(&mut redis)
            .await?;
        Ok(())
    }

    async fn remove(&self, machine_id: &str) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        let _: i64 = redis::cmd("HDEL")
            .arg(MACHINES_KEY)
            .arg(machine_id)
            .query_async(&mut redis)
            .await?;
        Ok(())
    }

    async fn list(&self) -> anyhow::Result<Vec<MachineRecord>> {
        let mut redis = self.redis.clone();
        let values: Vec<String> = redis::cmd("HVALS")
            .arg(MACHINES_KEY)
            .query_async(&mut redis)
            .await?;
        Ok(values
            .iter()
            .filter_map(|value| serde_json::from_str(value).ok())
            .collect())
    }

    async fn join(
        &self,
        machine_id: &str,
        member: &str,
        network: &str,
        max: usize,
        holder: &str,
    ) -> anyhow::Result<Join> {
        let max = max.to_string();
        let answer = self
            .eval(JOIN, &[machine_id, member, network, &max, holder])
            .await?;
        Ok(match redis::from_redis_value::<String>(answer)?.as_str() {
            "joined" => Join::Joined,
            "missing" => Join::Missing,
            _ => Join::Busy,
        })
    }

    async fn leave(&self, machine_id: &str, members: &[String], now: i64) -> anyhow::Result<()> {
        let now = now.to_string();
        let mut args: Vec<&str> = vec![machine_id, &now];
        args.extend(members.iter().map(String::as_str));
        self.eval(LEAVE, &args).await?;
        Ok(())
    }

    async fn claim_pause(
        &self,
        machine_id: &str,
        holder: &str,
        before: i64,
    ) -> anyhow::Result<bool> {
        let before = before.to_string();
        let answer = self
            .eval(CLAIM_PAUSE, &[machine_id, holder, &before])
            .await?;
        Ok(redis::from_redis_value::<i64>(answer)? == 1)
    }

    async fn set_state(&self, machine_id: &str, state: &str) -> anyhow::Result<()> {
        self.eval(SET_FIELD, &[machine_id, "state", state]).await?;
        Ok(())
    }

    async fn put_box(
        &self,
        machine_id: &str,
        name: &str,
        record: &BoxRecord,
    ) -> anyhow::Result<()> {
        let record = serde_json::to_string(record)?;
        self.eval(SET_FIELD, &[machine_id, "box", name, &record])
            .await?;
        Ok(())
    }

    async fn remove_box(&self, machine_id: &str, name: &str) -> anyhow::Result<()> {
        self.eval(SET_FIELD, &[machine_id, "unbox", name]).await?;
        Ok(())
    }

    async fn ended_sessions(&self) -> anyhow::Result<HashSet<String>> {
        let mut redis = self.redis.clone();
        let ended: Vec<String> = redis::cmd("ZRANGE")
            .arg(crate::sessions::ENDED_KEY)
            .arg(0)
            .arg(-1)
            .query_async(&mut redis)
            .await?;
        Ok(ended.into_iter().collect())
    }
}

/// Records in memory, for tests.
#[derive(Default)]
pub struct MemoryMachineStore {
    pub records: Mutex<HashMap<String, MachineRecord>>,
    pub ended: Mutex<HashSet<String>>,
}

#[async_trait]
impl MachineStore for MemoryMachineStore {
    async fn get(&self, machine_id: &str) -> anyhow::Result<Option<MachineRecord>> {
        Ok(self.records.lock().unwrap().get(machine_id).cloned())
    }
    async fn put(&self, record: &MachineRecord) -> anyhow::Result<()> {
        self.records
            .lock()
            .unwrap()
            .insert(record.machine_id.clone(), record.clone());
        Ok(())
    }
    async fn remove(&self, machine_id: &str) -> anyhow::Result<()> {
        self.records.lock().unwrap().remove(machine_id);
        Ok(())
    }
    async fn list(&self) -> anyhow::Result<Vec<MachineRecord>> {
        Ok(self.records.lock().unwrap().values().cloned().collect())
    }
    async fn join(
        &self,
        machine_id: &str,
        member: &str,
        network: &str,
        max: usize,
        holder: &str,
    ) -> anyhow::Result<Join> {
        let mut records = self.records.lock().unwrap();
        let Some(record) = records.get_mut(machine_id) else {
            return Ok(Join::Missing);
        };
        if record.runs.iter().any(|m| m == member) {
            return Ok(Join::Joined);
        }
        if record.state == "pausing"
            || record.runs.len() >= max
            || (!record.runs.is_empty() && record.network.as_deref() != Some(network))
        {
            return Ok(Join::Busy);
        }
        record.runs.push(member.to_string());
        record.network = Some(network.to_string());
        record.holder = holder.to_string();
        Ok(Join::Joined)
    }
    async fn leave(&self, machine_id: &str, members: &[String], now: i64) -> anyhow::Result<()> {
        if let Some(record) = self.records.lock().unwrap().get_mut(machine_id) {
            record.runs.retain(|m| !members.contains(m));
            if record.runs.is_empty() {
                record.network = None;
            }
            record.last_used_ms = now;
        }
        Ok(())
    }
    async fn claim_pause(
        &self,
        machine_id: &str,
        holder: &str,
        before: i64,
    ) -> anyhow::Result<bool> {
        let mut records = self.records.lock().unwrap();
        let Some(record) = records.get_mut(machine_id) else {
            return Ok(false);
        };
        if !record.runs.is_empty()
            || record.state != "ready"
            || record.holder != holder
            || record.last_used_ms >= before
        {
            return Ok(false);
        }
        record.state = "pausing".into();
        Ok(true)
    }
    async fn set_state(&self, machine_id: &str, state: &str) -> anyhow::Result<()> {
        if let Some(record) = self.records.lock().unwrap().get_mut(machine_id) {
            record.state = state.into();
        }
        Ok(())
    }
    async fn put_box(
        &self,
        machine_id: &str,
        name: &str,
        record: &BoxRecord,
    ) -> anyhow::Result<()> {
        if let Some(machine) = self.records.lock().unwrap().get_mut(machine_id) {
            machine.boxes.insert(name.to_string(), record.clone());
        }
        Ok(())
    }
    async fn remove_box(&self, machine_id: &str, name: &str) -> anyhow::Result<()> {
        if let Some(machine) = self.records.lock().unwrap().get_mut(machine_id) {
            machine.boxes.remove(name);
        }
        Ok(())
    }
    async fn ended_sessions(&self) -> anyhow::Result<HashSet<String>> {
        Ok(self.ended.lock().unwrap().clone())
    }
}

// --- The account ----------------------------------------------------------------------------------

/// What the account probe keeps of `claude auth status` (contracts/agent-runs.md, "The account"):
/// the method, the email, the plan and when the sign-in ends. Never a token or anything else it
/// prints.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub method: Option<String>,
    pub email: Option<String>,
    pub plan: Option<String>,
    pub login_expires_at: Option<String>,
}

/// `max` → `Max`, `claude_max` → `Max`, `max_20x` → `Max 20x`. At most 40 letters, digits and
/// spaces, as the Mac's probe names them.
pub fn plan_name(raw: &str) -> Option<String> {
    let lower = raw.trim().to_lowercase();
    let word = lower
        .strip_prefix("claude_")
        .or_else(|| lower.strip_prefix("claude "))
        .unwrap_or(&lower);
    let plan: String = word
        .split(|c: char| c == '_' || c == '-' || c.is_whitespace())
        .filter(|part| !part.is_empty())
        .map(|part| {
            let mut chars = part.chars();
            chars
                .next()
                .map(|first| first.to_uppercase().chain(chars).collect::<String>())
                .unwrap_or_default()
        })
        .collect::<Vec<_>>()
        .join(" ");
    (!plan.is_empty()
        && plan.len() <= 40
        && plan.chars().all(|c| c.is_ascii_alphanumeric() || c == ' '))
    .then_some(plan)
}

/// Reads `claude auth status`'s JSON: whether it is signed in, and the four things kept.
pub fn parse_auth_status(output: &str) -> Option<(bool, Account)> {
    let start = output.find('{')?;
    let end = output.rfind('}')?;
    let value: Value = serde_json::from_str(output.get(start..=end)?).ok()?;
    let text = |pointer: &str| {
        value
            .pointer(pointer)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(str::to_string)
    };
    let method = text("/authMethod").filter(|m| {
        m.len() <= 40
            && m.chars()
                .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
    });
    let email = text("/email")
        .or_else(|| text("/account/email"))
        .or_else(|| text("/emailAddress"))
        .filter(|e| e.len() <= 254 && e.contains('@') && !e.chars().any(char::is_whitespace));
    let plan = text("/subscriptionType")
        .or_else(|| text("/account/subscriptionType"))
        .and_then(|p| plan_name(&p));
    let login_expires_at = text("/loginExpiresAt")
        .and_then(|t| chrono::DateTime::parse_from_rfc3339(&t).ok())
        .map(|t| {
            t.to_utc()
                .to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
        });
    let signed_in = value
        .get("loggedIn")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    Some((
        signed_in,
        Account {
            method,
            email: email.filter(|_| signed_in),
            plan: plan.filter(|_| signed_in),
            login_expires_at: login_expires_at.filter(|_| signed_in),
        },
    ))
}

/// The machine's Claude Code environment: its config folder, nothing about a model or a key
/// (contracts/agent-runs.md, "A run on the machine", step 4). The sign-in terminal, the probe
/// and runs all get it.
pub fn claude_env() -> BTreeMap<String, String> {
    BTreeMap::from([
        ("HOME".into(), machine_box::AGENT_HOME.into()),
        (
            "PATH".into(),
            "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin".into(),
        ),
        (
            "CLAUDE_CONFIG_DIR".into(),
            machine_box::CLAUDE_CONFIG.into(),
        ),
        ("DISABLE_AUTOUPDATER".into(), "1".into()),
        (
            "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC".into(),
            "1".into(),
        ),
        ("ENABLE_CLAUDEAI_MCP_SERVERS".into(), "false".into()),
        ("CLAUDE_CODE_ENTRYPOINT".into(), "otterflo".into()),
        ("NO_PROXY".into(), crate::machine_network::no_proxy(None)),
    ])
}

/// Variables that would take Claude Code off the person's sign-in, or move its config folder.
const NEVER: [&str; 6] = [
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "ANTHROPIC_MODEL",
    "ANTHROPIC_SMALL_FAST_MODEL",
];

/// A machine run's agent environment (`agents.rs`): the machine's, with the MCP timeout, the
/// adapter's protocol and the command wrapper.
pub fn agent_env(run_id: &str) -> Option<BTreeMap<String, String>> {
    if !is_machine_run(run_id) {
        return None;
    }
    let mut env = claude_env();
    env.insert(
        "MCP_TOOL_TIMEOUT".into(),
        crate::agents::MCP_TOOL_TIMEOUT_MS.to_string(),
    );
    env.insert("CLAUDE_AGENT_ACP_PROTOCOL".into(), "v1".into());
    env.insert(
        "CLAUDE_CODE_SHELL_PREFIX".into(),
        machine_box::WRAPPER.into(),
    );
    Some(env)
}

/// The last word on a machine run's agent environment, after the registry proxy's and the run's
/// secrets (`acp.rs`): no variable that would take Claude Code off the person's sign-in, the
/// machine's config folder and wrapper, and Anthropic's hosts never through the registry proxy.
pub fn finish_env(run_id: &str, env: &mut BTreeMap<String, String>) {
    if !is_machine_run(run_id) {
        return;
    }
    for name in NEVER {
        env.remove(name);
    }
    env.insert(
        "CLAUDE_CONFIG_DIR".into(),
        machine_box::CLAUDE_CONFIG.into(),
    );
    env.insert(
        "CLAUDE_CODE_SHELL_PREFIX".into(),
        machine_box::WRAPPER.into(),
    );
    for name in ["NO_PROXY", "no_proxy"] {
        let value = crate::machine_network::no_proxy(env.get(name).map(String::as_str));
        env.insert(name.into(), value);
    }
}

/// Claude Code's own features that runs on the workspace's keys deny
/// (`agents::CLAUDE_SUBAGENT_TOOLS`) and a machine run keeps, on the person's plan: its subagents
/// (`Agent`, `Workflow`) and its worktrees (`EnterWorktree`, with `ExitWorktree`, which no run
/// denies).
const PERSONS_OWN_TOOLS: [&str; 3] = ["Agent", "Workflow", "EnterWorktree"];

/// A machine run's managed settings (`agents.rs`): the run's rules, plus Claude Code's own file
/// tools kept from the config folder, and cross-session messages off (`SendMessage`, and
/// `ListAgents`, which finds the person's other sessions), which could carry one conversation
/// into another box ("Hardening"). Its own subagents and worktrees (`PERSONS_OWN_TOOLS`) stay
/// on, on the person's plan, though runs on the workspace's keys deny them
/// (contracts/agent-swarms.md, "An agent's own subagents inside one run"; contracts/agent-runs.md,
/// "A coding agent's run").
pub fn harden_settings(settings: &mut Value) {
    let deny = settings
        .pointer_mut("/permissions/deny")
        .and_then(Value::as_array_mut);
    if let Some(deny) = deny {
        deny.retain(|rule| {
            !rule
                .as_str()
                .is_some_and(|rule| PERSONS_OWN_TOOLS.contains(&rule))
        });
        for rule in [
            format!("Read(/{}/**)", machine_box::CLAUDE_CONFIG),
            format!("Edit(/{}/**)", machine_box::CLAUDE_CONFIG),
            "SendMessage".to_string(),
            "ListAgents".to_string(),
        ] {
            if !deny
                .iter()
                .any(|known| known.as_str() == Some(rule.as_str()))
            {
                deny.push(json!(rule));
            }
        }
    }
}

// --- A run's machine --------------------------------------------------------------------------------

#[derive(Default)]
struct RunState {
    machine_id: String,
    member: String,
    sandbox: Option<Arc<BoxSandbox>>,
    /// The adapter's latest plan-limit report (`_claude/rateLimit`).
    limit: Option<Value>,
    /// The plan limit the run ended at, for its `run.failed`.
    ended_at: Option<Value>,
    signed_out: bool,
}

static RUNS: LazyLock<Mutex<HashMap<String, RunState>>> = LazyLock::new(Default::default);

/// Whether the run works on a person's cloud machine.
pub fn is_machine_run(run_id: &str) -> bool {
    RUNS.lock().unwrap().contains_key(run_id)
}

/// The run's box, as its sandbox (`harness.rs`).
pub fn sandbox_of(run_id: &str) -> Option<Arc<dyn Sandbox>> {
    RUNS.lock()
        .unwrap()
        .get(run_id)
        .and_then(|run| run.sandbox.clone())
        .map(|sandbox| sandbox as Arc<dyn Sandbox>)
}

/// A `session/update` of kind `usage_update` (`acp.rs`): its plan-limit info, when it has one.
pub fn note_usage(run_id: &str, update: &Value) {
    let Some(info) = update
        .pointer("/_meta/_claude~1rateLimit")
        .filter(|v| v.is_object())
    else {
        return;
    };
    if let Some(run) = RUNS.lock().unwrap().get_mut(run_id) {
        run.limit = Some(info.clone());
    }
}

/// How Claude Code words a limit it reached (the Agent SDK's `USAGE_LIMIT_ERROR_PREFIXES`).
const USAGE_LIMIT_WORDS: [&str; 9] = [
    "You've hit your",
    "You've reached your",
    "You're out of usage credits",
    "Your org is out of usage",
    "Your seat type doesn't include usage",
    "Your usage allocation has been disabled by your admin",
    "Your group's usage limit is set to $0",
    "You're out of extra usage",
    "Your seat type doesn't include extra usage",
];

/// The ACP code of a refusal for want of a sign-in (`authRequired`).
const AUTH_REQUIRED: i64 = -32000;

fn window_words(window: Option<&str>) -> &'static str {
    match window {
        Some("five_hour") => "5-hour limit",
        Some("seven_day") => "weekly limit",
        Some("seven_day_opus") => "weekly Opus limit",
        Some("seven_day_sonnet") => "weekly Sonnet limit",
        Some("overage") | Some("seven_day_overage_included") => "extra usage",
        _ => "usage limit",
    }
}

fn reset_words(resets_at: i64, now: i64) -> String {
    let minutes = ((resets_at - now).max(0) + 59) / 60;
    let (hours, minutes) = (minutes / 60, minutes % 60);
    match (hours, minutes) {
        (0, 0) => "now".into(),
        (0, m) => format!("in {m} minute{}", if m == 1 { "" } else { "s" }),
        (h, 0) => format!("in {h} hour{}", if h == 1 { "" } else { "s" }),
        (h, m) => format!(
            "in {h} hour{} {m} minute{}",
            if h == 1 { "" } else { "s" },
            if m == 1 { "" } else { "s" }
        ),
    }
}

/// A machine run's failure in the person's words (`acp.rs`), or None for another run or another
/// error: a refusal for want of a sign-in, or the plan's limit.
pub fn failure_reason(run_id: &str, code: i64, message: &str) -> Option<String> {
    let mut runs = RUNS.lock().unwrap();
    let run = runs.get_mut(run_id)?;
    if code == AUTH_REQUIRED {
        run.signed_out = true;
        return Some(SIGNED_OUT.into());
    }
    let words = message.trim_start_matches("Internal error:").trim();
    if !USAGE_LIMIT_WORDS.iter().any(|w| words.starts_with(w)) && !message.contains("rate_limit") {
        return None;
    }
    let limit = run.limit.clone().unwrap_or(Value::Null);
    let window = limit
        .get("rateLimitType")
        .and_then(Value::as_str)
        .filter(|w| {
            w.len() <= 40
                && w.chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
        })
        .map(str::to_string);
    let resets_at = limit
        .get("resetsAt")
        .or_else(|| limit.get("overageResetsAt"))
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite() && *v > 0.0)
        .map(|v| {
            if v > 100_000_000_000.0 {
                (v / 1000.0) as i64
            } else {
                v as i64
            }
        });
    let resets = resets_at
        .and_then(|s| chrono::DateTime::from_timestamp(s, 0))
        .map(|t| t.to_rfc3339_opts(chrono::SecondsFormat::Secs, true));
    run.ended_at = Some(json!({ "window": window, "resetsAt": resets }));
    let what = window_words(window.as_deref());
    Some(match resets_at {
        Some(at) => format!(
            "Your Claude plan's {what} ran out. It resets {}.",
            reset_words(at, chrono::Utc::now().timestamp())
        ),
        None => format!(
            "Your Claude plan's {what} ran out. Claude Code said: {}",
            words.chars().take(300).collect::<String>()
        ),
    })
}

/// The plan limit a machine run ended at, for its `run.failed` (`coding.rs`).
pub fn take_plan_limit(run_id: &str) -> Option<Value> {
    RUNS.lock()
        .unwrap()
        .get_mut(run_id)
        .and_then(|run| run.ended_at.take())
}

/// Forgets a machine run once its last event is sent (`coding.rs`): its text is no longer masked.
pub fn forget(run_id: &str) {
    RUNS.lock().unwrap().remove(run_id);
}

// --- Token-shaped text ------------------------------------------------------------------------------

/// What every Anthropic credential starts with (`sk-ant-oat01-…`, `sk-ant-ort01-…`,
/// `sk-ant-api03-…`): text shaped like one never leaves a machine through Otterflo.
pub const TOKEN_PREFIX: &str = "sk-ant-";
const TOKEN_MASK: &str = "[Anthropic credential]";

fn token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '-' || c == '_'
}

/// Whether `text` holds token-shaped text.
pub fn holds_token(text: &str) -> bool {
    text.match_indices(TOKEN_PREFIX).any(|(at, _)| {
        text[at + TOKEN_PREFIX.len()..]
            .chars()
            .next()
            .is_some_and(token_char)
    })
}

/// `text` with every token-shaped run replaced; borrowed when it holds none.
pub fn mask_tokens(text: &str) -> Cow<'_, str> {
    if !holds_token(text) {
        return Cow::Borrowed(text);
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find(TOKEN_PREFIX) {
        let tail = &rest[at + TOKEN_PREFIX.len()..];
        let len = tail.find(|c: char| !token_char(c)).unwrap_or(tail.len());
        out.push_str(&rest[..at]);
        if len == 0 {
            out.push_str(TOKEN_PREFIX);
        } else {
            out.push_str(TOKEN_MASK);
        }
        rest = &tail[len..];
    }
    out.push_str(rest);
    Cow::Owned(out)
}

/// Where a machine run's streamed text must wait for its next piece: from the earliest place
/// the rest could still be the start of a token, so a token cut between two pieces is masked whole.
pub fn token_hold_back(text: &str) -> usize {
    for (at, c) in text.char_indices() {
        if c != 's' {
            continue;
        }
        let tail = &text[at..];
        let unfinished = TOKEN_PREFIX.starts_with(tail)
            || tail
                .strip_prefix(TOKEN_PREFIX)
                .is_some_and(|after| after.chars().all(token_char));
        if unfinished {
            return at;
        }
    }
    text.len()
}

/// Every string in `value`, keys included, with token-shaped text masked.
pub fn mask_tokens_value(value: &mut Value) {
    match value {
        Value::String(text) => {
            if let Cow::Owned(masked) = mask_tokens(text) {
                *text = masked;
            }
        }
        Value::Array(items) => items.iter_mut().for_each(mask_tokens_value),
        Value::Object(map) => {
            let entries: Vec<(String, Value)> = std::mem::take(map).into_iter().collect();
            for (key, mut item) in entries {
                mask_tokens_value(&mut item);
                map.insert(mask_tokens(&key).into_owned(), item);
            }
        }
        _ => {}
    }
}

/// Before a machine run's save-back (`harness.rs`): the view's changed files that hold
/// token-shaped text are dropped from its draft, never saved, and named with the reason.
pub async fn refuse_token_files(run_id: &str, sandbox: &dyn Sandbox) -> Vec<(String, String)> {
    if !is_machine_run(run_id) {
        return Vec::new();
    }
    let control = crate::workspace_view::CONTROL;
    let changes = sandbox
        .exec_root(
            &command(&["otterflo-fuse", "changes", "--control", control]),
            ExecOptions {
                cwd: Some("/".into()),
                timeout: Some(Duration::from_secs(60)),
                ..Default::default()
            },
        )
        .await;
    let Ok(changes) = changes else {
        return Vec::new();
    };
    let listed: Value = changes
        .stdout_text()
        .lines()
        .rev()
        .find_map(|line| serde_json::from_str(line.trim()).ok())
        .unwrap_or(Value::Null);
    let drafts: Vec<(String, String)> = listed["changes"]
        .as_array()
        .map(|changes| {
            changes
                .iter()
                .filter(|c| c["kind"] != "deleted")
                .filter_map(|c| {
                    Some((
                        c["path"].as_str()?.to_string(),
                        c["draft"].as_str()?.to_string(),
                    ))
                })
                .collect()
        })
        .unwrap_or_default();
    if drafts.is_empty() {
        return Vec::new();
    }
    let mut cmd = command(&[
        "sh",
        "-c",
        "for d in \"$@\"; do if grep -qsF -e \"$0\" -- \"$d\"; then printf '%s\\n' \"$d\"; fi; done",
        TOKEN_PREFIX,
    ]);
    cmd.extend(drafts.iter().map(|(_, draft)| draft.clone()));
    let Ok(found) = sandbox
        .exec_root(
            &cmd,
            ExecOptions {
                cwd: Some("/".into()),
                timeout: Some(Duration::from_secs(120)),
                ..Default::default()
            },
        )
        .await
    else {
        return Vec::new();
    };
    let holding: HashSet<String> = found.stdout_text().lines().map(str::to_string).collect();
    let refused: Vec<String> = drafts
        .iter()
        .filter(|(_, draft)| holding.contains(draft))
        .map(|(path, _)| path.clone())
        .collect();
    if refused.is_empty() {
        return Vec::new();
    }
    let mut discard = command(&["otterflo-fuse", "discard"]);
    discard.extend(refused.iter().cloned());
    discard.extend(command(&["--control", control]));
    let _ = sandbox
        .exec_root(
            &discard,
            ExecOptions {
                cwd: Some("/".into()),
                timeout: Some(Duration::from_secs(60)),
                ..Default::default()
            },
        )
        .await;
    refused
        .into_iter()
        .map(|path| {
            (
                path,
                "It holds text shaped like an Anthropic credential, which never leaves your cloud machine.".to_string(),
            )
        })
        .collect()
}

/// Before a machine run's push goes upstream (`git_proxy.rs`): refused when a line it adds holds
/// token-shaped text.
pub async fn push_refusal(run_id: &str, repo: &std::path::Path, range: &[&str]) -> Option<String> {
    if !is_machine_run(run_id) {
        return None;
    }
    let mut cmd = tokio::process::Command::new("git");
    cmd.arg("-C")
        .arg(repo)
        .args(["log", "-p", "--no-color", "--no-ext-diff", "--format="])
        .args(range)
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);
    let out = tokio::time::timeout(Duration::from_secs(120), cmd.output())
        .await
        .ok()?
        .ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    text.lines()
        .any(|line| line.starts_with('+') && !line.starts_with("+++") && holds_token(line))
        .then(|| "it adds text shaped like an Anthropic credential, which never leaves your cloud machine".to_string())
}

// --- The service ------------------------------------------------------------------------------------

static SERVICE: OnceLock<Arc<Machines>> = OnceLock::new();

/// Installs the runner's machines (`runner.rs`): once, with `MACHINES=on` on E2B.
pub fn install(machines: Arc<Machines>) {
    let _ = SERVICE.set(machines);
}

pub fn service() -> Option<Arc<Machines>> {
    SERVICE.get().cloned()
}

pub struct Machines {
    store: Arc<dyn MachineStore>,
    provider: Arc<E2bProvider>,
    api: Arc<dyn Api>,
    registry: Option<Arc<crate::registry_proxy::RegistryProxy>>,
    /// This runner's name.
    owner: String,
    pub(crate) service_token: String,
    pub settings: MachineSettings,
    /// Machines this runner has open, by id.
    handles: Mutex<HashMap<String, Arc<E2bSandbox>>>,
    /// Re-pinning while runs go, by machine.
    repins: Mutex<HashMap<String, CancellationToken>>,
    /// Open sign-in terminals, by terminal id.
    pub(crate) terminals: Mutex<HashMap<String, CancellationToken>>,
}

impl Machines {
    pub fn new(
        store: Arc<dyn MachineStore>,
        provider: Arc<E2bProvider>,
        api: Arc<dyn Api>,
        registry: Option<Arc<crate::registry_proxy::RegistryProxy>>,
        owner: &str,
        service_token: &str,
        settings: MachineSettings,
    ) -> Machines {
        Machines {
            store,
            provider,
            api,
            registry,
            owner: owner.to_string(),
            service_token: service_token.to_string(),
            settings,
            handles: Mutex::default(),
            repins: Mutex::default(),
            terminals: Mutex::default(),
        }
    }

    pub fn provider(&self) -> &Arc<E2bProvider> {
        &self.provider
    }

    pub fn store(&self) -> &Arc<dyn MachineStore> {
        &self.store
    }

    pub fn owner(&self) -> &str {
        &self.owner
    }

    /// Tells the API, once and best effort (`POST /internal/machines/:machineId/state`).
    pub(crate) async fn report(&self, machine_id: &str, body: Value) {
        match tokio::time::timeout(
            Duration::from_secs(5),
            self.api.machine_state(machine_id, &body),
        )
        .await
        {
            Ok(Ok(())) => {}
            Ok(Err(error)) => {
                tracing::debug!("Machine {machine_id}: could not tell the API its state: {error}")
            }
            Err(_) => tracing::debug!("Machine {machine_id}: the API did not answer in time"),
        }
    }

    /// Makes the person's machine: from the Claude Code template, on `internal` with Anthropic's
    /// hosts, set up for boxes, with Claude Code installed. A machine on record is kept.
    pub async fn create(&self, machine_id: &str) -> Result<MachineRecord, String> {
        if let Some(record) = self
            .store
            .get(machine_id)
            .await
            .map_err(|e| e.to_string())?
        {
            return Ok(record);
        }
        self.report(machine_id, json!({ "state": "creating" }))
            .await;
        let template = crate::e2b::default_templates()
            .get("claude-code")
            .cloned()
            .unwrap_or_default();
        let sandbox = self
            .provider
            .create_machine(
                CreateOptions {
                    image: template,
                    network: Some(SandboxNetwork::Internal),
                    workdir: Some("/".into()),
                    labels: BTreeMap::from([(MACHINE_LABEL.to_string(), machine_id.to_string())]),
                    limits: self
                        .settings
                        .memory_mb
                        .map(|memory_mb| crate::sandbox::Limits {
                            memory_mb,
                            ..crate::sandbox::DEFAULT_LIMITS
                        }),
                    ..Default::default()
                },
                &MachineCreate {
                    hosts: crate::machine_network::anthropic_hosts(),
                    paused_retention_seconds: (self.settings.retention_days + 1) * 86_400,
                },
            )
            .await
            .map_err(|e| e.message)?;
        let set_up = async {
            machine_box::set_up(&sandbox).await?;
            self.install_claude(&sandbox, &format!("machine-{machine_id}"))
                .await
        }
        .await;
        if let Err(error) = set_up {
            let _ = sandbox.stop().await;
            self.report(
                machine_id,
                json!({ "state": "gone", "reason": "sandbox_lost" }),
            )
            .await;
            return Err(error);
        }
        let now = now_ms();
        let record = MachineRecord {
            machine_id: machine_id.to_string(),
            sandbox_id: sandbox.id().to_string(),
            holder: self.owner.clone(),
            state: "ready".into(),
            last_used_ms: now,
            created_ms: now,
            ..Default::default()
        };
        self.store.put(&record).await.map_err(|e| e.to_string())?;
        self.handles
            .lock()
            .unwrap()
            .insert(machine_id.to_string(), sandbox.clone());
        let probed = self.probe(&sandbox).await.ok();
        self.report(machine_id, state_body("ready", probed.as_ref()))
            .await;
        Ok(record)
    }

    /// Claude Code, installed at start as on every E2B sandbox (`agent_install.rs`), through the
    /// registry proxy with a token of `owner`'s, and linked as `claude`.
    pub async fn install_claude(&self, sandbox: &E2bSandbox, owner: &str) -> Result<(), String> {
        let opened = self.registry.as_ref().map(|registry| {
            let opened = registry.open(owner);
            crate::registry_proxy::register(owner, opened.env.clone());
            registry.clone()
        });
        let installed = crate::agent_install::ensure(
            sandbox,
            &crate::agent_install::claude_code(),
            owner,
            &CancellationToken::new(),
        )
        .await;
        if let Some(registry) = opened {
            registry.close(owner);
            crate::registry_proxy::forget(owner);
        }
        installed?;
        let link = format!(
            "b=$(ls -d {}/node_modules/@anthropic-ai/claude-agent-sdk-linux-*/claude 2>/dev/null | head -1); [ -n \"$b\" ] || exit 3; ln -sf \"$b\" {CLAUDE}",
            crate::agent_install::CLAUDE_CODE_DIR
        );
        let out = sandbox
            .exec_root(&command(&["sh", "-c", &link]), root(30))
            .await
            .map_err(|e| e.message)?;
        if out.exit_code != 0 {
            return Err("Claude Code's own binary isn't in its install.".into());
        }
        Ok(())
    }

    /// The machine's sandbox, open on this runner or woken.
    pub async fn sandbox(&self, record: &MachineRecord) -> Result<Arc<E2bSandbox>, String> {
        if let Some(open) = self
            .handles
            .lock()
            .unwrap()
            .get(&record.machine_id)
            .cloned()
        {
            return Ok(open);
        }
        match self.provider.connect_sandbox(&record.sandbox_id).await {
            Ok(sandbox) => {
                self.handles
                    .lock()
                    .unwrap()
                    .insert(record.machine_id.clone(), sandbox.clone());
                let _ = self.store.set_state(&record.machine_id, "ready").await;
                Ok(sandbox)
            }
            Err(error) if error.code == ErrorCode::NotFound => {
                let _ = self.store.remove(&record.machine_id).await;
                self.report(
                    &record.machine_id,
                    json!({ "state": "gone", "reason": "sandbox_lost" }),
                )
                .await;
                Err(LOST.into())
            }
            Err(error) => Err(format!(
                "Your cloud machine couldn't be woken: {}",
                error.message
            )),
        }
    }

    /// Claude Code's own `claude auth status`, as the agent's user: signed in, the four kept
    /// things, and its version.
    pub async fn probe(
        &self,
        sandbox: &E2bSandbox,
    ) -> Result<(bool, Account, Option<String>), String> {
        let out = sandbox
            .exec(
                &command(&[
                    "sh",
                    "-c",
                    &format!("{CLAUDE} auth status; echo; {CLAUDE} --version"),
                ]),
                ExecOptions {
                    cwd: Some(machine_box::AGENT_HOME.into()),
                    env: claude_env(),
                    timeout: Some(Duration::from_secs(30)),
                    ..Default::default()
                },
            )
            .await
            .map_err(|e| e.message)?;
        let text = out.stdout_text();
        let (signed_in, account) =
            parse_auth_status(&text).ok_or("Claude Code didn't say whether it is signed in.")?;
        let version = text
            .lines()
            .rev()
            .find(|line| line.contains("(Claude Code)"))
            .and_then(|line| line.split_whitespace().next())
            .filter(|v| {
                v.len() <= 40
                    && v.chars()
                        .all(|c| c.is_ascii_alphanumeric() || ".+-".contains(c))
            })
            .map(str::to_string);
        Ok((signed_in, account, version))
    }

    /// Opens a run's machine before its harness (`coding.rs`): a place on it, woken, its network,
    /// Claude Code there and signed in, the conversation's box with its command namespace. Err: why
    /// the run can't start, for its `run.failed`.
    pub async fn open_run(
        &self,
        ctx: &RunContext,
        network: SandboxNetwork,
        stop: &CancellationToken,
    ) -> Result<(), String> {
        let Some(reference) = &ctx.machine else {
            return Ok(());
        };
        let run_id = ctx.run.id.as_str();
        let member = format!("{}|{run_id}", self.owner);
        RUNS.lock().unwrap().insert(
            run_id.to_string(),
            RunState {
                machine_id: reference.id.clone(),
                member: member.clone(),
                ..Default::default()
            },
        );
        let waited = Instant::now();
        loop {
            let joined = self
                .store
                .join(
                    &reference.id,
                    &member,
                    crate::sessions::network_name(network),
                    self.settings.runs.max(1),
                    &self.owner,
                )
                .await
                .map_err(|e| format!("Your cloud machine's records can't be read: {e}"))?;
            match joined {
                Join::Joined => break,
                Join::Missing => return Err(NO_MACHINE.into()),
                Join::Busy if waited.elapsed() > BUSY_WAIT => return Err(BUSY.into()),
                Join::Busy => {
                    tokio::select! {
                        _ = stop.cancelled() => return Err("Stopped.".into()),
                        _ = tokio::time::sleep(Duration::from_secs(2)) => {}
                    }
                }
            }
        }
        match self.prepare(ctx, &reference.id, network, stop).await {
            Ok(()) => Ok(()),
            Err(error) => {
                let _ = self
                    .store
                    .leave(&reference.id, std::slice::from_ref(&member), now_ms())
                    .await;
                Err(error)
            }
        }
    }

    async fn prepare(
        &self,
        ctx: &RunContext,
        machine_id: &str,
        network: SandboxNetwork,
        stop: &CancellationToken,
    ) -> Result<(), String> {
        let run_id = ctx.run.id.as_str();
        let record = self
            .store
            .get(machine_id)
            .await
            .map_err(|e| e.to_string())?
            .ok_or(NO_MACHINE)?;
        let sandbox = self.sandbox(&record).await?;
        crate::machine_network::apply(&self.provider, &sandbox, network).await?;
        machine_box::set_up(&sandbox).await?;
        // Installed only when the pin changed; the config folder is never touched.
        crate::agent_install::ensure(
            sandbox.as_ref(),
            &crate::agent_install::claude_code(),
            run_id,
            stop,
        )
        .await?;
        let (signed_in, account, version) = self.probe(&sandbox).await?;
        self.report(
            machine_id,
            state_body("ready", Some(&(signed_in, account, version))),
        )
        .await;
        if !signed_in {
            return Err(SIGNED_OUT.into());
        }
        let session_id = ctx
            .session
            .as_ref()
            .map(|s| s.id.clone())
            .unwrap_or_else(|| run_id.to_string());
        let name = machine_box::box_name(&session_id);
        let kept = match record.boxes.get(&name) {
            Some(known) => BoxSandbox::attach(sandbox.clone(), &name, known.init).await,
            None => None,
        };
        let boxed = match kept {
            Some(boxed) => boxed,
            None => BoxSandbox::make(sandbox.clone(), &name).await?,
        };
        boxed.ensure_holder().await?;
        let _ = self
            .store
            .put_box(
                machine_id,
                &name,
                &BoxRecord {
                    session_id,
                    init: boxed.init,
                    last_used_ms: now_ms(),
                },
            )
            .await;
        if network != SandboxNetwork::Egress {
            let mut repins = self.repins.lock().unwrap();
            if !repins.contains_key(machine_id) {
                let stop = CancellationToken::new();
                crate::machine_network::repin_until(
                    self.provider.clone(),
                    sandbox.clone(),
                    stop.clone(),
                );
                repins.insert(machine_id.to_string(), stop);
            }
        }
        if let Some(run) = RUNS.lock().unwrap().get_mut(run_id) {
            run.sandbox = Some(Arc::new(boxed));
        }
        Ok(())
    }

    /// Closes a run's machine after its harness (`coding.rs`): its place given back, and a machine
    /// signed out by the run says so. The box stays for the conversation's next run.
    pub async fn close_run(&self, run_id: &str) {
        let (machine_id, member, signed_out) = {
            let mut runs = RUNS.lock().unwrap();
            let Some(run) = runs.get_mut(run_id) else {
                return;
            };
            run.sandbox = None;
            (run.machine_id.clone(), run.member.clone(), run.signed_out)
        };
        let _ = self
            .store
            .leave(&machine_id, std::slice::from_ref(&member), now_ms())
            .await;
        if let Ok(Some(record)) = self.store.get(&machine_id).await
            && record.runs.is_empty()
            && let Some(stop) = self.repins.lock().unwrap().remove(&machine_id)
        {
            stop.cancel();
        }
        if signed_out {
            self.report(
                &machine_id,
                json!({ "state": "ready", "signIn": "signed_out", "account": null }),
            )
            .await;
        }
    }

    /// Claude Code's own `claude auth logout` in the machine, at most 15 seconds.
    async fn logout(&self, sandbox: &E2bSandbox) -> bool {
        sandbox
            .exec(
                &command(&[CLAUDE, "auth", "logout"]),
                ExecOptions {
                    cwd: Some(machine_box::AGENT_HOME.into()),
                    env: claude_env(),
                    timeout: Some(LOGOUT_WAIT),
                    ..Default::default()
                },
            )
            .await
            .is_ok_and(|out| out.exit_code == 0)
    }

    /// Sign out: Claude Code removes and revokes its sign-in. The machine and its boxes stay.
    pub async fn sign_out(&self, machine_id: &str) -> Result<(), String> {
        let record = self
            .store
            .get(machine_id)
            .await
            .map_err(|e| e.to_string())?
            .ok_or(NO_MACHINE)?;
        let sandbox = self.sandbox(&record).await?;
        self.logout(&sandbox).await;
        let probed = self.probe(&sandbox).await.ok();
        self.report(machine_id, state_body("ready", probed.as_ref()))
            .await;
        Ok(())
    }

    /// Forget this machine: a sign-out first (a machine that can't be woken skips it), then its
    /// sandbox removed at E2B, its record gone. `reason`: `forgotten`, `expired`, `access_lost`,
    /// `turned_off`.
    pub async fn forget_machine(&self, machine_id: &str, reason: &str) {
        let record = self.store.get(machine_id).await.ok().flatten();
        if let Some(stop) = self.repins.lock().unwrap().remove(machine_id) {
            stop.cancel();
        }
        if let Some(record) = &record {
            if let Ok(sandbox) = self.sandbox(record).await {
                self.logout(&sandbox).await;
                let _ = sandbox.stop().await;
            } else {
                let _ = self.provider.kill(&record.sandbox_id).await;
            }
        }
        self.handles.lock().unwrap().remove(machine_id);
        let _ = self.store.remove(machine_id).await;
        self.report(machine_id, json!({ "state": "gone", "reason": reason }))
            .await;
    }

    /// Ends the box of an ended session (Start fresh, the chat or task deleted). The machine and
    /// its sign-in stay.
    pub async fn end_box(&self, record: &MachineRecord, name: &str) {
        let init = record.boxes.get(name).map(|b| b.init);
        if let Ok(sandbox) = self.sandbox(record).await {
            BoxSandbox::end(&sandbox, name, init).await;
        }
        let _ = self.store.remove_box(&record.machine_id, name).await;
    }

    /// Every 10 seconds (`runner.rs`): places of runs no live runner holds given back, boxes of
    /// ended sessions ended, idle machines this runner holds paused, and machines unused for
    /// `MACHINE_RETENTION_DAYS` forgotten.
    pub async fn sweep(&self, heartbeats: &HashMap<String, i64>) {
        let Ok(records) = self.store.list().await else {
            return;
        };
        let ended = self.store.ended_sessions().await.unwrap_or_default();
        let now = now_ms();
        let open: HashSet<String> = RUNS
            .lock()
            .unwrap()
            .values()
            .map(|r| r.member.clone())
            .collect();
        let terminals: HashSet<String> = self
            .terminals
            .lock()
            .unwrap()
            .keys()
            .map(|id| format!("{}|terminal:{id}", self.owner))
            .collect();
        for record in records {
            let gone: Vec<String> = record
                .runs
                .iter()
                .filter(|member| {
                    let runner = member.split('|').next().unwrap_or_default();
                    if runner == self.owner {
                        !open.contains(*member) && !terminals.contains(*member)
                    } else {
                        heartbeats
                            .get(runner)
                            .is_none_or(|at| now - at > crate::records::STALE_MS)
                    }
                })
                .cloned()
                .collect();
            if !gone.is_empty() {
                let _ = self.store.leave(&record.machine_id, &gone, now).await;
            }
            for (name, boxed) in &record.boxes {
                if ended.contains(&boxed.session_id) {
                    self.end_box(&record, name).await;
                }
            }
            let retention = self.settings.retention_days as i64 * 86_400_000;
            if record.runs.len() == gone.len() && now - record.last_used_ms > retention {
                self.forget_machine(&record.machine_id, "expired").await;
                continue;
            }
            let before = now - self.settings.idle_seconds as i64 * 1000;
            if self
                .store
                .claim_pause(&record.machine_id, &self.owner, before)
                .await
                .unwrap_or(false)
            {
                let sandbox = self.handles.lock().unwrap().remove(&record.machine_id);
                let paused = match sandbox {
                    Some(sandbox) => sandbox.pause().await.map_err(|e| e.message),
                    None => Ok(()),
                };
                if let Err(error) = &paused {
                    tracing::warn!("Machine {}: could not pause: {error}", record.machine_id);
                }
                let state = if paused.is_ok() { "paused" } else { "ready" };
                let _ = self.store.set_state(&record.machine_id, state).await;
                if paused.is_ok() {
                    self.report(&record.machine_id, json!({ "state": "paused" }))
                        .await;
                }
            }
        }
    }

    /// Reads the API's control stream for machines (`otterflo:machine-control`, consumer group
    /// `runner`) until `stop`: `create`, `terminal.open`, `terminal.close`, `sign-out`, `forget`.
    pub async fn control_loop(
        self: Arc<Self>,
        mut redis: redis::aio::ConnectionManager,
        consumer: String,
        stop: CancellationToken,
    ) {
        let _: Result<(), redis::RedisError> = redis::cmd("XGROUP")
            .arg("CREATE")
            .arg(CONTROL_STREAM)
            .arg(CONTROL_GROUP)
            .arg("$")
            .arg("MKSTREAM")
            .query_async(&mut redis)
            .await;
        loop {
            let mut cmd = redis::cmd("XREADGROUP");
            cmd.arg("GROUP")
                .arg(CONTROL_GROUP)
                .arg(&consumer)
                .arg("COUNT")
                .arg(10)
                .arg("BLOCK")
                .arg(5000)
                .arg("STREAMS")
                .arg(CONTROL_STREAM)
                .arg(">");
            let read = cmd.query_async::<Option<redis::streams::StreamReadReply>>(&mut redis);
            let reply = tokio::select! {
                _ = stop.cancelled() => return,
                reply = read => reply,
            };
            let reply = match reply {
                Ok(Some(reply)) => reply,
                Ok(None) => continue,
                Err(error) => {
                    tracing::debug!("Machines: could not read the control stream: {error}");
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    continue;
                }
            };
            for key in reply.keys {
                for entry in key.ids {
                    let field = |name: &str| -> String {
                        entry
                            .map
                            .get(name)
                            .and_then(|v| redis::from_redis_value::<String>(v.clone()).ok())
                            .unwrap_or_default()
                    };
                    let control = Control {
                        machine_id: field("machineId"),
                        kind: field("type"),
                        terminal_id: field("terminalId"),
                        api_instance: field("apiInstance"),
                    };
                    let me = self.clone();
                    tokio::spawn(async move { me.handle(control).await });
                    let _: Result<i64, redis::RedisError> = redis::cmd("XACK")
                        .arg(CONTROL_STREAM)
                        .arg(CONTROL_GROUP)
                        .arg(&entry.id)
                        .query_async(&mut redis)
                        .await;
                }
            }
        }
    }

    async fn handle(self: Arc<Self>, control: Control) {
        if control.machine_id.is_empty() {
            return;
        }
        match control.kind.as_str() {
            "create" => {
                if let Err(error) = self.create(&control.machine_id).await {
                    tracing::warn!("Machine {}: could not be made: {error}", control.machine_id);
                }
            }
            "terminal.open" => {
                crate::machine_terminal::open(
                    self.clone(),
                    &control.machine_id,
                    &control.terminal_id,
                    &control.api_instance,
                )
                .await
            }
            "terminal.close" => {
                if let Some(stop) = self.terminals.lock().unwrap().get(&control.terminal_id) {
                    stop.cancel();
                }
            }
            "sign-out" => {
                if let Err(error) = self.sign_out(&control.machine_id).await {
                    tracing::warn!(
                        "Machine {}: could not sign out: {error}",
                        control.machine_id
                    );
                }
            }
            "forget" => self.forget_machine(&control.machine_id, "forgotten").await,
            other => tracing::debug!("Machines: unknown control {other}"),
        }
    }
}

/// One entry of the control stream.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Control {
    pub machine_id: String,
    pub kind: String,
    pub terminal_id: String,
    pub api_instance: String,
}

fn root(seconds: u64) -> ExecOptions {
    ExecOptions {
        cwd: Some("/".into()),
        timeout: Some(Duration::from_secs(seconds)),
        ..Default::default()
    }
}

/// `POST /internal/machines/:machineId/state`'s body for a probed machine.
pub(crate) fn state_body(state: &str, probed: Option<&(bool, Account, Option<String>)>) -> Value {
    match probed {
        Some((signed_in, account, version)) => json!({
            "state": state,
            "signIn": if *signed_in { "signed_in" } else { "signed_out" },
            "account": if *signed_in { serde_json::to_value(account).unwrap_or(Value::Null) } else { Value::Null },
            "claudeCodeVersion": version,
        }),
        None => json!({ "state": state }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_the_method_the_email_the_plan_and_when_the_sign_in_ends() {
        let (signed_in, account) = parse_auth_status(
            r#"{"loggedIn":true,"authMethod":"claude.ai","email":"alex@acme.example","subscriptionType":"max","orgName":"Acme","configDirectory":"/var/lib/otterflo-claude","loginExpiresAt":"2026-12-20T17:04:11.000Z","accessToken":"never-kept"}"#,
        )
        .unwrap();
        assert!(signed_in);
        assert_eq!(
            account,
            Account {
                method: Some("claude.ai".into()),
                email: Some("alex@acme.example".into()),
                plan: Some("Max".into()),
                login_expires_at: Some("2026-12-20T17:04:11Z".into()),
            }
        );
        let text = serde_json::to_string(&account).unwrap();
        assert!(
            !text.contains("never-kept")
                && !text.contains("Acme")
                && !text.contains("configDirectory")
        );
        let (signed_in, account) = parse_auth_status(
            "{\n  \"loggedIn\": false,\n  \"authMethod\": \"none\",\n  \"loginExpiresAt\": null\n}\n2.1.330 (Claude Code)",
        )
        .unwrap();
        assert!(!signed_in);
        assert_eq!(account.method.as_deref(), Some("none"));
        assert_eq!(account.email, None);
        assert_eq!(parse_auth_status("Not logged in."), None);
        let (_, odd) = parse_auth_status(r#"{"loggedIn":true,"email":"not an email","subscriptionType":"<b>","loginExpiresAt":"soon"}"#).unwrap();
        assert_eq!(
            odd,
            Account {
                method: None,
                email: None,
                plan: None,
                login_expires_at: None
            }
        );
    }

    #[test]
    fn names_plans_plainly() {
        assert_eq!(plan_name("max").as_deref(), Some("Max"));
        assert_eq!(plan_name("claude_team").as_deref(), Some("Team"));
        assert_eq!(plan_name("max_20x").as_deref(), Some("Max 20x"));
        assert_eq!(plan_name(""), None);
    }

    #[test]
    fn masks_token_shaped_text_and_holds_back_a_token_cut_in_two() {
        let text = "the key is sk-ant-oat01-AbC_d-9 and sk-ant- alone, and sk-ant-api03-x.";
        assert_eq!(
            mask_tokens(text),
            "the key is [Anthropic credential] and sk-ant- alone, and [Anthropic credential]."
        );
        assert!(matches!(mask_tokens("nothing here"), Cow::Borrowed(_)));
        assert!(holds_token("x sk-ant-ort01-zz"));
        assert!(!holds_token("x sk-ant- y"));
        // A piece that ends where a token could begin waits for the next.
        for (text, held) in [
            ("hello sk-an", "sk-an"),
            ("hello sk-ant-oat01-abc", "sk-ant-oat01-abc"),
            ("hello s", "s"),
            ("hello sk-ant-oat01-abc done", ""),
            ("plain text", ""),
        ] {
            assert_eq!(&text[token_hold_back(text)..], held, "{text}");
        }
        let mut value = json!({ "text": "sk-ant-oat01-a", "list": ["ok", "sk-ant-ort01-b"], "sk-ant-api03-c": 1 });
        mask_tokens_value(&mut value);
        assert_eq!(
            value,
            json!({ "text": "[Anthropic credential]", "list": ["ok", "[Anthropic credential]"], "[Anthropic credential]": 1 })
        );
    }

    #[test]
    fn a_machine_runs_environment_has_no_key_and_its_own_config_folder_and_wrapper() {
        let run = "run-env";
        RUNS.lock().unwrap().insert(run.into(), RunState::default());
        let env = agent_env(run).unwrap();
        assert_eq!(env["CLAUDE_CONFIG_DIR"], "/var/lib/otterflo-claude");
        assert_eq!(env["CLAUDE_CODE_SHELL_PREFIX"], machine_box::WRAPPER);
        assert_eq!(env["CLAUDE_CODE_ENTRYPOINT"], "otterflo");
        assert_eq!(env["ENABLE_CLAUDEAI_MCP_SERVERS"], "false");
        for name in NEVER {
            assert!(!env.contains_key(name), "{name}");
        }
        // The registry proxy's variables and the run's secrets come after, and lose these.
        let mut full = env.clone();
        full.insert("ANTHROPIC_API_KEY".into(), "sk-a-workspace-secret".into());
        full.insert("CLAUDE_CODE_OAUTH_TOKEN".into(), "x".into());
        full.insert(
            "NO_PROXY".into(),
            "models.otterflo.internal,localhost".into(),
        );
        full.insert("CLAUDE_CONFIG_DIR".into(), "/tmp/elsewhere".into());
        finish_env(run, &mut full);
        assert!(
            !full.contains_key("ANTHROPIC_API_KEY")
                && !full.contains_key("CLAUDE_CODE_OAUTH_TOKEN")
        );
        assert_eq!(full["CLAUDE_CONFIG_DIR"], "/var/lib/otterflo-claude");
        assert_eq!(
            full["NO_PROXY"],
            "models.otterflo.internal,localhost,api.anthropic.com,claude.ai,platform.claude.com"
        );
        assert!(full["no_proxy"].contains("platform.claude.com"));
        // Claude Code's to-do tools are on there too, for the run's plan; still no model.
        let mut harness_run = crate::agents::tests::run(
            crate::agents::tests::model("anthropic", "claude-opus-5-5", None, None),
            crate::rules::Rules::new(),
        );
        harness_run.run_id = run.into();
        let claude = (crate::agents::claude_code().env)(&harness_run);
        assert_eq!(claude["CLAUDE_CODE_ENABLE_TODO_TOOLS"], "1");
        assert!(!claude.contains_key("ANTHROPIC_MODEL"));
        forget(run);
        assert_eq!(agent_env(run), None);
        let mut other =
            BTreeMap::from([("ANTHROPIC_API_KEY".to_string(), "ofp_proxy".to_string())]);
        finish_env(run, &mut other);
        assert_eq!(
            other["ANTHROPIC_API_KEY"], "ofp_proxy",
            "another run's environment is left alone"
        );
    }

    #[test]
    fn hardens_a_machine_runs_settings() {
        let mut settings =
            crate::agents::claude_managed_settings(&crate::rules::Rules::new(), &["otterflo"]);
        // Runs on the workspace's keys deny Claude Code's own subagents (contracts/agent-swarms.md)
        // and its worktrees (contracts/agent-runs.md).
        for tool in crate::agents::CLAUDE_SUBAGENT_TOOLS {
            assert!(
                settings["permissions"]["deny"]
                    .as_array()
                    .unwrap()
                    .contains(&json!(tool))
            );
        }
        harden_settings(&mut settings);
        harden_settings(&mut settings);
        let deny: Vec<&str> = settings["permissions"]["deny"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        for rule in [
            "Read(//var/lib/otterflo-claude/**)",
            "Edit(//var/lib/otterflo-claude/**)",
            "SendMessage",
            "ListAgents",
        ] {
            assert_eq!(
                deny.iter().filter(|r| **r == rule).count(),
                1,
                "{rule} once"
            );
        }
        // Subagents and worktrees stay Claude Code's own features on the person's plan; leaving a
        // worktree was never denied.
        for tool in ["Agent", "Workflow", "EnterWorktree", "ExitWorktree"] {
            assert!(!deny.contains(&tool), "{tool} stays on");
        }
        // The rest of the run's denies hold.
        assert!(deny.contains(&"AskUserQuestion"));
    }

    /// contracts/skills.md, "Delivery": on a person's cloud machine the skills go in Claude Code's
    /// managed skills folder beside the managed settings, never in the person's own folder.
    #[test]
    fn a_machine_runs_skills_are_in_the_managed_skills_folder() {
        use crate::agents::tests::{model, run, skill_files, with_skills};
        let mut harness_run = with_skills(run(
            model("anthropic", "claude-opus-5-5", None, None),
            crate::rules::Rules::new(),
        ));
        harness_run.run_id = "run-machine-skills".into();
        RUNS.lock()
            .unwrap()
            .insert(harness_run.run_id.clone(), RunState::default());
        let files = (crate::agents::claude_code().files)(&harness_run).unwrap();
        forget(&harness_run.run_id);
        let managed = skill_files(&files, "/etc/claude-code/.claude/skills");
        assert_eq!(
            managed.keys().collect::<Vec<_>>(),
            [
                "/etc/claude-code/.claude/skills/launch-email/SKILL.md",
                "/etc/claude-code/.claude/skills/launch-email/template.md",
                "/etc/claude-code/.claude/skills/weekly-update/SKILL.md",
            ]
        );
        assert!(managed.values().all(|(read_only, _)| *read_only));
        assert!(
            !managed["/etc/claude-code/.claude/skills/launch-email/SKILL.md"]
                .1
                .contains("allowed-tools")
        );
        assert!(
            files
                .iter()
                .all(|file| !file.path.starts_with("/home/agent/")),
            "nothing in the person's own folder"
        );
    }

    #[test]
    fn says_the_plan_limit_and_a_sign_out_in_the_persons_words() {
        let run = "run-limit";
        RUNS.lock().unwrap().insert(run.into(), RunState::default());
        let resets = chrono::Utc::now().timestamp() + 2 * 3600 + 10 * 60;
        note_usage(
            run,
            &json!({ "sessionUpdate": "usage_update", "_meta": { "_claude/rateLimit": { "status": "rejected", "rateLimitType": "five_hour", "resetsAt": resets } } }),
        );
        let said = failure_reason(
            run,
            -32603,
            "Internal error: You've hit your limit · resets 3:40pm",
        )
        .unwrap();
        assert!(
            said.starts_with("Your Claude plan's 5-hour limit ran out. It resets in 2 hours 1"),
            "{said}"
        );
        let limit = take_plan_limit(run).unwrap();
        assert_eq!(limit["window"], "five_hour");
        assert!(limit["resetsAt"].as_str().unwrap().ends_with('Z'));
        assert_eq!(
            failure_reason(run, -32603, "Internal error: something else"),
            None
        );
        assert_eq!(
            failure_reason(run, -32000, "Sign in"),
            Some(SIGNED_OUT.into())
        );
        assert!(RUNS.lock().unwrap()[run].signed_out);
        forget(run);
        assert_eq!(
            failure_reason(run, -32000, "Sign in"),
            None,
            "not a machine run any more"
        );
        assert_eq!(reset_words(1000, 1000), "now");
        assert_eq!(reset_words(1000 + 60, 1000), "in 1 minute");
        assert_eq!(reset_words(1000 + 3600, 1000), "in 1 hour");
    }

    #[tokio::test]
    async fn runs_take_places_one_network_at_a_time_and_never_while_it_pauses() {
        let store = MemoryMachineStore::default();
        store
            .put(&MachineRecord {
                machine_id: "m1".into(),
                sandbox_id: "sbx".into(),
                holder: "runner-a".into(),
                state: "ready".into(),
                last_used_ms: 0,
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(
            store
                .join("m1", "a|r1", "internal", 2, "runner-a")
                .await
                .unwrap(),
            Join::Joined
        );
        assert_eq!(
            store
                .join("m1", "a|r1", "internal", 2, "runner-a")
                .await
                .unwrap(),
            Join::Joined,
            "again: the same place"
        );
        assert_eq!(
            store
                .join("m1", "b|r2", "egress", 2, "runner-b")
                .await
                .unwrap(),
            Join::Busy,
            "another network waits"
        );
        assert_eq!(
            store
                .join("m1", "b|r2", "internal", 2, "runner-b")
                .await
                .unwrap(),
            Join::Joined
        );
        assert_eq!(
            store
                .join("m1", "a|r3", "internal", 2, "runner-a")
                .await
                .unwrap(),
            Join::Busy,
            "two at once"
        );
        assert_eq!(
            store
                .join("m2", "a|r4", "internal", 2, "runner-a")
                .await
                .unwrap(),
            Join::Missing
        );
        assert!(
            !store.claim_pause("m1", "runner-b", i64::MAX).await.unwrap(),
            "busy: never paused"
        );
        store
            .leave("m1", &["a|r1".into(), "b|r2".into()], 10)
            .await
            .unwrap();
        let record = store.get("m1").await.unwrap().unwrap();
        assert!(record.runs.is_empty() && record.network.is_none());
        assert_eq!(record.holder, "runner-b");
        assert!(
            !store.claim_pause("m1", "runner-a", i64::MAX).await.unwrap(),
            "only its holder pauses it"
        );
        assert!(
            !store.claim_pause("m1", "runner-b", 5).await.unwrap(),
            "used since"
        );
        assert!(store.claim_pause("m1", "runner-b", 11).await.unwrap());
        assert_eq!(
            store
                .join("m1", "a|r5", "egress", 2, "runner-a")
                .await
                .unwrap(),
            Join::Busy,
            "while it pauses"
        );
        store.set_state("m1", "paused").await.unwrap();
        assert_eq!(
            store
                .join("m1", "a|r5", "egress", 2, "runner-a")
                .await
                .unwrap(),
            Join::Joined
        );
    }

    #[test]
    fn reads_records_redis_wrote_with_empty_lists_as_objects() {
        let record: MachineRecord = serde_json::from_str(
            r#"{"machineId":"m1","sandboxId":"s","holder":"r","state":"ready","runs":{},"boxes":{},"lastUsedMs":1,"createdMs":1}"#,
        )
        .unwrap();
        assert!(record.runs.is_empty() && record.boxes.is_empty());
        let record: MachineRecord = serde_json::from_str(
            r#"{"machineId":"m1","sandboxId":"s","holder":"r","state":"ready","runs":["r|1"],"boxes":{"b":{"sessionId":"s1","init":7,"lastUsedMs":2}},"lastUsedMs":1,"createdMs":1}"#,
        )
        .unwrap();
        assert_eq!(record.runs, ["r|1"]);
        assert_eq!(record.boxes["b"].init, 7);
    }

    #[test]
    fn a_machines_label_is_never_the_runners() {
        assert_ne!(MACHINE_LABEL, crate::records::RUNNER_LABEL);
        assert_ne!(MACHINE_LABEL, crate::sessions::SESSION_LABEL);
    }
}
