//! One run on this Mac (contracts/desktop.md, "A run on this Mac"): the person's own Claude Code,
//! started through its ACP adapter in the run's folder, with Otterflo's MCP server for the run.
//! Its text, steps and approval cards become the run's events; its permission requests follow the
//! run's rules; its edits are recorded as Claude Code's, so the sync labels them.
//!
//! There is no sandbox: Claude Code works on the person's own files, as when they run it.

use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use serde_json::{Map, Value, json};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite};
use tokio::sync::oneshot;

use super::acp::{AUTH_REQUIRED, AcpError, Connection, Handler, METHOD_NOT_FOUND, PROTOCOL_VERSION};
use super::events::Outbox;
use super::rules::{self, Rule, Rules, ToolRef};
use super::signal::Signal;

/// After two of a run's approvals went unanswered, its next asks are refused at once.
pub const MAX_EXPIRED_APPROVALS: u32 = 2;
/// Turns in which Claude Code hears why something was refused.
const MAX_FOLLOW_UPS: usize = 5;
/// How long Claude Code may take to stop after a cancel.
const STOP_WAIT: Duration = Duration::from_secs(10);
/// The most of Claude Code's stderr kept for a failure's message.
const STDERR_KEPT: usize = 4_000;
/// A summary keeps this many characters of Claude Code's last message.
const SUMMARY_CHARS: usize = 2_000;
const DEFAULT_APPROVAL_SECONDS: f64 = 300.0;

/// What the app says when it quits while Claude Code works on a run.
pub fn quit_message(device: &str) -> String {
    format!("The Otterflo app on {device} quit while Claude Code was working on this run. Start the run again.")
}

/// What the app says when the run's Mac was turned off and the API couldn't be told.
pub fn turned_off_message(device: &str) -> String {
    format!("Run my tasks on this Mac was turned off on {device}, so this run ended.")
}

pub fn not_signed_in_message(device: &str) -> String {
    format!("Claude Code on {device} isn't signed in. Run claude there and sign in, then start the run again.")
}

pub fn no_adapter_message(device: &str) -> String {
    format!(
        "Claude Code's ACP adapter (claude-agent-acp) isn't installed on {device}. Install it with npm install -g @agentclientprotocol/claude-agent-acp, then start the run again."
    )
}

fn expired_message(seconds: u64) -> String {
    let wait = if seconds.is_multiple_of(60) {
        let minutes = seconds / 60;
        format!("{minutes} minute{}", if minutes == 1 { "" } else { "s" })
    } else {
        format!("{seconds} second{}", if seconds == 1 { "" } else { "s" })
    };
    format!(
        "Nobody answered the approval within {wait}, so it did not run. Don't wait for it: carry on without it, or say what you need in your last message."
    )
}

fn refused_message() -> String {
    format!(
        "{MAX_EXPIRED_APPROVALS} approvals in this run went unanswered, so tools that need an approval are refused for the rest of it. Finish what you can without them, and say what you need in your last message."
    )
}

// The run's handle: how the manager reaches a run ------------------------------------------------

/// Why a run is asked to end before Claude Code is done.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StopReason {
    /// A person stopped it (`stop`): it ends as stopped.
    Stop,
    /// The app is quitting: it ends as failed, saying so.
    Quit,
    /// This Mac was turned off, or its token refused: the API ends it, so nothing is sent.
    Off,
    /// This Mac was turned off and the API couldn't be told: it ends as failed, saying so.
    TurnedOff,
}

/// A person's answer to one of the run's cards (`resume`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Answer {
    pub decision: String,
    pub message: Option<String>,
}

pub struct RunHandle {
    pub run_id: String,
    /// The Mac it runs for: `<userId>.<workspaceId>`.
    pub key: String,
    stop: Signal,
    reason: Mutex<Option<StopReason>>,
    approvals: Mutex<HashMap<String, oneshot::Sender<Answer>>>,
    pub done: Signal,
}

impl RunHandle {
    pub fn new(run_id: &str, key: &str) -> Arc<Self> {
        Arc::new(Self {
            run_id: run_id.into(),
            key: key.into(),
            stop: Signal::new(),
            reason: Mutex::new(None),
            approvals: Mutex::new(HashMap::new()),
            done: Signal::new(),
        })
    }

    /// Ends the run. The first reason wins.
    pub fn end(&self, reason: StopReason) {
        {
            let mut current = self.reason.lock().unwrap();
            if current.is_some() {
                return;
            }
            *current = Some(reason);
        }
        self.stop.fire();
    }

    pub fn reason(&self) -> Option<StopReason> {
        *self.reason.lock().unwrap()
    }

    /// A control item of the work poll for this run: `stop`, or `resume` with a card's answer.
    /// `hold` and `release` change nothing here: there is no clock to stop on a Mac.
    pub fn control(&self, control: &Value) {
        match control.get("type").and_then(Value::as_str) {
            Some("stop") => self.end(StopReason::Stop),
            Some("resume") => {
                let Some(id) = control.get("approvalId").and_then(Value::as_str) else { return };
                let Some(decision) = control.get("decision").and_then(Value::as_str).filter(|d| matches!(*d, "allow_once" | "always_allow" | "deny"))
                else {
                    return;
                };
                let message = control.get("message").and_then(Value::as_str).map(str::trim).filter(|m| !m.is_empty()).map(str::to_string);
                // An answer that arrives twice does nothing the second time.
                if let Some(waiting) = self.approvals.lock().unwrap().remove(id) {
                    let _ = waiting.send(Answer { decision: decision.into(), message });
                }
            }
            _ => {}
        }
    }

    fn wait_for(&self, approval_id: &str) -> oneshot::Receiver<Answer> {
        let (send, receive) = oneshot::channel();
        self.approvals.lock().unwrap().insert(approval_id.into(), send);
        receive
    }

    fn forget(&self, approval_id: &str) {
        self.approvals.lock().unwrap().remove(approval_id);
    }
}

// What a run needs from outside -------------------------------------------------------------------

/// The run's calls besides its events, and the app's edit labels.
#[async_trait]
pub trait RunIo: Send + Sync {
    /// `POST …/approvals/:id/expire`: `{ status, decision, message, expired }`, or None when the
    /// API couldn't be asked.
    async fn expire(&self, approval_id: &str) -> Option<Value>;
    /// Claude Code changed this file: record it as the hook does, so the sync labels it.
    fn edited(&self, path: &Path, session: Option<&str>);
}

/// How to start Claude Code's ACP adapter here.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentCommand {
    pub program: PathBuf,
    /// Added to the app's own environment: the login shell's `PATH`, and
    /// `CLAUDE_CODE_EXECUTABLE` naming the person's own `claude`. Nothing else.
    pub env: Vec<(String, String)>,
}

/// What a run is, from its context.
#[derive(Debug, Clone)]
pub struct RunSpec {
    pub run_id: String,
    /// The person the run acts for.
    pub person: String,
    pub device: String,
    pub instruction: String,
    /// A task run's workspace folder (`/Development/web`); None for a chat run.
    pub folder: Option<String>,
    pub rules: Rules,
    pub approval_seconds: f64,
    pub mcp_url: String,
    pub mcp_token: String,
    pub lease: String,
    /// The context's `run`, for `run.started`.
    pub run: Value,
}

impl RunSpec {
    pub fn from_context(context: &Value, lease: &str, device: &str) -> Result<Self, String> {
        let text = |pointer: &str| context.pointer(pointer).and_then(Value::as_str).map(str::to_string);
        let run_id = text("/run/id").ok_or("The run's context has no run id.")?;
        Ok(Self {
            person: text("/person/userId").or_else(|| text("/run/startedBy/userId")).unwrap_or_default(),
            device: device.to_string(),
            instruction: text("/instruction").unwrap_or_default(),
            folder: text("/folder").filter(|folder| folder.starts_with('/')),
            rules: Rules::from_context(context.get("rules").unwrap_or(&Value::Null)),
            approval_seconds: context
                .get("approvalTimeoutSeconds")
                .and_then(Value::as_f64)
                .filter(|seconds| seconds.is_finite() && *seconds > 0.0)
                .unwrap_or(DEFAULT_APPROVAL_SECONDS),
            mcp_url: text("/mcp/url").ok_or("The run's context has no MCP address.")?,
            mcp_token: text("/mcp/token").ok_or("The run's context has no MCP token.")?,
            lease: lease.to_string(),
            run: context.get("run").cloned().unwrap_or(Value::Null),
            run_id,
        })
    }
}

/// The folder a run works in: the workspace's root on this Mac, or a task run's folder inside it.
/// It must exist and stay inside the root once symbolic links are resolved. Returns the folder
/// and the root, both resolved.
pub fn run_folder(root: &Path, folder: Option<&str>, device: &str) -> Result<(PathBuf, PathBuf), String> {
    let missing = |shown: &str| format!("The folder {shown} isn't on {device} yet. Wait for it to sync, then start the run again.");
    let real_root =
        std::fs::canonicalize(root).map_err(|_| format!("The workspace's folder isn't on {device}. Turn it on there, then start the run again."))?;
    let Some(folder) = folder.filter(|folder| *folder != "/") else {
        return Ok((real_root.clone(), real_root));
    };
    let relative = Path::new(folder.trim_start_matches('/'));
    if relative.components().any(|part| !matches!(part, Component::Normal(_))) {
        return Err(missing(folder));
    }
    let real = std::fs::canonicalize(real_root.join(relative)).map_err(|_| missing(folder))?;
    if !real.starts_with(&real_root) || !real.is_dir() {
        return Err(missing(folder));
    }
    Ok((real, real_root))
}

/// A file on this Mac as the workspace path it stands for, or None outside the workspace.
pub fn workspace_path(path: &Path, roots: &[PathBuf]) -> Option<String> {
    let path = crate::hook_protocol::normalize(path);
    roots.iter().find_map(|root| {
        let rest = path.strip_prefix(root).ok()?;
        let parts: Vec<String> = rest.components().map(|part| part.as_os_str().to_string_lossy().into_owned()).collect();
        (!parts.is_empty()).then(|| format!("/{}", parts.join("/")))
    })
}

// The session: Claude Code's side of the run -------------------------------------------------------

struct Step {
    call: Value,
    tool: ToolRef,
    started: bool,
    finished: bool,
}

#[derive(Clone, Debug)]
struct Denial {
    title: String,
    message: Option<String>,
    by_person: bool,
    expired: bool,
}

#[derive(Default)]
struct SessionState {
    steps: HashMap<String, Step>,
    always_allowed: HashSet<String>,
    denials: Vec<Denial>,
    session_id: Option<String>,
    message_id: Option<Value>,
    wrote_text: bool,
    /// Text since the last `message.completed`.
    message: String,
    /// Text since the last tool call: the run's summary.
    text: String,
    /// The last message, for the summary when nothing came after the last tool call.
    last_text: String,
    expired: u32,
    /// Workspace paths Claude Code changed, in order.
    changed: Vec<String>,
    input_tokens: u64,
    output_tokens: u64,
}

pub struct Session {
    spec: RunSpec,
    /// Where Claude Code works (resolved).
    folder: PathBuf,
    /// The workspace's root on this Mac, as given and resolved.
    roots: Vec<PathBuf>,
    outbox: Arc<Outbox>,
    handle: Arc<RunHandle>,
    io: Arc<dyn RunIo>,
    state: Mutex<SessionState>,
    /// Permission requests are answered one at a time, so Always allow answers the next ones.
    queue: tokio::sync::Mutex<()>,
    prompting: AtomicBool,
}

/// How Claude Code's part ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Finished(String),
    Stopped,
    Failed(String),
}

impl Session {
    pub fn new(spec: RunSpec, folder: PathBuf, roots: Vec<PathBuf>, outbox: Arc<Outbox>, handle: Arc<RunHandle>, io: Arc<dyn RunIo>) -> Arc<Self> {
        Arc::new(Self {
            spec,
            folder,
            roots,
            outbox,
            handle,
            io,
            state: Mutex::new(SessionState::default()),
            queue: tokio::sync::Mutex::new(()),
            prompting: AtomicBool::new(false),
        })
    }

    pub fn changed_files(&self) -> Vec<String> {
        self.state.lock().unwrap().changed.clone()
    }

    pub fn usage(&self) -> Value {
        let state = self.state.lock().unwrap();
        // The person's plan, never the workspace's money: the API stores 0 whatever is sent.
        json!({ "inputTokens": state.input_tokens, "outputTokens": state.output_tokens, "costCents": 0 })
    }

    /// Sends the text written since the last message as `message.completed`.
    fn complete_message(&self) {
        let text = {
            let mut state = self.state.lock().unwrap();
            let text = std::mem::take(&mut state.message);
            if text.trim().is_empty() {
                return;
            }
            state.last_text = text.trim().to_string();
            text
        };
        self.outbox.push("message.completed", json!({ "text": text }));
    }

    fn track(&self, state: &mut SessionState, update: &Value) -> String {
        let id = update.get("toolCallId").and_then(Value::as_str).unwrap_or_default().to_string();
        let fields: Map<String, Value> = update
            .as_object()
            .map(|object| {
                object
                    .iter()
                    .filter(|(key, value)| !value.is_null() && key.as_str() != "sessionUpdate")
                    .map(|(k, v)| (k.clone(), v.clone()))
                    .collect()
            })
            .unwrap_or_default();
        match state.steps.get_mut(&id) {
            None => {
                let mut call = fields;
                call.insert("toolCallId".into(), json!(id));
                let call = Value::Object(call);
                let tool = rules::tool_ref(&call);
                state.steps.insert(id.clone(), Step { call, tool, started: false, finished: false });
            }
            Some(step) => {
                if let Some(object) = step.call.as_object_mut() {
                    for (key, value) in fields {
                        object.insert(key, value);
                    }
                }
                if !step.started {
                    step.tool = rules::tool_ref(&step.call);
                }
            }
        }
        id
    }

    fn start_step(&self, state: &mut SessionState, id: &str) {
        let Some(step) = state.steps.get_mut(id) else { return };
        if step.started {
            return;
        }
        step.started = true;
        let data = json!({
            "stepId": id,
            "tool": { "name": step.tool.name, "server": step.tool.server },
            "title": rules::title(&step.tool, &step.call, &self.folder),
        });
        self.outbox.push("step.started", data);
    }

    fn finish_step(&self, state: &mut SessionState, id: &str, status: &str, summary: &str) {
        self.start_step(state, id);
        let Some(step) = state.steps.get_mut(id) else { return };
        if step.finished {
            return;
        }
        step.finished = true;
        self.outbox.push("step.finished", json!({ "stepId": id, "status": status, "summary": rules::clip(summary, 200) }));
    }

    fn close_steps(&self, summary: &str) {
        let mut state = self.state.lock().unwrap();
        let open: Vec<String> = state.steps.iter().filter(|(_, step)| step.started && !step.finished).map(|(id, _)| id.clone()).collect();
        for id in open {
            self.finish_step(&mut state, &id, "error", summary);
        }
    }

    /// The files a finished edit names: its locations, its diffs, and its input's path.
    fn record_edits(&self, state: &mut SessionState, call: &Value) {
        let mut paths: Vec<String> = Vec::new();
        if let Some(locations) = call.get("locations").and_then(Value::as_array) {
            paths.extend(locations.iter().filter_map(|location| location.get("path").and_then(Value::as_str)).map(str::to_string));
        }
        if let Some(content) = call.get("content").and_then(Value::as_array) {
            paths.extend(
                content
                    .iter()
                    .filter(|item| item.get("type").and_then(Value::as_str) == Some("diff"))
                    .filter_map(|item| item.get("path").and_then(Value::as_str))
                    .map(str::to_string),
            );
        }
        paths.extend(rules::first_path(call));
        let session = state.session_id.clone();
        for named in paths {
            let mut path = PathBuf::from(&named);
            if path.is_relative() {
                path = self.folder.join(path);
            }
            let Some(workspace) = workspace_path(&path, &self.roots) else { continue };
            if state.changed.contains(&workspace) {
                continue;
            }
            self.io.edited(&crate::hook_protocol::normalize(&path), session.as_deref());
            state.changed.push(workspace);
        }
    }

    fn tool_update(&self, update: &Value) {
        let mut state = self.state.lock().unwrap();
        let id = update.get("toolCallId").and_then(Value::as_str).unwrap_or_default().to_string();
        let is_new = !state.steps.contains_key(&id);
        self.track(&mut state, update);
        let call = state.steps[&id].call.clone();
        if rules::is_internal(&call) {
            return;
        }
        if is_new {
            // The run's summary is the text after its last tool call.
            state.text.clear();
        }
        let status = call.get("status").and_then(Value::as_str).unwrap_or_default().to_string();
        let has_input = call.get("rawInput").and_then(Value::as_object).is_some_and(|input| input.keys().any(|key| key != "cwd"));
        if matches!(status.as_str(), "in_progress" | "completed" | "failed") || has_input {
            self.start_step(&mut state, &id);
        }
        let tool = state.steps[&id].tool.clone();
        if status == "completed" {
            if rules::changes_files(&tool) {
                self.record_edits(&mut state, &call);
            }
            self.finish_step(&mut state, &id, "ok", "Done");
        }
        if status == "failed" {
            let failure = call
                .get("rawOutput")
                .and_then(|output| output.get("error"))
                .and_then(Value::as_str)
                .or_else(|| call.pointer("/content/0/content/text").and_then(Value::as_str))
                .and_then(|text| text.lines().find(|line| !line.trim().is_empty()))
                .unwrap_or("Failed")
                .to_string();
            self.finish_step(&mut state, &id, "error", &failure);
        }
    }

    fn message_chunk(&self, update: &Value) {
        let content = update.get("content");
        if content.and_then(|c| c.get("type")).and_then(Value::as_str) != Some("text") {
            return;
        }
        let Some(text) = content.and_then(|c| c.get("text")).and_then(Value::as_str).filter(|text| !text.is_empty()) else { return };
        let message_id = update.get("messageId").cloned();
        let mut delta = String::new();
        {
            let mut state = self.state.lock().unwrap();
            if state.wrote_text && message_id.is_some() && message_id != state.message_id {
                delta.push_str("\n\n");
                state.message.push_str("\n\n");
                state.text.clear();
            }
            state.message_id = message_id;
            state.wrote_text = true;
            state.message.push_str(text);
            if state.text.len() < 1_000_000 {
                state.text.push_str(text);
            }
        }
        delta.push_str(text);
        self.outbox.push("message.delta", json!({ "text": delta }));
    }

    fn deny(&self, state: &mut SessionState, id: &str, denial: Denial) {
        let summary = if denial.expired {
            "Nobody answered in time".to_string()
        } else {
            match &denial.message {
                Some(message) => rules::clip(&format!("Denied: {message}"), 200),
                None => "Denied".into(),
            }
        };
        state.denials.push(denial);
        if let Some(step) = state.steps.get_mut(id)
            && !step.finished
        {
            step.finished = true;
            self.outbox.push("step.finished", json!({ "stepId": id, "status": "denied", "summary": summary }));
        }
    }

    /// Asks the person with a card, and waits for their answer, an expiry, or the run's end.
    async fn ask(&self, tool: &ToolRef, title: &str, call: &Value) -> Option<(String, Option<String>, bool)> {
        if self.state.lock().unwrap().expired >= MAX_EXPIRED_APPROVALS {
            return Some(("deny".into(), Some(refused_message()), true));
        }
        if self.handle.stop.is_set() {
            return None;
        }
        let id = uuid();
        let seconds = self.spec.approval_seconds;
        self.complete_message();
        let now = chrono_now();
        let answered = self.handle.wait_for(&id);
        self.outbox.push(
            "approval.requested",
            json!({
                "approval": {
                    "id": id,
                    "runId": self.spec.run_id,
                    "tool": tool.rule_key,
                    "title": title,
                    "details": rules::details(tool, call, &self.spec.device),
                    "input": rules::safe_input(call.get("rawInput").unwrap_or(&json!({}))),
                    "requestedFor": self.spec.person,
                    "createdAt": rfc3339_ms(now),
                    "status": "pending",
                    "expiresAt": rfc3339_ms(now + (seconds * 1000.0) as u64),
                }
            }),
        );
        let _ = self.outbox.flush(Duration::from_secs(10)).await;
        tokio::select! {
            answer = answered => {
                let answer = answer.ok()?;
                Some((answer.decision, answer.message, false))
            }
            _ = tokio::time::sleep(Duration::from_secs_f64(seconds)) => {
                self.handle.forget(&id);
                // A decision that landed at the last moment still counts.
                let outcome = self.io.expire(&id).await;
                if let Some(outcome) = &outcome
                    && outcome.get("status").and_then(Value::as_str) != Some("expired")
                    && let Some(decision) = outcome.get("decision").and_then(Value::as_str)
                {
                    let message = outcome.get("message").and_then(Value::as_str).map(str::to_string);
                    return Some((decision.to_string(), message, false));
                }
                let counted = outcome.as_ref().and_then(|o| o.get("expired")).and_then(Value::as_u64).unwrap_or(0) as u32;
                let mut state = self.state.lock().unwrap();
                state.expired = (state.expired + 1).max(counted);
                Some(("deny".into(), Some(expired_message(seconds.round() as u64)), true))
            }
            _ = self.handle.stop.wait() => {
                self.handle.forget(&id);
                None
            }
        }
    }

    async fn permission(&self, params: Value) -> Value {
        let canceled = json!({ "outcome": { "outcome": "cancelled" } });
        if self.handle.stop.is_set() {
            return canceled;
        }
        let options: Vec<Value> = params.get("options").and_then(Value::as_array).cloned().unwrap_or_default();
        let choose = |kind: &str| match rules::pick_option(&options, kind) {
            Some(option) => json!({ "outcome": { "outcome": "selected", "optionId": option } }),
            None => json!({ "outcome": { "outcome": "cancelled" } }),
        };
        let call = params.get("toolCall").cloned().unwrap_or(Value::Null);
        let (id, tool, step_call, title, internal) = {
            let mut state = self.state.lock().unwrap();
            let id = self.track(&mut state, &call);
            let step = &state.steps[&id];
            let internal = rules::is_internal(&step.call);
            (id.clone(), step.tool.clone(), step.call.clone(), rules::title(&step.tool, &step.call, &self.folder), internal)
        };
        if internal {
            return choose("allow_once");
        }
        let rule = rules::rule_for(&tool, &self.spec.rules);
        {
            let mut state = self.state.lock().unwrap();
            self.start_step(&mut state, &id);
            if rule == Rule::Allowed || state.always_allowed.contains(&tool.rule_key) {
                return choose("allow_once");
            }
            if rule == Rule::Off {
                let denial = Denial { title, message: Some("That tool is turned off in this workspace.".into()), by_person: false, expired: false };
                self.deny(&mut state, &id, denial);
                return choose("reject_once");
            }
        }
        let Some((decision, message, expired)) = self.ask(&tool, &title, &step_call).await else { return canceled };
        if self.handle.stop.is_set() {
            return canceled;
        }
        let mut state = self.state.lock().unwrap();
        match decision.as_str() {
            "always_allow" => {
                state.always_allowed.insert(tool.rule_key);
                choose("allow_once")
            }
            "allow_once" => choose("allow_once"),
            _ => {
                let message = message.map(|m| m.trim().to_string()).filter(|m| !m.is_empty());
                self.deny(&mut state, &id, Denial { title, message, by_person: !expired, expired });
                choose("reject_once")
            }
        }
    }
}

#[async_trait]
impl Handler for Session {
    async fn request(&self, method: &str, params: Value) -> Result<Value, AcpError> {
        if method == "session/request_permission" {
            let _turn = self.queue.lock().await;
            return Ok(self.permission(params).await);
        }
        // No client file system or terminals: Claude Code works on the real files itself.
        Err(AcpError { code: METHOD_NOT_FOUND, message: format!("Otterflo does not offer {method}.") })
    }

    fn notification(&self, method: &str, params: Value) {
        if method != "session/update" {
            return;
        }
        let known = self.state.lock().unwrap().session_id.clone();
        if known.is_some() && params.get("sessionId").and_then(Value::as_str) != known.as_deref() {
            return;
        }
        let Some(update) = params.get("update") else { return };
        match update.get("sessionUpdate").and_then(Value::as_str) {
            Some("agent_message_chunk") => self.message_chunk(update),
            Some("tool_call" | "tool_call_update") => self.tool_update(update),
            _ => {}
        }
    }
}

fn follow_up(denials: &[Denial]) -> String {
    let answered: Vec<&Denial> = denials.iter().filter(|d| !d.expired).collect();
    let mut lines = Vec::new();
    if !answered.is_empty() {
        lines.push("The person you work for answered your requests:".to_string());
        for denial in &answered {
            lines.push(match &denial.message {
                Some(message) => format!("- {}: no. {message}", denial.title),
                None => format!("- {}: no.", denial.title),
            });
        }
    }
    for denial in denials.iter().filter(|d| d.expired) {
        lines.push(match &denial.message {
            Some(message) => format!("- {}: {message}", denial.title),
            None => format!("- {}: nobody answered in time, so it did not run.", denial.title),
        });
    }
    if !answered.is_empty() {
        lines.push("Don't try those again. Carry on without them, or say what you need in your last message.".into());
    }
    lines.join("\n")
}

/// Token counts a prompt's answer reports, in any of the shapes adapters use.
pub fn usage_of(result: &Value) -> (u64, u64) {
    let usage = result.get("usage").or_else(|| result.pointer("/_meta/usage")).unwrap_or(&Value::Null);
    let number = |keys: &[&str]| keys.iter().find_map(|key| usage.get(*key).and_then(Value::as_u64)).unwrap_or(0);
    (number(&["inputTokens", "input_tokens"]), number(&["outputTokens", "output_tokens"]))
}

fn signed_out(error: &AcpError) -> bool {
    error.code == AUTH_REQUIRED || {
        let lower = error.message.to_lowercase();
        lower.contains("auth") && (lower.contains("required") || lower.contains("login") || lower.contains("log in"))
    }
}

/// Claude Code's part, over an open connection: initialize, a session with Otterflo's MCP server
/// for this run in the run's folder, the "default" mode (it asks), then the prompts.
pub async fn drive(session: &Arc<Session>, connection: &Arc<Connection>) -> Outcome {
    match converse(session, connection).await {
        Ok(outcome) => outcome,
        Err(_) if session.handle.stop.is_set() => {
            session.close_steps("Stopped");
            Outcome::Stopped
        }
        Err(error) if signed_out(&error) => Outcome::Failed(not_signed_in_message(&session.spec.device)),
        Err(error) => {
            session.close_steps("Did not finish");
            Outcome::Failed(format!("Claude Code on {} stopped: {}", session.spec.device, rules::clip(&error.message, 500)))
        }
    }
}

async fn converse(session: &Arc<Session>, connection: &Arc<Connection>) -> Result<Outcome, AcpError> {
    let init = connection
        .request(
            "initialize",
            json!({
                "protocolVersion": PROTOCOL_VERSION,
                "clientCapabilities": { "fs": { "readTextFile": false, "writeTextFile": false }, "terminal": false },
                "clientInfo": { "name": "otterflo-desktop", "title": "Otterflo", "version": env!("CARGO_PKG_VERSION") },
            }),
        )
        .await?;
    let version = init.get("protocolVersion").and_then(Value::as_u64).unwrap_or(0);
    if version != PROTOCOL_VERSION {
        return Err(AcpError::internal(format!("its ACP adapter speaks ACP version {version}; Otterflo speaks version {PROTOCOL_VERSION}.")));
    }
    if !init.pointer("/agentCapabilities/mcpCapabilities/http").and_then(Value::as_bool).unwrap_or(false) {
        return Err(AcpError::internal("its ACP adapter can't use MCP servers over HTTP, so it can't reach the workspace's tools."));
    }
    let servers = json!([{
        "type": "http",
        "name": rules::OTTERFLO_SERVER,
        "url": session.spec.mcp_url,
        "headers": [
            { "name": "Authorization", "value": format!("Bearer {}", session.spec.mcp_token) },
            { "name": "Otterflo-Run-Lease", "value": session.spec.lease },
        ],
    }]);
    let created = connection.request("session/new", json!({ "cwd": session.folder, "mcpServers": servers })).await?;
    let session_id = created
        .get("sessionId")
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or_else(|| AcpError::internal("its ACP adapter started no session."))?;
    session.state.lock().unwrap().session_id = Some(session_id.clone());
    set_default_mode(connection, &session_id, &created).await?;

    // A stop cancels the turn: pending permission requests answer `cancelled`, as ACP requires.
    let watcher = {
        let (session, connection, session_id) = (session.clone(), connection.clone(), session_id.clone());
        tokio::spawn(async move {
            session.handle.stop.wait().await;
            // Only a person's stop waits for Claude Code to wind down; a quitting app, or a Mac
            // turned off, ends it at once.
            if !session.prompting.load(Ordering::SeqCst) || session.handle.reason() != Some(StopReason::Stop) {
                connection.close("Stopped.");
                return;
            }
            connection.notify("session/cancel", json!({ "sessionId": session_id }));
            if tokio::time::timeout(STOP_WAIT, connection.wait_closed()).await.is_err() {
                connection.close("Claude Code didn't stop in time.");
            }
        })
    };
    let outcome = prompts(session, connection, &session_id).await;
    watcher.abort();
    outcome
}

/// "Manual": Claude Code asks before edits and commands. The adapter may start in another mode.
async fn set_default_mode(connection: &Connection, session_id: &str, created: &Value) -> Result<(), AcpError> {
    const MODE: &str = "default";
    let option = created.get("configOptions").and_then(Value::as_array).and_then(|options| {
        options
            .iter()
            .find(|o| o.get("category").and_then(Value::as_str) == Some("mode") || o.get("id").and_then(Value::as_str) == Some("mode"))
            .filter(|o| {
                o.get("options")
                    .and_then(Value::as_array)
                    .is_some_and(|values| values.iter().any(|v| v.get("value").and_then(Value::as_str) == Some(MODE)))
            })
            .cloned()
    });
    if let Some(option) = option {
        if option.get("currentValue").and_then(Value::as_str) != Some(MODE) {
            connection
                .request(
                    "session/set_config_option",
                    json!({ "sessionId": session_id, "configId": option.get("id").cloned().unwrap_or_default(), "value": MODE }),
                )
                .await?;
        }
        return Ok(());
    }
    let modes = created.get("modes");
    let offered = modes
        .and_then(|m| m.get("availableModes"))
        .and_then(Value::as_array)
        .is_some_and(|all| all.iter().any(|m| m.get("id").and_then(Value::as_str) == Some(MODE)));
    if offered && modes.and_then(|m| m.get("currentModeId")).and_then(Value::as_str) != Some(MODE) {
        connection.request("session/set_mode", json!({ "sessionId": session_id, "modeId": MODE })).await?;
    }
    Ok(())
}

async fn prompts(session: &Arc<Session>, connection: &Connection, session_id: &str) -> Result<Outcome, AcpError> {
    let mut text = session.spec.instruction.clone();
    let mut turn = 0;
    loop {
        if session.handle.stop.is_set() {
            session.close_steps("Stopped");
            return Ok(Outcome::Stopped);
        }
        session.prompting.store(true, Ordering::SeqCst);
        let answer = connection.request("session/prompt", json!({ "sessionId": session_id, "prompt": [{ "type": "text", "text": text }] })).await;
        session.prompting.store(false, Ordering::SeqCst);
        let result = answer?;
        {
            let (input, output) = usage_of(&result);
            let mut state = session.state.lock().unwrap();
            state.input_tokens += input;
            state.output_tokens += output;
        }
        if session.handle.stop.is_set() {
            session.close_steps("Stopped");
            return Ok(Outcome::Stopped);
        }
        let stop_reason = result.get("stopReason").and_then(Value::as_str).unwrap_or_default().to_string();
        let denials = std::mem::take(&mut session.state.lock().unwrap().denials);
        // ACP can't carry a reason with a denial: the person's words go in the next prompt.
        let told = denials.iter().any(|d| (d.by_person && d.message.is_some()) || d.expired);
        if !denials.is_empty() && (stop_reason == "cancelled" || told) && turn < MAX_FOLLOW_UPS {
            text = follow_up(&denials);
            session.complete_message();
            session.state.lock().unwrap().text.clear();
            turn += 1;
            continue;
        }
        session.close_steps("Did not finish");
        session.complete_message();
        let summary = {
            let state = session.state.lock().unwrap();
            let text = if state.text.trim().is_empty() { &state.last_text } else { &state.text };
            rules::clip(text, SUMMARY_CHARS)
        };
        let summary = if summary.is_empty() { "Claude Code finished.".to_string() } else { summary };
        return Ok(match stop_reason.as_str() {
            "end_turn" | "max_tokens" | "max_turn_requests" => Outcome::Finished(summary),
            "refusal" => Outcome::Failed("The model refused to go on.".into()),
            _ => Outcome::Failed(format!("Claude Code on {} stopped before the run finished.", session.spec.device)),
        });
    }
}

/// The run's last event, from how it ended.
pub fn last_event(outcome: &Outcome, session: &Session) -> (&'static str, Value) {
    let usage = session.usage();
    let changed = session.changed_files();
    match outcome {
        Outcome::Finished(summary) => {
            ("run.finished", json!({ "status": "finished", "summary": summary, "usage": usage, "changedFiles": changed, "conflicts": [] }))
        }
        Outcome::Stopped => {
            ("run.finished", json!({ "status": "stopped", "summary": "Stopped.", "usage": usage, "changedFiles": changed, "conflicts": [] }))
        }
        Outcome::Failed(error) => ("run.failed", json!({ "error": error, "usage": usage, "changedFiles": changed, "conflicts": [] })),
    }
}

// Running it ------------------------------------------------------------------------------------

/// Runs one run to its end: `run.started`, the folder, Claude Code, its last event. Returns when
/// its events are out (or the API refused them).
pub async fn execute(
    spec: RunSpec,
    root: Option<PathBuf>,
    agent: Option<AgentCommand>,
    outbox: Arc<Outbox>,
    handle: Arc<RunHandle>,
    io: Arc<dyn RunIo>,
) {
    let device = spec.device.clone();
    outbox.push("run.started", json!({ "run": spec.run }));
    let fail = |error: String| {
        outbox.push(
            "run.failed",
            json!({ "error": error, "usage": { "inputTokens": 0, "outputTokens": 0, "costCents": 0 }, "changedFiles": [], "conflicts": [] }),
        );
    };
    let place = match &root {
        Some(root) => run_folder(root, spec.folder.as_deref(), &device),
        None => Err(format!("This workspace isn't on {device} any more. Turn it on there as a drive or a folder, then start the run again.")),
    };
    let (folder, real_root) = match place {
        Ok(place) => place,
        Err(error) => {
            fail(error);
            return finish(&outbox, &handle).await;
        }
    };
    let Some(agent) = agent else {
        fail(no_adapter_message(&device));
        return finish(&outbox, &handle).await;
    };
    let mut roots = vec![real_root];
    if let Some(root) = root.map(|root| crate::hook_protocol::normalize(&root))
        && !roots.contains(&root)
    {
        roots.push(root);
    }
    let mut command = tokio::process::Command::new(&agent.program);
    command.current_dir(&folder).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true).process_group(0);
    for (name, value) in &agent.env {
        command.env(name, value);
    }
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => {
            fail(format!("Claude Code's ACP adapter didn't start on {device} ({error})."));
            return finish(&outbox, &handle).await;
        }
    };
    let (Some(stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
        fail(format!("Claude Code's ACP adapter didn't start on {device}."));
        return finish(&outbox, &handle).await;
    };
    let kept = keep_stderr(stderr);
    let session = Session::new(spec, folder, roots, outbox.clone(), handle.clone(), io);
    let mut outcome = run_over(&session, stdout, stdin).await;
    // What the adapter wrote before it died says more than "the connection closed".
    if let Outcome::Failed(error) = &outcome
        && error.contains("closed the connection")
    {
        let said = kept.lock().unwrap().trim().lines().last().unwrap_or_default().to_string();
        if !said.is_empty() {
            outcome = Outcome::Failed(format!("{error} It said: {}", rules::clip(&said, 300)));
        }
    }
    end_process(&mut child).await;
    match handle.reason() {
        Some(StopReason::Off) => outbox.close(),
        Some(StopReason::Quit) => {
            let (_, data) = last_event(&Outcome::Failed(quit_message(&device)), &session);
            outbox.push("run.failed", data);
        }
        Some(StopReason::TurnedOff) => {
            let (_, data) = last_event(&Outcome::Failed(turned_off_message(&device)), &session);
            outbox.push("run.failed", data);
        }
        _ => {
            let (kind, data) = last_event(&outcome, &session);
            outbox.push(kind, data);
        }
    }
    finish(&outbox, &handle).await
}

/// Claude Code's part over its stdio, for `execute` and for tests.
pub async fn run_over<R, W>(session: &Arc<Session>, reader: R, writer: W) -> Outcome
where
    R: AsyncRead + Unpin + Send + 'static,
    W: AsyncWrite + Unpin + Send + 'static,
{
    let handler: Arc<dyn Handler> = session.clone();
    let connection = Connection::start(reader, writer, handler);
    let outcome = drive(session, &connection).await;
    connection.close("The run ended.");
    outcome
}

async fn finish(outbox: &Outbox, handle: &RunHandle) {
    // A quitting app waits only a little; otherwise the events wait for the network as long as
    // an hour (a Mac that slept), and the run stays this Mac's meanwhile.
    let limit = match handle.reason() {
        Some(StopReason::Quit | StopReason::TurnedOff) => Duration::from_secs(4),
        _ => Duration::from_secs(3600),
    };
    let _ = outbox.flush(limit).await;
    outbox.close();
    handle.done.fire();
}

fn keep_stderr(mut stderr: impl AsyncRead + Unpin + Send + 'static) -> Arc<Mutex<String>> {
    let kept = Arc::new(Mutex::new(String::new()));
    let keep = kept.clone();
    tokio::spawn(async move {
        let mut buffer = [0u8; 4096];
        while let Ok(read) = stderr.read(&mut buffer).await {
            if read == 0 {
                break;
            }
            let mut kept = keep.lock().unwrap();
            kept.push_str(&String::from_utf8_lossy(&buffer[..read]));
            let count = kept.chars().count();
            if count > STDERR_KEPT {
                *kept = kept.chars().skip(count - STDERR_KEPT).collect();
            }
        }
    });
    kept
}

/// Ends the adapter and everything it started (its process group): TERM, then KILL.
async fn end_process(child: &mut tokio::process::Child) {
    let Some(pid) = child.id() else { return };
    let group = format!("-{pid}");
    let signal = |name: &'static str| {
        let group = group.clone();
        async move {
            let _ = tokio::process::Command::new("/bin/kill")
                .args([name, "--", &group])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .await;
        }
    };
    signal("-TERM").await;
    if tokio::time::timeout(Duration::from_secs(3), child.wait()).await.is_err() {
        signal("-KILL").await;
        let _ = child.start_kill();
        let _ = tokio::time::timeout(Duration::from_secs(2), child.wait()).await;
    }
}

// Small helpers ------------------------------------------------------------------------------------

/// A random UUID (version 4), for the app's own approval cards.
pub fn uuid() -> String {
    let mut bytes = [0u8; 16];
    crate::random::fill(&mut bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &hex[0..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..32])
}

fn chrono_now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Unix milliseconds as RFC 3339 in UTC, with milliseconds.
fn rfc3339_ms(ms: u64) -> String {
    let seconds = crate::claude_code::rfc3339(ms / 1000);
    // `2026-11-27T10:00:00Z` → `2026-11-27T10:00:00.123Z`.
    match seconds.strip_suffix('Z') {
        Some(head) => format!("{head}.{:03}Z", ms % 1000),
        None => seconds,
    }
}

#[cfg(test)]
pub mod tests {
    use std::sync::Mutex as StdMutex;

    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    use super::*;
    use crate::mac_runs::events::tests::Recorded;

    #[derive(Default)]
    pub struct FakeIo {
        pub edits: StdMutex<Vec<PathBuf>>,
        pub expired: StdMutex<Vec<String>>,
        pub answer: StdMutex<Option<Value>>,
    }

    #[async_trait]
    impl RunIo for FakeIo {
        async fn expire(&self, approval_id: &str) -> Option<Value> {
            self.expired.lock().unwrap().push(approval_id.into());
            self.answer.lock().unwrap().clone()
        }
        fn edited(&self, path: &Path, _session: Option<&str>) {
            self.edits.lock().unwrap().push(path.to_path_buf());
        }
    }

    fn spec(rules: Value, approval_seconds: f64) -> RunSpec {
        RunSpec::from_context(
            &json!({
                "run": { "id": "11111111-1111-4111-8111-111111111111", "kind": "task", "status": "queued" },
                "person": { "userId": "u1", "name": "Alex Morgan" },
                "instruction": "Write the notes",
                "folder": "/Development",
                "rules": rules,
                "approvalTimeoutSeconds": approval_seconds,
                "mcp": { "url": "http://api.otterflo.localhost:4300/v1/runner/mcp", "token": "ofr_run", "expiresAt": "x" },
            }),
            "ofrl_lease",
            "Alex’s Mac",
        )
        .unwrap()
    }

    /// A scripted Claude Code over an in-memory pipe: the steps, then the answer to each prompt.
    struct Fake {
        lines: tokio::io::Lines<BufReader<tokio::io::ReadHalf<tokio::io::DuplexStream>>>,
        out: tokio::io::WriteHalf<tokio::io::DuplexStream>,
        seen: Vec<Value>,
    }

    impl Fake {
        async fn next(&mut self) -> Value {
            let line = tokio::time::timeout(Duration::from_secs(5), self.lines.next_line()).await.unwrap().unwrap().unwrap();
            let value: Value = serde_json::from_str(&line).unwrap();
            self.seen.push(value.clone());
            value
        }
        async fn send(&mut self, value: Value) {
            self.out.write_all(format!("{value}\n").as_bytes()).await.unwrap();
        }
        async fn answer(&mut self, id: &Value, result: Value) {
            self.send(json!({ "jsonrpc": "2.0", "id": id, "result": result })).await;
        }
        async fn update(&mut self, update: Value) {
            self.send(json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "sessionId": "s1", "update": update } })).await;
        }
        /// Answers initialize, session/new and set_mode; returns the first prompt's id.
        async fn open(&mut self) -> Value {
            let init = self.next().await;
            assert_eq!(init["method"], "initialize");
            assert_eq!(init["params"]["clientCapabilities"]["terminal"], false);
            self.answer(&init["id"], json!({ "protocolVersion": 1, "agentCapabilities": { "mcpCapabilities": { "http": true } } })).await;
            let new = self.next().await;
            assert_eq!(new["method"], "session/new");
            self.answer(
                &new["id"],
                json!({ "sessionId": "s1", "modes": { "currentModeId": "auto", "availableModes": [{ "id": "default" }, { "id": "auto" }] } }),
            )
            .await;
            let mode = self.next().await;
            assert_eq!((mode["method"].as_str(), mode["params"]["modeId"].as_str()), (Some("session/set_mode"), Some("default")));
            self.answer(&mode["id"], json!({})).await;
            let prompt = self.next().await;
            assert_eq!(prompt["method"], "session/prompt");
            prompt
        }
    }

    struct Harness {
        session: Arc<Session>,
        handle: Arc<RunHandle>,
        recorded: Arc<Recorded>,
        io: Arc<FakeIo>,
        root: tempfile::TempDir,
    }

    fn harness(
        rules: Value,
        approval_seconds: f64,
    ) -> (Harness, Fake, tokio::io::ReadHalf<tokio::io::DuplexStream>, tokio::io::WriteHalf<tokio::io::DuplexStream>) {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(root.path().join("Development")).unwrap();
        let (folder, real_root) = run_folder(root.path(), Some("/Development"), "Alex’s Mac").unwrap();
        let recorded = Arc::new(Recorded::default());
        let outbox = Outbox::start_with(recorded.clone(), Duration::from_millis(1));
        let handle = RunHandle::new("11111111-1111-4111-8111-111111111111", "u1.w1");
        let io = Arc::new(FakeIo::default());
        let session = Session::new(spec(rules, approval_seconds), folder, vec![real_root], outbox, handle.clone(), io.clone());
        let (ours, theirs) = tokio::io::duplex(1 << 20);
        let (our_read, our_write) = tokio::io::split(ours);
        let (their_read, their_write) = tokio::io::split(theirs);
        let fake = Fake { lines: BufReader::new(their_read).lines(), out: their_write, seen: Vec::new() };
        (Harness { session, handle, recorded, io, root }, fake, our_read, our_write)
    }

    fn events(recorded: &Recorded) -> Vec<(String, Value)> {
        let mut by_seq = std::collections::BTreeMap::new();
        for batch in recorded.batches.lock().unwrap().iter() {
            for event in batch {
                by_seq.insert(event["seq"].as_u64().unwrap(), (event["type"].as_str().unwrap().to_string(), event["data"].clone()));
            }
        }
        by_seq.into_values().collect()
    }

    #[tokio::test]
    async fn runs_claude_code_with_the_runs_mcp_server_cards_edits_and_text() {
        let (h, mut fake, read, write) = harness(json!({}), 30.0);
        let session = h.session.clone();
        let running = tokio::spawn(async move { run_over(&session, read, write).await });
        let prompt = fake.open().await;
        let new = &fake.seen[1];
        assert_eq!(new["params"]["cwd"], json!(h.session.folder));
        let server = &new["params"]["mcpServers"][0];
        assert_eq!((server["type"].as_str(), server["name"].as_str()), (Some("http"), Some("otterflo")));
        assert_eq!(server["headers"][0], json!({ "name": "Authorization", "value": "Bearer ofr_run" }));
        assert_eq!(server["headers"][1], json!({ "name": "Otterflo-Run-Lease", "value": "ofrl_lease" }));
        assert_eq!(prompt["params"]["prompt"][0]["text"], "Write the notes");

        fake.update(json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "Looking at the plan." } })).await;
        let file = h.session.folder.join("notes.md");
        let call = json!({ "toolCallId": "t1", "kind": "edit", "title": "Write notes.md", "status": "pending", "locations": [{ "path": file }], "rawInput": { "file_path": file, "content": "Hi" } });
        fake.update(json!({ "sessionUpdate": "tool_call", "toolCallId": "t1", "kind": "edit", "title": "Write notes.md", "status": "pending", "locations": [{ "path": file }] })).await;
        fake.send(json!({ "jsonrpc": "2.0", "id": 50, "method": "session/request_permission", "params": { "sessionId": "s1", "toolCall": call, "options": [{ "optionId": "ok", "kind": "allow_once" }, { "optionId": "no", "kind": "reject_once" }] } })).await;

        // Edit asks by default: the card goes out, and the person allows it.
        let approval = tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                if let Some((_, data)) = events(&h.recorded).into_iter().find(|(kind, _)| kind == "approval.requested") {
                    return data;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        let card = &approval["approval"];
        assert_eq!((card["tool"].as_str(), card["title"].as_str(), card["requestedFor"].as_str()), (Some("edit"), Some("Edit notes.md"), Some("u1")));
        assert!(card["details"].as_str().unwrap().contains("Alex’s Mac"));
        h.handle.control(&json!({ "runId": "x", "type": "resume", "approvalId": card["id"], "decision": "allow_once", "message": "" }));
        let answer = fake.next().await;
        assert_eq!((answer["id"].as_u64(), answer["result"]["outcome"]["optionId"].as_str()), (Some(50), Some("ok")));

        std::fs::write(&file, "Hi").unwrap();
        fake.update(json!({ "sessionUpdate": "tool_call_update", "toolCallId": "t1", "status": "completed", "content": [{ "type": "diff", "path": file, "newText": "Hi" }] })).await;
        fake.update(json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "Wrote the notes." } })).await;
        fake.answer(&prompt["id"], json!({ "stopReason": "end_turn", "usage": { "inputTokens": 120, "outputTokens": 30 } })).await;

        let outcome = tokio::time::timeout(Duration::from_secs(5), running).await.unwrap().unwrap();
        assert_eq!(outcome, Outcome::Finished("Wrote the notes.".into()));
        assert_eq!(h.session.changed_files(), vec!["/Development/notes.md".to_string()]);
        assert_eq!(*h.io.edits.lock().unwrap(), vec![std::fs::canonicalize(&file).unwrap()]);
        let (kind, data) = last_event(&outcome, &h.session);
        assert_eq!(kind, "run.finished");
        assert_eq!(data["usage"], json!({ "inputTokens": 120, "outputTokens": 30, "costCents": 0 }));
        assert_eq!(data["changedFiles"], json!(["/Development/notes.md"]));
        assert!(h.session.outbox.flush(Duration::from_secs(5)).await);
        let kinds: Vec<String> = events(&h.recorded).into_iter().map(|(kind, _)| kind).collect();
        // The text before a card is its own message, sent with the card, as on the runner.
        assert_eq!(
            kinds,
            ["message.delta", "step.started", "message.completed", "approval.requested", "step.finished", "message.delta", "message.completed"]
        );
        drop(h.root);
    }

    #[tokio::test]
    async fn tells_claude_code_why_after_a_denial_and_rejects_what_is_off_without_a_card() {
        let (h, mut fake, read, write) = harness(json!({ "webfetch": "off" }), 30.0);
        let session = h.session.clone();
        let running = tokio::spawn(async move { run_over(&session, read, write).await });
        let prompt = fake.open().await;
        let fetch = json!({ "toolCallId": "f1", "kind": "fetch", "title": "Fetch", "rawInput": { "url": "https://acme.example/x" } });
        fake.send(json!({ "jsonrpc": "2.0", "id": 60, "method": "session/request_permission", "params": { "sessionId": "s1", "toolCall": fetch, "options": [{ "optionId": "ok", "kind": "allow_once" }, { "optionId": "no", "kind": "reject_once" }] } })).await;
        assert_eq!(fake.next().await["result"]["outcome"]["optionId"], "no");
        let shell = json!({ "toolCallId": "c1", "kind": "execute", "title": "`rm -rf build`", "rawInput": { "command": "rm -rf build" } });
        fake.send(json!({ "jsonrpc": "2.0", "id": 61, "method": "session/request_permission", "params": { "sessionId": "s1", "toolCall": shell, "options": [{ "optionId": "ok", "kind": "allow_once" }, { "optionId": "no", "kind": "reject_once" }] } })).await;
        let card = tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                if let Some((_, data)) = events(&h.recorded).into_iter().find(|(kind, _)| kind == "approval.requested") {
                    return data;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        h.handle.control(&json!({ "type": "resume", "approvalId": card["approval"]["id"], "decision": "deny", "message": "Keep the build folder." }));
        assert_eq!(fake.next().await["result"]["outcome"]["optionId"], "no");
        fake.answer(&prompt["id"], json!({ "stopReason": "end_turn" })).await;
        // The follow-up carries the person's words.
        let follow = fake.next().await;
        assert_eq!(follow["method"], "session/prompt");
        let text = follow["params"]["prompt"][0]["text"].as_str().unwrap();
        assert!(text.contains("Run rm -rf build: no. Keep the build folder."), "{text}");
        fake.answer(&follow["id"], json!({ "stopReason": "end_turn" })).await;
        assert_eq!(tokio::time::timeout(Duration::from_secs(5), running).await.unwrap().unwrap(), Outcome::Finished("Claude Code finished.".into()));
        assert_eq!(events(&h.recorded).iter().filter(|(kind, _)| kind == "approval.requested").count(), 1);
        let denied: Vec<Value> =
            events(&h.recorded).into_iter().filter(|(kind, data)| kind == "step.finished" && data["status"] == "denied").map(|(_, d)| d).collect();
        assert_eq!(denied.len(), 2);
    }

    #[tokio::test]
    async fn expires_a_card_nobody_answers_and_uses_a_decision_that_landed_just_in_time() {
        let (h, mut fake, read, write) = harness(json!({}), 0.2);
        *h.io.answer.lock().unwrap() = Some(json!({ "status": "allowed", "decision": "allow_once", "message": null, "expired": 0 }));
        let session = h.session.clone();
        let running = tokio::spawn(async move { run_over(&session, read, write).await });
        let prompt = fake.open().await;
        let shell = json!({ "toolCallId": "c1", "kind": "execute", "rawInput": { "command": "ls" } });
        fake.send(json!({ "jsonrpc": "2.0", "id": 70, "method": "session/request_permission", "params": { "sessionId": "s1", "toolCall": shell, "options": [{ "optionId": "ok", "kind": "allow_once" }, { "optionId": "no", "kind": "reject_once" }] } })).await;
        assert_eq!(fake.next().await["result"]["outcome"]["optionId"], "ok");
        assert_eq!(h.io.expired.lock().unwrap().len(), 1);
        *h.io.answer.lock().unwrap() = Some(json!({ "status": "expired", "decision": null, "message": null, "expired": 1 }));
        let shell = json!({ "toolCallId": "c2", "kind": "execute", "rawInput": { "command": "ls -la" } });
        fake.send(json!({ "jsonrpc": "2.0", "id": 71, "method": "session/request_permission", "params": { "sessionId": "s1", "toolCall": shell, "options": [{ "optionId": "ok", "kind": "allow_once" }, { "optionId": "no", "kind": "reject_once" }] } })).await;
        assert_eq!(fake.next().await["result"]["outcome"]["optionId"], "no");
        fake.answer(&prompt["id"], json!({ "stopReason": "end_turn" })).await;
        let follow = fake.next().await;
        assert!(follow["params"]["prompt"][0]["text"].as_str().unwrap().contains("Nobody answered the approval"));
        fake.answer(&follow["id"], json!({ "stopReason": "end_turn" })).await;
        assert!(matches!(tokio::time::timeout(Duration::from_secs(5), running).await.unwrap().unwrap(), Outcome::Finished(_)));
    }

    #[tokio::test]
    async fn a_stop_cancels_the_turn_and_ends_the_run_as_stopped() {
        let (h, mut fake, read, write) = harness(json!({}), 30.0);
        let session = h.session.clone();
        let running = tokio::spawn(async move { run_over(&session, read, write).await });
        let prompt = fake.open().await;
        h.handle.control(&json!({ "type": "stop", "runId": "x" }));
        let cancel = fake.next().await;
        assert_eq!(cancel["method"], "session/cancel");
        fake.answer(&prompt["id"], json!({ "stopReason": "cancelled" })).await;
        let outcome = tokio::time::timeout(Duration::from_secs(5), running).await.unwrap().unwrap();
        assert_eq!(outcome, Outcome::Stopped);
        assert_eq!(last_event(&outcome, &h.session).1["status"], "stopped");
    }

    #[tokio::test]
    async fn says_so_when_claude_code_isnt_signed_in() {
        let (h, mut fake, read, write) = harness(json!({}), 30.0);
        let session = h.session.clone();
        let running = tokio::spawn(async move { run_over(&session, read, write).await });
        let init = fake.next().await;
        fake.answer(&init["id"], json!({ "protocolVersion": 1, "agentCapabilities": { "mcpCapabilities": { "http": true } } })).await;
        let new = fake.next().await;
        fake.send(json!({ "jsonrpc": "2.0", "id": new["id"], "error": { "code": -32000, "message": "Authentication required" } })).await;
        let outcome = tokio::time::timeout(Duration::from_secs(5), running).await.unwrap().unwrap();
        assert_eq!(outcome, Outcome::Failed(not_signed_in_message("Alex’s Mac")));
    }

    #[test]
    fn finds_the_runs_folder_inside_the_workspace_only() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(root.path().join("Development/web")).unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), root.path().join("Development/out")).unwrap();
        let real = std::fs::canonicalize(root.path()).unwrap();
        assert_eq!(run_folder(root.path(), None, "Mac").unwrap(), (real.clone(), real.clone()));
        assert_eq!(run_folder(root.path(), Some("/"), "Mac").unwrap().0, real);
        assert_eq!(run_folder(root.path(), Some("/Development/web"), "Mac").unwrap().0, real.join("Development/web"));
        let missing = run_folder(root.path(), Some("/Marketing"), "Alex’s Mac").unwrap_err();
        assert_eq!(missing, "The folder /Marketing isn't on Alex’s Mac yet. Wait for it to sync, then start the run again.");
        assert!(run_folder(root.path(), Some("/Development/out"), "Mac").is_err());
        assert!(run_folder(root.path(), Some("/Development/../.."), "Mac").is_err());
        assert!(run_folder(&root.path().join("gone"), None, "Mac").unwrap_err().contains("isn't on Mac"));
        let roots = vec![real.clone()];
        assert_eq!(workspace_path(&real.join("Development/web/a.md"), &roots).as_deref(), Some("/Development/web/a.md"));
        assert_eq!(workspace_path(&real, &roots), None);
        assert_eq!(workspace_path(Path::new("/etc/hosts"), &roots), None);
    }

    #[test]
    fn reads_usage_and_makes_uuids_and_times() {
        assert_eq!(usage_of(&json!({ "usage": { "inputTokens": 5, "outputTokens": 2 } })), (5, 2));
        assert_eq!(usage_of(&json!({ "_meta": { "usage": { "input_tokens": 7, "output_tokens": 1 } } })), (7, 1));
        assert_eq!(usage_of(&json!({})), (0, 0));
        let id = uuid();
        assert_eq!(id.len(), 36);
        assert_eq!(&id[14..15], "4");
        assert_ne!(uuid(), id);
        assert_eq!(rfc3339_ms(1_795_000_000_123), format!("{}.123Z", crate::claude_code::rfc3339(1_795_000_000).trim_end_matches('Z')));
        assert!(RunSpec::from_context(&json!({ "run": { "id": "r" } }), "l", "Mac").is_err());
    }

    #[test]
    fn a_resume_reaches_only_the_card_it_answers_and_only_once() {
        let handle = RunHandle::new("r", "k");
        let mut waiting = handle.wait_for("a1");
        handle.control(&json!({ "type": "resume", "approvalId": "other", "decision": "allow_once" }));
        assert!(waiting.try_recv().is_err());
        handle.control(&json!({ "type": "resume", "approvalId": "a1", "decision": "bogus" }));
        assert!(waiting.try_recv().is_err());
        handle.control(&json!({ "type": "resume", "approvalId": "a1", "decision": "deny", "message": " No. " }));
        assert_eq!(waiting.try_recv().unwrap(), Answer { decision: "deny".into(), message: Some("No.".into()) });
        handle.control(&json!({ "type": "hold", "approvalId": "a1" }));
        assert_eq!(handle.reason(), None);
        handle.end(StopReason::Quit);
        handle.end(StopReason::Stop);
        assert_eq!(handle.reason(), Some(StopReason::Quit));
    }

    /// A scripted adapter as a real process: it writes what it was given, edits a file, and ends
    /// its turn, or, with `HANG`, waits until it is ended.
    const PROCESS_ADAPTER: &str = r#"#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.method === "initialize") send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } } } });
  if (m.method === "session/new") {
    fs.writeFileSync(process.env.SAW, JSON.stringify({ cwd: process.cwd(), claude: process.env.CLAUDE_CODE_EXECUTABLE, base: process.env.OTTERFLO_TEST_ADDED || null }));
    send({ id: m.id, result: { sessionId: "s1" } });
  }
  if (m.method === "session/prompt") {
    if (process.env.HANG) return;
    const file = path.join(process.cwd(), "made.md");
    fs.writeFileSync(file, "made");
    send({ method: "session/update", params: { sessionId: "s1", update: { sessionUpdate: "tool_call", toolCallId: "t1", kind: "edit", status: "completed", locations: [{ path: file }] } } });
    send({ method: "session/update", params: { sessionId: "s1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Made it." } } } });
    send({ id: m.id, result: { stopReason: "end_turn" } });
  }
});
"#;

    fn node() -> bool {
        std::process::Command::new("node").arg("--version").output().is_ok_and(|output| output.status.success())
    }

    async fn process_run(hang: bool, end: Option<StopReason>) -> (Vec<(String, Value)>, Value, Arc<FakeIo>, tempfile::TempDir) {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().to_path_buf();
        let root = dir.join("Code/acme");
        std::fs::create_dir_all(root.join("Development")).unwrap();
        let program = dir.join("adapter");
        std::fs::write(&program, PROCESS_ADAPTER).unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
        let saw = dir.join("saw.json");
        let mut env = vec![
            ("CLAUDE_CODE_EXECUTABLE".to_string(), "/Users/alex/.local/bin/claude".to_string()),
            ("PATH".to_string(), std::env::var("PATH").unwrap_or_default()),
            ("SAW".to_string(), saw.display().to_string()),
        ];
        if hang {
            env.push(("HANG".into(), "1".into()));
        }
        let recorded = Arc::new(Recorded::default());
        let outbox = Outbox::start_with(recorded.clone(), Duration::from_millis(1));
        let handle = RunHandle::new("11111111-1111-4111-8111-111111111111", "u1.w1");
        let io = Arc::new(FakeIo::default());
        if let Some(reason) = end {
            let handle = handle.clone();
            let saw = saw.clone();
            tokio::spawn(async move {
                while !saw.exists() {
                    tokio::time::sleep(Duration::from_millis(20)).await;
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
                handle.end(reason);
            });
        }
        let agent = AgentCommand { program, env };
        tokio::time::timeout(
            Duration::from_secs(20),
            execute(spec(json!({}), 30.0), Some(root.clone()), Some(agent), outbox, handle.clone(), io.clone()),
        )
        .await
        .unwrap();
        assert!(handle.done.is_set());
        let saw: Value = serde_json::from_slice(&std::fs::read(&saw).unwrap()).unwrap();
        (events(&recorded), saw, io, tmp)
    }

    #[tokio::test]
    async fn starts_the_adapter_in_the_runs_folder_with_the_persons_claude_and_nothing_else_added() {
        if !node() {
            eprintln!("skipping: needs node on PATH");
            return;
        }
        let (events, saw, io, tmp) = process_run(false, None).await;
        let folder = std::fs::canonicalize(tmp.path().join("Code/acme/Development")).unwrap();
        assert_eq!(saw["cwd"], json!(folder));
        assert_eq!(saw["claude"], "/Users/alex/.local/bin/claude");
        let kinds: Vec<&str> = events.iter().map(|(kind, _)| kind.as_str()).collect();
        assert_eq!(kinds.first(), Some(&"run.started"));
        let (kind, last) = events.last().unwrap();
        assert_eq!(kind, "run.finished");
        assert_eq!((last["status"].as_str(), last["summary"].as_str()), (Some("finished"), Some("Made it.")));
        assert_eq!(last["changedFiles"], json!(["/Development/made.md"]));
        assert_eq!(*io.edits.lock().unwrap(), vec![folder.join("made.md")]);
    }

    #[tokio::test]
    async fn a_quitting_app_ends_the_run_saying_so_and_ends_the_adapter() {
        if !node() {
            eprintln!("skipping: needs node on PATH");
            return;
        }
        let (events, _, _, _) = process_run(true, Some(StopReason::Quit)).await;
        let (kind, last) = events.last().unwrap();
        assert_eq!(kind, "run.failed");
        assert_eq!(last["error"], json!(quit_message("Alex’s Mac")));
        // Turned off and told: the API ends it, so nothing more is sent after run.started.
        let (events, _, _, _) = process_run(true, Some(StopReason::Off)).await;
        assert_eq!(events.iter().map(|(kind, _)| kind.as_str()).collect::<Vec<_>>(), ["run.started"]);
    }

    #[tokio::test]
    async fn fails_a_run_whose_folder_or_adapter_isnt_here() {
        let recorded = Arc::new(Recorded::default());
        let outbox = Outbox::start_with(recorded.clone(), Duration::from_millis(1));
        let handle = RunHandle::new("r", "k");
        let root = tempfile::tempdir().unwrap();
        execute(spec(json!({}), 30.0), Some(root.path().to_path_buf()), None, outbox, handle.clone(), Arc::new(FakeIo::default())).await;
        let last = events(&recorded).pop().unwrap();
        assert_eq!(last.0, "run.failed");
        assert_eq!(last.1["error"], "The folder /Development isn't on Alex’s Mac yet. Wait for it to sync, then start the run again.");
        std::fs::create_dir_all(root.path().join("Development")).unwrap();
        let recorded = Arc::new(Recorded::default());
        let outbox = Outbox::start_with(recorded.clone(), Duration::from_millis(1));
        execute(spec(json!({}), 30.0), Some(root.path().to_path_buf()), None, outbox, RunHandle::new("r", "k"), Arc::new(FakeIo::default())).await;
        assert_eq!(events(&recorded).pop().unwrap().1["error"], json!(no_adapter_message("Alex’s Mac")));
        assert!(handle.done.is_set());
    }
}
