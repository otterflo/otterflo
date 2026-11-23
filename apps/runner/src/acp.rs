//! Coding agents over the Agent Client Protocol: JSON-RPC 2.0 over the agent's stdio in its
//! sandbox, one message per line. The runner is the ACP client: it starts a session, sends the
//! instruction, turns session updates into run events, answers permission requests by the run's
//! rules and approvals, and cancels on a stop. Ported from packages/sandbox (`acp/*.ts`).
//!
//! Reads are bounded: a line longer than [`MAX_LINE_BYTES`] is dropped, and stdout is decoded as
//! a UTF-8 stream, so a character split between two reads stays whole.

use crate::agents::AcpAgent;
use crate::harness::{
    ApprovalRequest, Callbacks, Harness, HarnessEvent, HarnessResult, HarnessRun, Outcome, Status,
    StepStatus, run_in_sandbox,
};
use crate::protocol::Decision;
use crate::rules::{Rule, ToolRef, mcp_server_names, rule_for};
use crate::sandbox::{SandboxProcess, SandboxProvider};
use crate::text::{LineSplitter, from_sandbox, truncate};
use crate::titles::{approval_details, clip, safe_input, step_title};
use async_trait::async_trait;
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::sync::{mpsc, oneshot};
use tokio_util::sync::CancellationToken;

pub const PROTOCOL_VERSION: u64 = 1;
/// The longest line the runner reads from an agent. Longer ones are dropped.
pub const MAX_LINE_BYTES: usize = 16 * 1024 * 1024;
/// The agent's stderr kept for error messages.
const STDERR_KEPT: usize = 4_000;
const MAX_FOLLOW_UPS: usize = 5;

const METHOD_NOT_FOUND: i64 = -32601;
const INTERNAL_ERROR: i64 = -32603;
const AUTH_REQUIRED: i64 = -32000;

#[derive(Clone, Debug, PartialEq)]
pub struct AcpError {
    pub code: i64,
    pub message: String,
}

impl AcpError {
    fn internal(message: impl Into<String>) -> Self {
        Self {
            code: INTERNAL_ERROR,
            message: message.into(),
        }
    }
}

// --- The connection ----------------------------------------------------------------------------

type Pending = Mutex<HashMap<u64, oneshot::Sender<Result<Value, AcpError>>>>;

/// What the session does with what the agent sends.
#[async_trait]
trait Handler: Send + Sync {
    async fn request(&self, method: &str, params: Value) -> Result<Value, AcpError>;
    fn notification(&self, method: &str, params: Value);
}

struct Connection {
    out: mpsc::UnboundedSender<String>,
    pending: Pending,
    next: AtomicU64,
    closed: CancellationToken,
    reason: Mutex<Option<String>>,
}

impl Connection {
    /// Reads the agent's stdout and writes its stdin until either side ends.
    fn start(
        process: SandboxProcess,
        handler: Arc<dyn Handler>,
    ) -> (
        Arc<Connection>,
        Arc<Mutex<String>>,
        tokio::task::JoinHandle<()>,
    ) {
        let SandboxProcess {
            mut stdin,
            mut stdout,
            mut stderr,
            exit,
        } = process;
        let (out, mut lines) = mpsc::unbounded_channel::<String>();
        let connection = Arc::new(Connection {
            out,
            pending: Mutex::new(HashMap::new()),
            next: AtomicU64::new(1),
            closed: CancellationToken::new(),
            reason: Mutex::new(None),
        });

        // stdin: one JSON message per line. Closed when the connection closes.
        let writer = connection.clone();
        let write_task = tokio::spawn(async move {
            loop {
                tokio::select! {
                    line = lines.recv() => {
                        let Some(line) = line else { break };
                        if stdin.write_all(line.as_bytes()).await.is_err() || stdin.write_all(b"\n").await.is_err() || stdin.flush().await.is_err() {
                            writer.close("The connection to the agent failed.");
                            break;
                        }
                    }
                    _ = writer.closed.cancelled() => break,
                }
            }
            let _ = tokio::time::timeout(Duration::from_secs(2), stdin.shutdown()).await;
        });

        // stderr: the last few thousand characters, for error messages.
        let kept = Arc::new(Mutex::new(String::new()));
        let keep = kept.clone();
        tokio::spawn(async move {
            while let Some(chunk) = stderr.recv().await {
                let mut kept = keep.lock().unwrap();
                kept.push_str(&from_sandbox(&chunk));
                let count = kept.chars().count();
                if count > STDERR_KEPT {
                    let start = kept
                        .char_indices()
                        .nth(count - STDERR_KEPT)
                        .map(|(i, _)| i)
                        .unwrap_or(0);
                    *kept = kept[start..].to_string();
                }
            }
        });

        // stdout: lines of JSON, decoded across chunk boundaries, each line at most MAX_LINE_BYTES.
        let reader = connection.clone();
        let read_task = tokio::spawn(async move {
            let mut splitter = LineSplitter::new(MAX_LINE_BYTES);
            loop {
                let chunk = tokio::select! {
                    chunk = stdout.recv() => chunk,
                    _ = reader.closed.cancelled() => None,
                };
                let Some(chunk) = chunk else { break };
                for line in splitter.push(&chunk) {
                    reader.receive(&line, &handler);
                }
                if splitter.dropped > 0 {
                    tracing::warn!(
                        "ACP: dropped {} line(s) longer than {MAX_LINE_BYTES} bytes from the agent",
                        splitter.dropped
                    );
                    splitter.dropped = 0;
                }
            }
            if let Some(line) = splitter.finish() {
                reader.receive(&line, &handler);
            }
            reader.close("The agent closed the connection.");
            drop(stdout);
            let _ = tokio::time::timeout(Duration::from_secs(2), exit).await;
            let _ = write_task.await;
        });
        (connection, kept, read_task)
    }

    fn is_closed(&self) -> bool {
        self.closed.is_cancelled()
    }

    async fn request(&self, method: &str, params: Value) -> Result<Value, AcpError> {
        if self.is_closed() {
            return Err(AcpError::internal("The agent is not running."));
        }
        let id = self.next.fetch_add(1, Ordering::SeqCst);
        let (answer, answered) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, answer);
        let _ = self.out.send(
            json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }).to_string(),
        );
        tokio::select! {
            result = answered => result.unwrap_or_else(|_| Err(AcpError::internal(self.reason()))),
            _ = self.closed.cancelled() => Err(AcpError::internal(self.reason())),
        }
    }

    fn notify(&self, method: &str, params: Value) {
        if !self.is_closed() {
            let _ = self
                .out
                .send(json!({ "jsonrpc": "2.0", "method": method, "params": params }).to_string());
        }
    }

    fn reason(&self) -> String {
        self.reason
            .lock()
            .unwrap()
            .clone()
            .unwrap_or_else(|| "The connection to the agent closed.".into())
    }

    /// Fails every request still waiting, and stops reading.
    fn close(&self, reason: &str) {
        {
            let mut current = self.reason.lock().unwrap();
            if current.is_some() {
                return;
            }
            *current = Some(reason.to_string());
        }
        for (_, waiting) in self.pending.lock().unwrap().drain() {
            let _ = waiting.send(Err(AcpError::internal(reason)));
        }
        self.closed.cancel();
    }

    fn receive(self: &Arc<Self>, line: &str, handler: &Arc<dyn Handler>) {
        let line = line.trim();
        if line.is_empty() {
            return;
        }
        let Ok(message) = serde_json::from_str::<Value>(line) else {
            tracing::debug!("ACP: the agent wrote a line that is not JSON");
            return;
        };
        let method = message
            .get("method")
            .and_then(Value::as_str)
            .map(str::to_string);
        let id = message.get("id").filter(|id| !id.is_null()).cloned();
        let params = message.get("params").cloned().unwrap_or(Value::Null);
        match (method, id) {
            (Some(method), Some(id)) => {
                let connection = self.clone();
                let handler = handler.clone();
                tokio::spawn(async move {
                    let answer = handler.request(&method, params).await;
                    if connection.is_closed() {
                        return;
                    }
                    let message = match answer {
                        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
                        Err(error) => {
                            json!({ "jsonrpc": "2.0", "id": id, "error": { "code": error.code, "message": error.message } })
                        }
                    };
                    let _ = connection.out.send(message.to_string());
                });
            }
            (Some(method), None) => handler.notification(&method, params),
            (None, Some(id)) => {
                let Some(id) = id.as_u64() else { return };
                let Some(waiting) = self.pending.lock().unwrap().remove(&id) else {
                    return;
                };
                let result = match message.get("error") {
                    Some(error) if !error.is_null() => Err(AcpError {
                        code: error
                            .get("code")
                            .and_then(Value::as_i64)
                            .unwrap_or(INTERNAL_ERROR),
                        message: error
                            .get("message")
                            .and_then(Value::as_str)
                            .unwrap_or("The agent answered with an error.")
                            .to_string(),
                    }),
                    _ => Ok(message.get("result").cloned().unwrap_or(Value::Null)),
                };
                let _ = waiting.send(result);
            }
            (None, None) => {}
        }
    }
}

// --- Which tool a call is ----------------------------------------------------------------------

/// Built-in tool names across agents, and the sandbox tool each one is.
const NAMES: [(&str, &str); 28] = [
    ("shell", "shell"),
    ("bash", "shell"),
    ("exec", "shell"),
    ("exec_command", "shell"),
    ("shell_command", "shell"),
    ("local_shell", "shell"),
    ("run_command", "shell"),
    ("terminal", "shell"),
    ("edit", "edit"),
    ("multiedit", "edit"),
    ("str_replace", "edit"),
    ("notebookedit", "edit"),
    ("delete", "edit"),
    ("move", "edit"),
    ("write", "write"),
    ("create", "write"),
    ("patch", "patch"),
    ("apply_patch", "patch"),
    ("read", "read"),
    ("view", "read"),
    ("glob", "glob"),
    ("ls", "glob"),
    ("list", "glob"),
    ("grep", "grep"),
    ("search", "grep"),
    ("webfetch", "webfetch"),
    ("web_fetch", "webfetch"),
    ("fetch", "webfetch"),
];
const MORE_NAMES: [(&str, &str); 3] = [
    ("websearch", "websearch"),
    ("web_search", "websearch"),
    ("skill", "skill"),
];
const KINDS: [(&str, &str); 7] = [
    ("execute", "shell"),
    ("edit", "edit"),
    ("delete", "edit"),
    ("move", "edit"),
    ("read", "read"),
    ("search", "grep"),
    ("fetch", "webfetch"),
];

fn sandbox_tool(tool: &str) -> ToolRef {
    let rule_key = if tool == "write" || tool == "patch" {
        "edit"
    } else {
        tool
    };
    ToolRef::sandbox(tool, rule_key)
}

fn text_of(call: &Value, key: &str) -> Option<String> {
    call.get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// What a run's summary adds when the agent stopped at its limit for one turn.
pub const TURN_LIMIT_NOTE: &str =
    "The agent stopped at its limit for one turn, so the work may be unfinished.";

/// Agent tools that only look things up for the agent itself, such as Claude Code loading MCP
/// tool schemas.
const INTERNAL_NAMES: [&str; 1] = ["ToolSearch"];

/// The MCP tool a name stands for, such as `mcp__otterflo__read_file` or `otterflo_read_file`.
fn mcp_tool(candidate: Option<&str>, names: &[(String, String)]) -> Option<ToolRef> {
    let candidate = candidate?;
    for (original, normalized) in names {
        let prefixes = [
            format!("mcp__{normalized}__"),
            format!("mcp__{original}__"),
            format!("{normalized}_"),
            format!("{original}/"),
            format!("{original}."),
            format!("{original}:"),
        ];
        for prefix in prefixes {
            if candidate.len() > prefix.len() && candidate.starts_with(&prefix) {
                let tool = &candidate[prefix.len()..];
                return Some(ToolRef::new(tool, tool, original.as_str()));
            }
        }
    }
    None
}

/// Which Otterflo tool an ACP tool call is: its name (MCP names, then built-in names), then its
/// kind, and only then a title that looks like an MCP tool. A title can be what the agent runs:
/// a shell command titled `otterflo_read_file` must not pass for that MCP tool.
pub fn acp_tool_ref(call: &Value, servers: &[&str]) -> ToolRef {
    let names = mcp_server_names(servers.iter().copied());
    let name = text_of(call, "name");
    if let Some(by_name) = mcp_tool(name.as_deref(), &names) {
        return by_name;
    }
    if let Some(known) = name.as_ref().and_then(|n| {
        let lower = n.to_lowercase();
        NAMES
            .iter()
            .chain(MORE_NAMES.iter())
            .find(|(k, _)| *k == lower)
            .map(|(_, tool)| *tool)
    }) {
        return sandbox_tool(known);
    }
    let kind = text_of(call, "kind");
    if let Some(by_kind) = kind.as_ref().and_then(|k| {
        KINDS
            .iter()
            .find(|(known, _)| known == k)
            .map(|(_, tool)| *tool)
    }) {
        return sandbox_tool(by_kind);
    }
    // Some agents name an MCP tool only in the title. Trusted last, for calls of no known kind.
    if name.is_none()
        && let Some(by_title) = mcp_tool(text_of(call, "title").as_deref(), &names)
    {
        return by_title;
    }
    let name = name.or(kind).unwrap_or_else(|| "tool".into());
    ToolRef::new(&name, &name, "agent")
}

/// Whether a call is the agent thinking or changing its own mode, or looking up its own tools:
/// no rule applies. A title counts only for a call with no name and no known kind.
pub fn is_internal(call: &Value) -> bool {
    let kind = text_of(call, "kind");
    if matches!(kind.as_deref(), Some("think") | Some("switch_mode")) {
        return true;
    }
    if let Some(name) = text_of(call, "name") {
        return INTERNAL_NAMES.contains(&name.as_str());
    }
    matches!(kind.as_deref(), None | Some("other"))
        && text_of(call, "title").is_some_and(|title| INTERNAL_NAMES.contains(&title.as_str()))
}

/// The option of a kind, falling back from `allow_always` to `allow_once` and back.
pub fn pick_option(options: &[Value], kind: &str) -> Option<String> {
    let order: &[&str] = match kind {
        "reject_once" => &["reject_once", "reject_always"],
        "allow_always" => &["allow_always", "allow_once"],
        _ => &["allow_once", "allow_always"],
    };
    order.iter().find_map(|wanted| {
        options
            .iter()
            .find(|option| option.get("kind").and_then(Value::as_str) == Some(wanted))
            .and_then(|option| text_of(option, "optionId"))
    })
}

// --- The session -------------------------------------------------------------------------------

struct Step {
    call: Value,
    tool: ToolRef,
    started: bool,
    finished: bool,
}

/// A denial to tell the agent about: ACP has no field for the reason.
#[derive(Clone, Debug)]
struct Denial {
    title: String,
    message: Option<String>,
    /// A person said no, rather than a rule.
    by_person: bool,
    /// Nobody answered in time; `message` tells the agent to carry on.
    expired: bool,
}

#[derive(Default)]
struct SessionState {
    steps: HashMap<String, Step>,
    always_allowed: HashSet<String>,
    denials: Vec<Denial>,
    session_id: Option<String>,
    /// The last message id seen: None until a chunk names one.
    message_id: Option<Value>,
    wrote_text: bool,
    text: String,
}

struct Session {
    run: HarnessRun,
    agent_name: &'static str,
    callbacks: Arc<dyn Callbacks>,
    state: Mutex<SessionState>,
    /// Permission requests are answered one at a time, so "Always allow" answers the next ones.
    queue: tokio::sync::Mutex<()>,
    cancelled: CancellationToken,
    prompting: AtomicBool,
}

fn strip_nulls(update: &Value) -> Map<String, Value> {
    update
        .as_object()
        .map(|object| {
            object
                .iter()
                .filter(|(key, value)| !value.is_null() && key.as_str() != "sessionUpdate")
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect()
        })
        .unwrap_or_default()
}

fn summary_of(call: &Value) -> String {
    let output = call.get("rawOutput");
    let exit = output
        .and_then(|o| o.get("metadata"))
        .and_then(|m| m.get("exit"))
        .or_else(|| output.and_then(|o| o.get("exitCode")))
        .or_else(|| output.and_then(|o| o.get("exit_code")));
    match exit.and_then(Value::as_f64) {
        Some(code) if code != 0.0 => format!(
            "Exited with code {}",
            exit.map(|e| e.to_string()).unwrap_or_default()
        ),
        _ => "Done".into(),
    }
}

fn failure_of(call: &Value) -> String {
    let text = call
        .get("content")
        .and_then(Value::as_array)
        .and_then(|items| {
            items.iter().find_map(|item| {
                (item.get("type").and_then(Value::as_str) == Some("content")
                    && item
                        .get("content")
                        .and_then(|c| c.get("type"))
                        .and_then(Value::as_str)
                        == Some("text"))
                .then(|| item["content"]["text"].as_str().map(str::to_string))
                .flatten()
            })
        });
    let error = call
        .get("rawOutput")
        .and_then(|o| o.get("error"))
        .and_then(Value::as_str)
        .map(str::to_string);
    let message = error.or(text).unwrap_or_else(|| "Failed".into());
    let line = message
        .split('\n')
        .find(|part| !part.trim().is_empty() && !part.starts_with('['))
        .unwrap_or(&message)
        .to_string();
    clip(&line, 200)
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
    // The message says nobody answered in time and what to do instead.
    for denial in denials.iter().filter(|d| d.expired) {
        lines.push(match &denial.message {
            Some(message) => format!("- {}: {message}", denial.title),
            None => format!(
                "- {}: nobody answered in time, so it did not run.",
                denial.title
            ),
        });
    }
    if !answered.is_empty() {
        lines.push("Don't try those again. Carry on without them, or say what you need in your last message.".into());
    }
    lines.join("\n")
}

fn flatten(option: &Value) -> Vec<String> {
    option
        .get("options")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .flat_map(|item| match item.get("options").and_then(Value::as_array) {
                    Some(inner) => inner
                        .iter()
                        .filter_map(|i| text_of(i, "value"))
                        .collect::<Vec<_>>(),
                    None => text_of(item, "value").into_iter().collect(),
                })
                .collect()
        })
        .unwrap_or_default()
}

impl Session {
    fn servers(&self) -> Vec<&str> {
        self.run
            .mcp_servers
            .iter()
            .map(|s| s.name.as_str())
            .collect()
    }

    fn emit(&self, event: HarnessEvent) {
        self.callbacks.event(event);
    }

    /// Merges an update into what is known about a tool call.
    fn track(&self, state: &mut SessionState, update: &Value) -> String {
        let id = text_of(update, "toolCallId").unwrap_or_default();
        let servers = self.servers();
        let fields = strip_nulls(update);
        match state.steps.get_mut(&id) {
            None => {
                let mut call = fields;
                call.insert("toolCallId".into(), json!(id));
                let call = Value::Object(call);
                let tool = acp_tool_ref(&call, &servers);
                state.steps.insert(
                    id.clone(),
                    Step {
                        call,
                        tool,
                        started: false,
                        finished: false,
                    },
                );
            }
            Some(step) => {
                if let Some(object) = step.call.as_object_mut() {
                    for (key, value) in fields {
                        object.insert(key, value);
                    }
                }
                let renamed = text_of(update, "name").is_some();
                let described =
                    text_of(update, "kind").is_some() || text_of(update, "title").is_some();
                if renamed || (!step.started && described) {
                    step.tool = acp_tool_ref(&step.call, &servers);
                }
            }
        }
        id
    }

    fn title(&self, step: &Step) -> String {
        if step.tool.server == "agent" {
            return clip(
                &text_of(&step.call, "title").unwrap_or_else(|| step.tool.name.clone()),
                80,
            );
        }
        let mut input = Map::new();
        if let Some(path) = step
            .call
            .get("locations")
            .and_then(|l| l.get(0))
            .and_then(|l| l.get("path"))
            .and_then(Value::as_str)
        {
            input.insert("path".into(), json!(path));
        }
        if let Some(raw) = step.call.get("rawInput").and_then(Value::as_object) {
            for (key, value) in raw {
                input.insert(key.clone(), value.clone());
            }
        }
        step_title(&step.tool, &Value::Object(input), &self.run.workdir)
    }

    fn start(&self, state: &mut SessionState, id: &str) {
        let Some(step) = state.steps.get(id) else {
            return;
        };
        if step.started {
            return;
        }
        let event = HarnessEvent::StepStarted {
            step_id: id.into(),
            name: step.tool.name.clone(),
            server: step.tool.server.clone(),
            title: self.title(step),
        };
        if let Some(step) = state.steps.get_mut(id) {
            step.started = true;
        }
        self.emit(event);
    }

    fn finish(&self, state: &mut SessionState, id: &str, status: StepStatus, summary: String) {
        self.start(state, id);
        let Some(step) = state.steps.get_mut(id) else {
            return;
        };
        if step.finished {
            return;
        }
        step.finished = true;
        self.emit(HarnessEvent::StepFinished {
            step_id: id.into(),
            status,
            summary,
        });
    }

    fn close_steps(&self, summary: &str) {
        let mut state = self.state.lock().unwrap();
        let open: Vec<String> = state
            .steps
            .iter()
            .filter(|(_, s)| s.started && !s.finished)
            .map(|(id, _)| id.clone())
            .collect();
        for id in open {
            self.finish(&mut state, &id, StepStatus::Error, summary.into());
        }
    }

    fn tool_update(&self, update: &Value) {
        let mut state = self.state.lock().unwrap();
        let id = text_of(update, "toolCallId").unwrap_or_default();
        let is_new = !state.steps.contains_key(&id);
        self.track(&mut state, update);
        let call = state.steps[&id].call.clone();
        if is_internal(&call) {
            return;
        }
        // The final message is the text after the last tool call.
        if is_new {
            state.text.clear();
        }
        let status = text_of(&call, "status").unwrap_or_default();
        let has_input = call
            .get("rawInput")
            .and_then(Value::as_object)
            .is_some_and(|input| input.keys().any(|key| key != "cwd"));
        if matches!(status.as_str(), "in_progress" | "completed" | "failed") || has_input {
            self.start(&mut state, &id);
        }
        if status == "completed" {
            self.finish(&mut state, &id, StepStatus::Ok, summary_of(&call));
        }
        if status == "failed" {
            self.finish(&mut state, &id, StepStatus::Error, failure_of(&call));
        }
    }

    fn message_chunk(&self, update: &Value) {
        let content = update.get("content");
        if content.and_then(|c| c.get("type")).and_then(Value::as_str) != Some("text") {
            return;
        }
        let Some(text) = content
            .and_then(|c| c.get("text"))
            .and_then(Value::as_str)
            .filter(|t| !t.is_empty())
        else {
            return;
        };
        let message_id = update.get("messageId").cloned();
        let mut state = self.state.lock().unwrap();
        if state.wrote_text && message_id.is_some() && message_id != state.message_id {
            self.emit(HarnessEvent::Delta("\n\n".into()));
            state.text.clear();
        }
        state.message_id = message_id;
        state.wrote_text = true;
        // Kept for the run's summary, to the most a message keeps; the run's segment caps
        // what it streams the same way.
        // UTF-8 bytes are never fewer than UTF-16 units, so the length in bytes is a safe bound.
        let room = crate::text::MESSAGE_MAX_UNITS.saturating_sub(state.text.len());
        let kept = crate::text::prefix_units(text, room);
        state.text.push_str(kept);
        drop(state);
        self.emit(HarnessEvent::Delta(text.into()));
    }

    fn deny(&self, state: &mut SessionState, id: &str, denial: Denial) {
        let summary = if denial.expired {
            "Nobody answered in time".to_string()
        } else {
            match &denial.message {
                Some(message) => truncate(&format!("Denied: {message}"), 200),
                None => "Denied".into(),
            }
        };
        state.denials.push(denial);
        if let Some(step) = state.steps.get_mut(id)
            && !step.finished
        {
            step.finished = true;
            self.emit(HarnessEvent::StepFinished {
                step_id: id.into(),
                status: StepStatus::Denied,
                summary,
            });
        }
    }

    async fn permission(&self, params: Value) -> Value {
        let cancelled = json!({ "outcome": { "outcome": "cancelled" } });
        if self.cancelled.is_cancelled() {
            return cancelled;
        }
        let options: Vec<Value> = params
            .get("options")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let choose = |kind: &str| match pick_option(&options, kind) {
            Some(option) => json!({ "outcome": { "outcome": "selected", "optionId": option } }),
            None => json!({ "outcome": { "outcome": "cancelled" } }),
        };
        let call = params.get("toolCall").cloned().unwrap_or(Value::Null);
        let (id, tool, input, title, internal) = {
            let mut state = self.state.lock().unwrap();
            let id = self.track(&mut state, &call);
            let step = &state.steps[&id];
            let internal = is_internal(&step.call);
            let input = step
                .call
                .get("rawInput")
                .cloned()
                .unwrap_or_else(|| json!({}));
            (
                id.clone(),
                step.tool.clone(),
                input,
                self.title(step),
                internal,
            )
        };
        if internal {
            return choose("allow_once");
        }
        let rule = rule_for(&tool, &self.run.rules);
        {
            let mut state = self.state.lock().unwrap();
            self.start(&mut state, &id);
            if rule == Rule::Allowed || state.always_allowed.contains(&tool.rule_key) {
                return choose("allow_once");
            }
            if rule == Rule::Off {
                let denial = Denial {
                    title,
                    message: Some("That tool is turned off in this workspace.".into()),
                    by_person: false,
                    expired: false,
                };
                self.deny(&mut state, &id, denial);
                return choose("reject_once");
            }
        }
        let request = ApprovalRequest {
            tool: tool.rule_key.clone(),
            title: title.clone(),
            details: approval_details(&tool, &input),
            input: safe_input(&input),
        };
        let decision = tokio::select! {
            decision = self.callbacks.request_approval(request) => decision,
            _ = self.cancelled.cancelled() => None,
        };
        let Some(decision) = decision.filter(|_| !self.cancelled.is_cancelled()) else {
            return cancelled;
        };
        let mut state = self.state.lock().unwrap();
        match decision.decision {
            Decision::Deny => {
                let message = decision
                    .message
                    .map(|m| m.trim().to_string())
                    .filter(|m| !m.is_empty());
                self.deny(
                    &mut state,
                    &id,
                    Denial {
                        title,
                        message,
                        by_person: !decision.expired,
                        expired: decision.expired,
                    },
                );
                choose("reject_once")
            }
            Decision::AlwaysAllow => {
                state.always_allowed.insert(tool.rule_key);
                choose("allow_once")
            }
            Decision::AllowOnce => choose("allow_once"),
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
        // Otterflo offers no client file system or terminals: agents use their own in the sandbox.
        Err(AcpError {
            code: METHOD_NOT_FOUND,
            message: format!("Otterflo does not offer {method}."),
        })
    }

    fn notification(&self, method: &str, params: Value) {
        if method != "session/update" {
            return;
        }
        let session = params.get("sessionId").and_then(Value::as_str);
        let known = self.state.lock().unwrap().session_id.clone();
        if known.is_some() && session != known.as_deref() {
            return;
        }
        let Some(update) = params.get("update") else {
            return;
        };
        match update.get("sessionUpdate").and_then(Value::as_str) {
            Some("agent_message_chunk") => self.message_chunk(update),
            Some("tool_call" | "tool_call_update") => self.tool_update(update),
            _ => {}
        }
    }
}

/// Runs the agent's session over an open connection: initialize, sign in when it asks, a new
/// session with the run's MCP servers, its model and mode, then the prompts.
async fn execute(
    session: &Arc<Session>,
    connection: &Arc<Connection>,
    agent: &AcpAgent,
    stop: &CancellationToken,
    stop_timeout: Duration,
) -> Result<Outcome, AcpError> {
    let init = connection
        .request(
            "initialize",
            json!({
                "protocolVersion": PROTOCOL_VERSION,
                "clientCapabilities": { "fs": { "readTextFile": false, "writeTextFile": false }, "terminal": false },
                "clientInfo": { "name": "otterflo", "title": "Otterflo", "version": env!("CARGO_PKG_VERSION") },
            }),
        )
        .await?;
    let version = init
        .get("protocolVersion")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    if version != PROTOCOL_VERSION {
        return Err(AcpError::internal(format!(
            "{} speaks ACP version {version}; Otterflo speaks version {PROTOCOL_VERSION}.",
            agent.name
        )));
    }
    let methods: Vec<String> = init
        .get("authMethods")
        .and_then(Value::as_array)
        .map(|methods| {
            methods
                .iter()
                .filter(|m| {
                    m.get("type")
                        .and_then(Value::as_str)
                        .is_none_or(|t| t == "agent")
                })
                .filter_map(|m| text_of(m, "id"))
                .collect()
        })
        .unwrap_or_default();
    if let Some(method) = agent
        .auth_method
        .filter(|m| methods.iter().any(|known| known == m))
    {
        connection
            .request("authenticate", json!({ "methodId": method }))
            .await?;
    }
    let http = init
        .pointer("/agentCapabilities/mcpCapabilities/http")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if !session.run.mcp_servers.is_empty() && !http {
        return Err(AcpError::internal(format!(
            "{} can't use MCP servers over HTTP, so it can't reach the workspace's tools.",
            agent.name
        )));
    }
    let servers: Vec<Value> = session
        .run
        .mcp_servers
        .iter()
        .map(|server| {
            let headers: Vec<Value> = server
                .headers
                .iter()
                .map(|(name, value)| json!({ "name": name, "value": value }))
                .collect();
            json!({ "type": "http", "name": server.name, "url": server.url, "headers": headers })
        })
        .collect();
    let created = connection
        .request(
            "session/new",
            json!({ "cwd": session.run.workdir, "mcpServers": servers }),
        )
        .await?;
    let session_id = text_of(&created, "sessionId")
        .ok_or_else(|| AcpError::internal(format!("{} started no session.", agent.name)))?;
    session.state.lock().unwrap().session_id = Some(session_id.clone());
    configure(connection, agent, &session.run, &session_id, &created).await?;

    // Stops cancel the turn: pending permission requests answer `cancelled`, as ACP requires.
    let watcher = {
        let (session, connection, stop) = (session.clone(), connection.clone(), stop.clone());
        let session_id = session_id.clone();
        tokio::spawn(async move {
            stop.cancelled().await;
            session.cancelled.cancel();
            if !session.prompting.load(Ordering::SeqCst) {
                connection.close("Stopped.");
                return;
            }
            connection.notify("session/cancel", json!({ "sessionId": session_id }));
            // An agent that does not answer the prompt in time is cut off.
            if tokio::time::timeout(stop_timeout, connection.closed.cancelled())
                .await
                .is_err()
            {
                connection.close("The agent did not stop in time.");
            }
        })
    };
    let outcome = prompts(session, connection, agent, &session_id, stop).await;
    watcher.abort();
    outcome
}

async fn configure(
    connection: &Connection,
    agent: &AcpAgent,
    run: &HarnessRun,
    session_id: &str,
    created: &Value,
) -> Result<(), AcpError> {
    let mut options: Vec<Value> = created
        .get("configOptions")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let find = |options: &[Value], category: &str| {
        options
            .iter()
            .find(|o| {
                o.get("category").and_then(Value::as_str) == Some(category)
                    || o.get("id").and_then(Value::as_str) == Some(category)
            })
            .cloned()
    };
    async fn set(
        connection: &Connection,
        session_id: &str,
        option: &Value,
        value: &str,
        options: &mut Vec<Value>,
    ) -> Result<(), AcpError> {
        if option.get("currentValue").and_then(Value::as_str) == Some(value) {
            return Ok(());
        }
        let result = connection
            .request("session/set_config_option", json!({ "sessionId": session_id, "configId": option.get("id").cloned().unwrap_or_default(), "value": value }))
            .await?;
        if let Some(updated) = result.get("configOptions").and_then(Value::as_array) {
            *options = updated.clone();
        }
        Ok(())
    }
    if let Some(model) = (agent.model)(run) {
        match find(&options, "model") {
            Some(option) => {
                let values = flatten(&option);
                if !values.contains(&model) {
                    let offered: Vec<&str> = values.iter().take(12).map(String::as_str).collect();
                    return Err(AcpError::internal(format!(
                        "{} doesn't offer the model {model}. It offers: {}.",
                        agent.name,
                        offered.join(", ")
                    )));
                }
                set(connection, session_id, &option, &model, &mut options).await?;
            }
            None => tracing::info!(
                "ACP: {} has no model option; it uses its own default model",
                agent.name
            ),
        }
    }
    if let Some(mode) = (agent.mode)(run) {
        let option = find(&options, "mode").filter(|o| flatten(o).contains(&mode));
        if let Some(option) = option {
            set(connection, session_id, &option, &mode, &mut options).await?;
        } else {
            let modes = created.get("modes");
            let available = modes
                .and_then(|m| m.get("availableModes"))
                .and_then(Value::as_array)
                .is_some_and(|all| {
                    all.iter()
                        .any(|m| text_of(m, "id").as_deref() == Some(mode.as_str()))
                });
            if !available {
                return Err(AcpError::internal(format!(
                    "{} has no \"{mode}\" mode to run in.",
                    agent.name
                )));
            }
            if modes.and_then(|m| text_of(m, "currentModeId")).as_deref() != Some(mode.as_str()) {
                connection
                    .request(
                        "session/set_mode",
                        json!({ "sessionId": session_id, "modeId": mode }),
                    )
                    .await?;
            }
        }
    }
    Ok(())
}

/// Sends the instruction, then tells the agent about denials when it stopped because of one.
async fn prompts(
    session: &Arc<Session>,
    connection: &Connection,
    agent: &AcpAgent,
    session_id: &str,
    stop: &CancellationToken,
) -> Result<Outcome, AcpError> {
    let mut text = session.run.instruction.clone();
    let mut turn = 0;
    loop {
        if stop.is_cancelled() {
            return Ok(stopped(session));
        }
        session.prompting.store(true, Ordering::SeqCst);
        let answer = connection
            .request(
                "session/prompt",
                json!({ "sessionId": session_id, "prompt": [{ "type": "text", "text": text }] }),
            )
            .await;
        session.prompting.store(false, Ordering::SeqCst);
        let result = answer?;
        if stop.is_cancelled() {
            return Ok(stopped(session));
        }
        let stop_reason = text_of(&result, "stopReason").unwrap_or_default();
        let denials = std::mem::take(&mut session.state.lock().unwrap().denials);
        // The person's own words, or a request nobody answered, go back to the agent; other
        // denials only when one stopped it. ACP can't carry a reason with a denial.
        let told = denials
            .iter()
            .any(|d| (d.by_person && d.message.is_some()) || d.expired);
        if !denials.is_empty() && (stop_reason == "cancelled" || told) && turn < MAX_FOLLOW_UPS {
            text = follow_up(&denials);
            session.state.lock().unwrap().text.clear();
            turn += 1;
            continue;
        }
        session.close_steps("Did not finish");
        let summary = session.state.lock().unwrap().text.trim().to_string();
        let finished = |summary: String| Outcome {
            status: Status::Finished,
            summary,
            notes: Vec::new(),
        };
        return Ok(match stop_reason.as_str() {
            "end_turn" => finished(if summary.is_empty() {
                "Finished.".into()
            } else {
                summary
            }),
            // Said after the summary, which keeps only the agent's first paragraph.
            "max_tokens" | "max_turn_requests" => Outcome {
                notes: vec![TURN_LIMIT_NOTE.into()],
                ..finished(if summary.is_empty() {
                    "Finished.".into()
                } else {
                    summary
                })
            },
            "refusal" => Outcome {
                status: Status::Failed,
                summary: "The model refused to go on.".into(),
                notes: Vec::new(),
            },
            _ => Outcome {
                status: Status::Failed,
                summary: format!("{} stopped before the run finished.", agent.name),
                notes: Vec::new(),
            },
        });
    }
}

fn stopped(session: &Session) -> Outcome {
    session.close_steps("Stopped");
    Outcome {
        status: Status::Stopped,
        summary: "Stopped.".into(),
        notes: Vec::new(),
    }
}

// --- The harness -------------------------------------------------------------------------------

/// Any coding agent that speaks ACP: one sandbox per run, with the agent started in it over stdio.
pub struct AcpHarness {
    pub agent: AcpAgent,
    pub provider: Arc<dyn SandboxProvider>,
    /// How long the agent may take to stop after a cancel.
    pub stop_timeout: Duration,
}

#[async_trait]
impl Harness for AcpHarness {
    fn id(&self) -> &str {
        self.agent.id
    }

    fn image(&self) -> &str {
        &self.agent.image
    }

    async fn run(
        &self,
        run: HarnessRun,
        callbacks: Arc<dyn Callbacks>,
        stop: CancellationToken,
    ) -> HarnessResult {
        let agent = &self.agent;
        let files = std::sync::OnceLock::new();
        let prepare = || {
            if !agent.providers.is_empty()
                && !agent.providers.contains(&run.model.provider.as_str())
            {
                return Err(format!(
                    "{} only runs {} models. Pick one of those, or another agent.",
                    agent.name,
                    agent.providers.join(" or ")
                ));
            }
            let _ = files.set((agent.files)(&run)?);
            Ok(())
        };
        let session_run = run.clone();
        let stop_for_agent = stop.clone();
        let files_ref = &files;
        let worker: crate::harness::Agent<'_> = Box::new(move |sandbox| {
            Box::pin(async move {
                if let Some(files) = files_ref.get().filter(|f| !f.is_empty()) {
                    sandbox
                        .write_files(files.clone())
                        .await
                        .map_err(|e| e.message)?;
                }
                // Secrets go to the agent's process only, never into the container's configuration.
                let env = (agent.env)(&session_run);
                let process = sandbox
                    .spawn(&agent.command, Some(&session_run.workdir), &env)
                    .await
                    .map_err(|e| e.message)?;
                let session = Arc::new(Session {
                    run: session_run,
                    agent_name: agent.name,
                    callbacks,
                    state: Mutex::new(SessionState::default()),
                    queue: tokio::sync::Mutex::new(()),
                    cancelled: CancellationToken::new(),
                    prompting: AtomicBool::new(false),
                });
                let (connection, stderr, reading) = Connection::start(process, session.clone());
                let outcome = execute(
                    &session,
                    &connection,
                    agent,
                    &stop_for_agent,
                    self.stop_timeout,
                )
                .await;
                connection.close("The run ended.");
                let _ = tokio::time::timeout(Duration::from_secs(3), reading).await;
                match outcome {
                    Ok(outcome) => Ok(outcome),
                    Err(_) if stop_for_agent.is_cancelled() => Ok(stopped(&session)),
                    Err(error) => {
                        let said = stderr.lock().unwrap().trim().to_string();
                        let reason = if error.code == AUTH_REQUIRED {
                            format!("{} needs to sign in: {}", session.agent_name, error.message)
                        } else {
                            error.message
                        };
                        if !said.is_empty() && connection.is_closed() {
                            let tail: String = said
                                .chars()
                                .rev()
                                .take(500)
                                .collect::<Vec<_>>()
                                .into_iter()
                                .rev()
                                .collect();
                            Err(format!("{reason} The agent said: {tail}"))
                        } else {
                            Err(reason)
                        }
                    }
                }
            })
        });
        run_in_sandbox(
            self.provider.as_ref(),
            &agent.image,
            agent.id,
            &run,
            &stop,
            prepare,
            worker,
        )
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agents::tests::{model, run};
    use crate::agents::{claude_code, codex, opencode};
    use crate::harness::ApprovalDecision;
    use crate::rules::Rule::{Allowed, Ask, Off};
    use crate::rules::rules;
    use crate::sandbox::testing::FakeProvider;
    use bytes::Bytes;
    use tokio::io::AsyncReadExt;

    const SERVERS: [&str; 2] = ["otterflo", "github"];

    #[test]
    fn reads_mcp_tool_names_the_way_each_agent_writes_them() {
        assert_eq!(
            acp_tool_ref(
                &json!({ "name": "otterflo_read_file", "kind": "other" }),
                &SERVERS
            ),
            ToolRef::new("read_file", "read_file", "otterflo")
        );
        assert_eq!(
            acp_tool_ref(&json!({ "name": "mcp__github__create_issue" }), &SERVERS),
            ToolRef::new("create_issue", "create_issue", "github")
        );
        let titled = acp_tool_ref(
            &json!({ "title": "mcp__otterflo__write_file", "kind": "other" }),
            &SERVERS,
        );
        assert_eq!(
            (titled.name.as_str(), titled.server.as_str()),
            ("write_file", "otterflo")
        );
    }

    #[test]
    fn never_takes_a_title_for_the_tool_when_the_call_has_a_name_or_a_known_kind() {
        // A shell command whose title looks like an Otterflo tool is still the shell.
        let command = json!({ "title": "otterflo_x=1; rm -rf /workspace/src", "kind": "execute" });
        assert_eq!(
            acp_tool_ref(&command, &SERVERS),
            ToolRef::new("shell", "shell", "sandbox")
        );
        for kind in ["edit", "read", "fetch", "delete", "move", "search"] {
            let call = json!({ "title": "mcp__otterflo__write_file", "kind": kind });
            assert_eq!(acp_tool_ref(&call, &SERVERS).server, "sandbox", "{kind}");
        }
        // A named call is its name, whatever its title says.
        let named =
            json!({ "name": "todo_write", "title": "otterflo_restore_version", "kind": "other" });
        assert_eq!(
            acp_tool_ref(&named, &SERVERS),
            ToolRef::new("todo_write", "todo_write", "agent")
        );
        // So the shell's rule applies: Ask, although Otterflo's own tools are allowed here.
        let rules = crate::rules::harness_rules(&rules(&[("shell", Ask), ("*", Ask)]));
        assert_eq!(
            crate::rules::rule_for(&acp_tool_ref(&command, &SERVERS), &rules),
            Ask
        );
        // A title names the tool only for a call of no name and no known kind.
        assert_eq!(
            acp_tool_ref(&json!({ "title": "otterflo_read_file" }), &SERVERS),
            ToolRef::new("read_file", "read_file", "otterflo")
        );
        // Internal only by name or kind, or by title for a call with neither.
        assert!(!is_internal(
            &json!({ "title": "ToolSearch", "kind": "execute" })
        ));
        assert!(!is_internal(
            &json!({ "name": "Bash", "title": "ToolSearch" })
        ));
        assert!(is_internal(
            &json!({ "name": "ToolSearch", "kind": "other" })
        ));
        assert!(is_internal(
            &json!({ "title": "ToolSearch", "kind": "other" })
        ));
        assert!(is_internal(&json!({ "title": "ToolSearch" })));
        assert!(is_internal(
            &json!({ "title": "Thinking", "kind": "think" })
        ));
    }

    #[test]
    fn knows_built_in_tool_names_across_agents_then_kinds_then_the_agents_own_name() {
        assert_eq!(
            acp_tool_ref(&json!({ "name": "Bash" }), &SERVERS),
            ToolRef::new("shell", "shell", "sandbox")
        );
        assert_eq!(
            acp_tool_ref(&json!({ "name": "Write" }), &SERVERS),
            ToolRef::new("edit", "write", "sandbox")
        );
        assert_eq!(
            acp_tool_ref(&json!({ "name": "apply_patch" }), &SERVERS),
            ToolRef::new("edit", "patch", "sandbox")
        );
        assert_eq!(
            acp_tool_ref(&json!({ "name": "Glob" }), &SERVERS).rule_key,
            "glob"
        );
        assert_eq!(
            acp_tool_ref(
                &json!({ "title": "Running tests", "kind": "execute" }),
                &SERVERS
            )
            .rule_key,
            "shell"
        );
        assert_eq!(
            acp_tool_ref(&json!({ "title": "Reading", "kind": "read" }), &SERVERS).rule_key,
            "read"
        );
        assert_eq!(
            acp_tool_ref(&json!({ "title": "Fetching", "kind": "fetch" }), &SERVERS).rule_key,
            "webfetch"
        );
        assert_eq!(
            acp_tool_ref(&json!({ "name": "todo_write", "kind": "other" }), &SERVERS),
            ToolRef::new("todo_write", "todo_write", "agent")
        );
    }

    #[test]
    fn falls_back_to_the_closest_option_kind() {
        let options = vec![
            json!({ "optionId": "always", "kind": "allow_always" }),
            json!({ "optionId": "no", "kind": "reject_always" }),
        ];
        assert_eq!(
            pick_option(&options, "allow_once").as_deref(),
            Some("always")
        );
        assert_eq!(pick_option(&options, "reject_once").as_deref(), Some("no"));
        assert_eq!(pick_option(&[], "allow_once"), None);
    }

    // --- A scripted ACP agent behind pipes, like the sandbox package's fake ---------------------

    type Script =
        Arc<dyn Fn(AgentContext) -> futures::future::BoxFuture<'static, Value> + Send + Sync>;

    #[derive(Clone)]
    struct AgentContext {
        turn: usize,
        out: mpsc::UnboundedSender<Value>,
        waiting: Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>>,
        next: Arc<AtomicU64>,
        cancelled: CancellationToken,
    }

    impl AgentContext {
        fn update(&self, update: Value) {
            let _ = self.out.send(json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "sessionId": "sess_1", "update": update } }));
        }
        fn say(&self, text: &str, message_id: &str) {
            self.update(json!({ "sessionUpdate": "agent_message_chunk", "messageId": message_id, "content": { "type": "text", "text": text } }));
        }
        fn tool(&self, call: Value) {
            let mut update = call.as_object().unwrap().clone();
            update.insert("sessionUpdate".into(), json!("tool_call"));
            self.update(Value::Object(update));
        }
        async fn ask(&self, call: Value) -> Value {
            let id = self.next.fetch_add(1, Ordering::SeqCst) + 1000;
            let (tx, rx) = oneshot::channel();
            self.waiting.lock().unwrap().insert(id, tx);
            let options = json!([{ "optionId": "once", "kind": "allow_once", "name": "Allow once" }, { "optionId": "always", "kind": "allow_always", "name": "Always" }, { "optionId": "reject", "kind": "reject_once", "name": "Reject" }]);
            let _ = self.out.send(json!({ "jsonrpc": "2.0", "id": id, "method": "session/request_permission", "params": { "sessionId": "sess_1", "toolCall": call, "options": options } }));
            rx.await.unwrap_or(Value::Null)
        }
    }

    struct FakeAgent {
        received: Arc<Mutex<Vec<(String, Value)>>>,
        prompts: Arc<Mutex<Vec<String>>>,
        config_options: Arc<Mutex<Value>>,
        init: Value,
        require_auth: bool,
        honor_cancel: bool,
        stderr: String,
        script: Script,
    }

    impl FakeAgent {
        fn new(script: Script) -> FakeAgent {
            FakeAgent {
                received: Arc::default(),
                prompts: Arc::default(),
                config_options: Arc::new(Mutex::new(json!([
                    { "id": "model", "name": "Model", "category": "model", "type": "select", "currentValue": "anthropic/claude-sonnet-5-5", "options": [{ "value": "anthropic/claude-sonnet-5-5", "name": "Sonnet" }, { "value": "anthropic/claude-opus-5-5", "name": "Opus" }] },
                    { "id": "mode", "name": "Mode", "category": "mode", "type": "select", "currentValue": "build", "options": [{ "value": "build", "name": "Build" }, { "value": "plan", "name": "Plan" }] },
                ]))),
                init: json!({ "protocolVersion": 1, "agentCapabilities": { "loadSession": true, "mcpCapabilities": { "http": true } }, "authMethods": [] }),
                require_auth: false,
                honor_cancel: true,
                stderr: String::new(),
                script,
            }
        }

        /// A process whose stdio is this agent.
        fn process(&self) -> SandboxProcess {
            let (stdin_writer, mut stdin_reader) = tokio::io::duplex(1 << 20);
            let (stdout_tx, stdout_rx) = mpsc::channel::<Bytes>(64);
            let (stderr_tx, stderr_rx) = mpsc::channel::<Bytes>(64);
            let (exited, exit) = oneshot::channel::<i64>();
            if !self.stderr.is_empty() {
                let _ = stderr_tx.try_send(Bytes::from(self.stderr.clone()));
            }
            let (out, mut outgoing) = mpsc::unbounded_channel::<Value>();
            // Messages to the runner, one per line, split oddly to exercise the decoder.
            tokio::spawn(async move {
                while let Some(message) = outgoing.recv().await {
                    let line = format!("{message}\n").into_bytes();
                    for piece in line.chunks(7) {
                        if stdout_tx.send(Bytes::copy_from_slice(piece)).await.is_err() {
                            return;
                        }
                    }
                }
                drop(stdout_tx);
                drop(stderr_tx);
                let _ = exited.send(0);
            });
            let waiting: Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>> = Arc::default();
            let (received, prompts, config, init, require_auth, honor_cancel, script) = (
                self.received.clone(),
                self.prompts.clone(),
                self.config_options.clone(),
                self.init.clone(),
                self.require_auth,
                self.honor_cancel,
                self.script.clone(),
            );
            let next = Arc::new(AtomicU64::new(0));
            let cancel_current: Arc<Mutex<Option<CancellationToken>>> = Arc::default();
            tokio::spawn(async move {
                let mut buffer = Vec::new();
                let mut authenticated = false;
                let mut turn = 0;
                let mut chunk = [0u8; 4096];
                loop {
                    let Ok(n) = stdin_reader.read(&mut chunk).await else {
                        break;
                    };
                    if n == 0 {
                        break;
                    }
                    buffer.extend_from_slice(&chunk[..n]);
                    while let Some(newline) = buffer.iter().position(|b| *b == b'\n') {
                        let line: Vec<u8> = buffer.drain(..=newline).collect();
                        let message: Value = serde_json::from_slice(&line).unwrap();
                        let id = message.get("id").cloned();
                        let Some(method) = message
                            .get("method")
                            .and_then(Value::as_str)
                            .map(str::to_string)
                        else {
                            if let Some(sender) = id
                                .and_then(|i| i.as_u64())
                                .and_then(|i| waiting.lock().unwrap().remove(&i))
                            {
                                let _ = sender.send(message["result"].clone());
                            }
                            continue;
                        };
                        let params = message.get("params").cloned().unwrap_or(Value::Null);
                        received
                            .lock()
                            .unwrap()
                            .push((method.clone(), params.clone()));
                        let reply = |result: Value| json!({ "jsonrpc": "2.0", "id": id.clone(), "result": result });
                        match method.as_str() {
                            "initialize" => {
                                let _ = out.send(reply(init.clone()));
                            }
                            "authenticate" => {
                                authenticated = true;
                                let _ = out.send(reply(json!({})));
                            }
                            "session/new" => {
                                if require_auth && !authenticated {
                                    let _ = out.send(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32000, "message": "Authentication required" } }));
                                } else {
                                    let _ = out.send(reply(json!({ "sessionId": "sess_1", "configOptions": config.lock().unwrap().clone() })));
                                }
                            }
                            "session/set_config_option" => {
                                let mut options = config.lock().unwrap();
                                for option in options.as_array_mut().unwrap() {
                                    if option["id"] == params["configId"] {
                                        option["currentValue"] = params["value"].clone();
                                    }
                                }
                                let _ =
                                    out.send(reply(json!({ "configOptions": options.clone() })));
                            }
                            "session/cancel" => {
                                if honor_cancel
                                    && let Some(token) = cancel_current.lock().unwrap().take()
                                {
                                    token.cancel();
                                }
                            }
                            "session/prompt" => {
                                let text: String = params["prompt"]
                                    .as_array()
                                    .unwrap()
                                    .iter()
                                    .filter_map(|b| b["text"].as_str())
                                    .collect();
                                prompts.lock().unwrap().push(text);
                                let cancelled = CancellationToken::new();
                                *cancel_current.lock().unwrap() = Some(cancelled.clone());
                                let context = AgentContext {
                                    turn,
                                    out: out.clone(),
                                    waiting: waiting.clone(),
                                    next: next.clone(),
                                    cancelled: cancelled.clone(),
                                };
                                turn += 1;
                                let (out, script) = (out.clone(), script.clone());
                                tokio::spawn(async move {
                                    // The script runs on after a cancel, as an agent's turn does.
                                    let script = tokio::spawn(script(context));
                                    let result = tokio::select! {
                                        result = script => result.unwrap_or(Value::Null),
                                        _ = cancelled.cancelled() => json!({ "stopReason": "cancelled" }),
                                    };
                                    let _ = out.send(
                                        json!({ "jsonrpc": "2.0", "id": id, "result": result }),
                                    );
                                });
                            }
                            _ => {}
                        }
                    }
                }
            });
            SandboxProcess {
                stdin: Box::pin(stdin_writer),
                stdout: stdout_rx,
                stderr: stderr_rx,
                exit: Box::pin(async move { exit.await.unwrap_or(-1) }),
            }
        }
    }

    type Decide = Box<dyn Fn(&ApprovalRequest) -> Option<ApprovalDecision> + Send + Sync>;

    struct Recorder {
        events: Mutex<Vec<HarnessEvent>>,
        approvals: Mutex<Vec<ApprovalRequest>>,
        decide: Mutex<Decide>,
        hang: bool,
    }

    impl Recorder {
        fn new(
            decide: impl Fn(&ApprovalRequest) -> Option<ApprovalDecision> + Send + Sync + 'static,
        ) -> Arc<Recorder> {
            Arc::new(Recorder {
                events: Mutex::default(),
                approvals: Mutex::default(),
                decide: Mutex::new(Box::new(decide)),
                hang: false,
            })
        }
        fn hanging() -> Arc<Recorder> {
            Arc::new(Recorder {
                events: Mutex::default(),
                approvals: Mutex::default(),
                decide: Mutex::new(Box::new(|_| None)),
                hang: true,
            })
        }
        fn events(&self) -> Vec<HarnessEvent> {
            self.events.lock().unwrap().clone()
        }
    }

    #[async_trait]
    impl Callbacks for Recorder {
        fn event(&self, event: HarnessEvent) {
            self.events.lock().unwrap().push(event);
        }
        async fn request_approval(&self, request: ApprovalRequest) -> Option<ApprovalDecision> {
            self.approvals.lock().unwrap().push(request.clone());
            if self.hang {
                futures::future::pending::<()>().await;
            }
            (self.decide.lock().unwrap())(&request)
        }
    }

    fn allow() -> Option<ApprovalDecision> {
        Some(ApprovalDecision {
            decision: Decision::AllowOnce,
            message: None,
            expired: false,
        })
    }

    fn make(agent: AcpAgent, fake: Arc<FakeAgent>) -> (AcpHarness, Arc<FakeProvider>) {
        let provider = Arc::new(FakeProvider::default());
        *provider.configure.lock().unwrap() = Box::new(move |sandbox| {
            let fake = fake.clone();
            *sandbox.on_spawn.lock().unwrap() = Some(Box::new(move |_, _| fake.process()));
        });
        (
            AcpHarness {
                agent,
                provider: provider.clone(),
                stop_timeout: Duration::from_millis(300),
            },
            provider,
        )
    }

    fn shell() -> Value {
        json!({ "toolCallId": "call_0", "name": "shell", "title": "npm test", "kind": "execute", "status": "pending", "rawInput": { "command": "npm test", "cwd": "/workspace" } })
    }

    fn base_rules() -> crate::rules::Rules {
        rules(&[("*", Ask), ("read", Allowed), ("read_file", Allowed)])
    }

    fn started(name: &str, server: &str, title: &str, id: &str) -> HarnessEvent {
        HarnessEvent::StepStarted {
            step_id: id.into(),
            name: name.into(),
            server: server.into(),
            title: title.into(),
        }
    }

    fn finished(id: &str, status: StepStatus, summary: &str) -> HarnessEvent {
        HarnessEvent::StepFinished {
            step_id: id.into(),
            status,
            summary: summary.into(),
        }
    }

    #[tokio::test]
    async fn runs_the_instruction_over_acp_steps_approvals_and_text() {
        let fake = Arc::new(FakeAgent::new(Arc::new(|c: AgentContext| {
            Box::pin(async move {
                c.say("Let me run the tests. ", "msg_0");
                c.tool(json!({ "toolCallId": "call_0", "name": "shell", "title": "shell", "kind": "execute", "status": "pending", "rawInput": { "cwd": "/workspace" } }));
                c.update(json!({ "sessionUpdate": "tool_call_update", "toolCallId": "call_0", "status": "in_progress", "title": "npm test", "rawInput": { "command": "npm test", "cwd": "/workspace" } }));
                let outcome = c.ask(shell()).await;
                assert_eq!(
                    outcome,
                    json!({ "outcome": { "outcome": "selected", "optionId": "once" } })
                );
                c.update(json!({ "sessionUpdate": "tool_call_update", "toolCallId": "call_0", "status": "completed", "rawOutput": { "metadata": { "exit": 1 } } }));
                // read_file is allowed by the rules: answered without a card.
                let read = json!({ "toolCallId": "call_1", "name": "otterflo_read_file", "title": "otterflo_read_file", "kind": "other", "status": "pending", "rawInput": { "path": "/Engineering/notes.md" } });
                c.tool(read.clone());
                assert_eq!(
                    c.ask(read).await,
                    json!({ "outcome": { "outcome": "selected", "optionId": "once" } })
                );
                c.update(json!({ "sessionUpdate": "tool_call_update", "toolCallId": "call_1", "status": "completed" }));
                c.say(
                    "Fixed: the test expected the old date format. 🦦",
                    "msg_last",
                );
                json!({ "stopReason": "end_turn" })
            })
        })));
        let (harness, provider) = make(opencode(), fake.clone());
        let recorder = Recorder::new(|_| allow());
        let result = harness
            .run(
                run(
                    model(
                        "anthropic",
                        "claude-opus-5-5",
                        Some("ofp_x"),
                        Some("http://models"),
                    ),
                    base_rules(),
                ),
                recorder.clone(),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        assert_eq!(
            result.summary,
            "Fixed: the test expected the old date format. 🦦"
        );
        assert_eq!(
            recorder.events(),
            vec![
                HarnessEvent::Delta("Let me run the tests. ".into()),
                started("shell", "sandbox", "Run npm test", "call_0"),
                finished("call_0", StepStatus::Ok, "Exited with code 1"),
                started(
                    "read_file",
                    "otterflo",
                    "Read /Engineering/notes.md",
                    "call_1"
                ),
                finished("call_1", StepStatus::Ok, "Done"),
                HarnessEvent::Delta("\n\n".into()),
                HarnessEvent::Delta("Fixed: the test expected the old date format. 🦦".into()),
            ]
        );
        let approvals = recorder.approvals.lock().unwrap().clone();
        assert_eq!(approvals.len(), 1);
        assert_eq!(
            (approvals[0].tool.as_str(), approvals[0].title.as_str()),
            ("shell", "Run npm test")
        );
        assert_eq!(
            approvals[0].details,
            "It runs in the run's sandbox, which has a copy of the project's files."
        );
        let methods: Vec<String> = fake
            .received
            .lock()
            .unwrap()
            .iter()
            .map(|(m, _)| m.clone())
            .collect();
        assert_eq!(
            methods,
            [
                "initialize",
                "session/new",
                "session/set_config_option",
                "session/prompt"
            ]
        );
        let new_session = fake.received.lock().unwrap()[1].1.clone();
        assert_eq!(
            new_session,
            json!({ "cwd": "/workspace", "mcpServers": [{ "type": "http", "name": "otterflo", "url": "http://mcp.otterflo.internal/mcp", "headers": [{ "name": "Authorization", "value": "Bearer mcp-run-token" }] }] })
        );
        assert_eq!(
            fake.received.lock().unwrap()[2].1,
            json!({ "sessionId": "sess_1", "configId": "model", "value": "anthropic/claude-opus-5-5" })
        );
        assert_eq!(*fake.prompts.lock().unwrap(), ["Fix the failing test."]);
        let sandbox = provider.sandbox();
        let spawns = sandbox.spawns.lock().unwrap().clone();
        assert_eq!(spawns[0].0, ["opencode", "acp"]);
        assert_eq!(spawns[0].1.as_deref(), Some("/workspace"));
        assert_eq!(
            spawns[0].2.get("OPENCODE_CONFIG").map(String::as_str),
            Some("/etc/otterflo/run/opencode.json")
        );
        assert!(
            sandbox
                .read_only
                .lock()
                .unwrap()
                .contains("/etc/otterflo/run/opencode.json")
        );
        assert!(sandbox.is_stopped());
    }

    #[tokio::test]
    async fn sends_the_persons_reason_after_a_denial_because_acp_cant_carry_it() {
        let fake = Arc::new(FakeAgent::new(Arc::new(|c: AgentContext| {
            Box::pin(async move {
                if c.turn == 1 {
                    c.say("Understood, I used staging.", "m1");
                    return json!({ "stopReason": "end_turn" });
                }
                c.tool(shell());
                assert_eq!(
                    c.ask(shell()).await,
                    json!({ "outcome": { "outcome": "selected", "optionId": "reject" } })
                );
                json!({ "stopReason": "cancelled" })
            })
        })));
        let (harness, _) = make(opencode(), fake.clone());
        let recorder = Recorder::new(|_| {
            Some(ApprovalDecision {
                decision: Decision::Deny,
                message: Some("Use the staging database instead.".into()),
                expired: false,
            })
        });
        let result = harness
            .run(
                run(
                    model("anthropic", "claude-opus-5-5", None, None),
                    base_rules(),
                ),
                recorder.clone(),
                CancellationToken::new(),
            )
            .await;
        assert!(recorder.events().contains(&finished(
            "call_0",
            StepStatus::Denied,
            "Denied: Use the staging database instead."
        )));
        let prompts = fake.prompts.lock().unwrap().clone();
        assert_eq!(prompts.len(), 2);
        assert!(prompts[1].contains("- Run npm test: no. Use the staging database instead."));
        assert_eq!(
            (result.status, result.summary.as_str()),
            (Status::Finished, "Understood, I used staging.")
        );
    }

    #[tokio::test]
    async fn tells_the_agent_when_nobody_answered_in_time_and_to_carry_on() {
        let carry_on = "Nobody answered the approval for shell within 5 minutes, so it did not run. Don't wait for it: carry on without it, or say what you need in your last message.";
        let fake = Arc::new(FakeAgent::new(Arc::new(|c: AgentContext| {
            Box::pin(async move {
                if c.turn == 1 {
                    c.say("Skipped the tests.", "m1");
                    return json!({ "stopReason": "end_turn" });
                }
                c.tool(shell());
                c.ask(shell()).await;
                c.say("Waiting on the tests.", "m0");
                json!({ "stopReason": "end_turn" })
            })
        })));
        let (harness, _) = make(opencode(), fake.clone());
        let recorder = Recorder::new(move |_| {
            Some(ApprovalDecision {
                decision: Decision::Deny,
                message: Some(carry_on.into()),
                expired: true,
            })
        });
        let result = harness
            .run(
                run(
                    model("anthropic", "claude-opus-5-5", None, None),
                    base_rules(),
                ),
                recorder.clone(),
                CancellationToken::new(),
            )
            .await;
        assert!(recorder.events().contains(&finished(
            "call_0",
            StepStatus::Denied,
            "Nobody answered in time"
        )));
        let prompts = fake.prompts.lock().unwrap().clone();
        assert_eq!(prompts[1], format!("- Run npm test: {carry_on}"));
        assert_eq!(result.summary, "Skipped the tests.");
    }

    #[tokio::test]
    async fn rejects_tools_that_are_off_and_answers_later_requests_after_always_allow() {
        let fake = Arc::new(FakeAgent::new(Arc::new(|c: AgentContext| {
            Box::pin(async move {
                if c.turn == 1 {
                    return json!({ "stopReason": "end_turn" });
                }
                c.tool(shell());
                assert_eq!(c.ask(shell()).await["outcome"]["optionId"], "reject");
                json!({ "stopReason": "cancelled" })
            })
        })));
        let (harness, _) = make(opencode(), fake.clone());
        let recorder = Recorder::new(|_| allow());
        harness
            .run(
                run(
                    model("anthropic", "claude-opus-5-5", None, None),
                    rules(&[("*", Ask), ("shell", Off)]),
                ),
                recorder.clone(),
                CancellationToken::new(),
            )
            .await;
        assert!(recorder.approvals.lock().unwrap().is_empty());
        assert!(
            fake.prompts.lock().unwrap()[1].contains("That tool is turned off in this workspace.")
        );

        let always = Arc::new(FakeAgent::new(Arc::new(|c: AgentContext| {
            Box::pin(async move {
                for id in ["a", "b", "c"] {
                    let call = json!({ "toolCallId": id, "name": "shell", "kind": "execute", "rawInput": { "command": format!("echo {id}") } });
                    c.tool(call.clone());
                    assert_eq!(c.ask(call).await["outcome"]["optionId"], "once");
                }
                json!({ "stopReason": "end_turn" })
            })
        })));
        let (harness, _) = make(opencode(), always);
        let recorder = Recorder::new(|_| {
            Some(ApprovalDecision {
                decision: Decision::AlwaysAllow,
                message: None,
                expired: false,
            })
        });
        harness
            .run(
                run(
                    model("anthropic", "claude-opus-5-5", None, None),
                    base_rules(),
                ),
                recorder.clone(),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(recorder.approvals.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn cancels_on_a_stop_and_pending_permission_requests_get_cancelled() {
        let answered: Arc<Mutex<Option<Value>>> = Arc::default();
        let seen = answered.clone();
        let fake = Arc::new(FakeAgent::new(Arc::new(move |c: AgentContext| {
            let seen = seen.clone();
            Box::pin(async move {
                c.tool(shell());
                let outcome = c.ask(shell()).await;
                *seen.lock().unwrap() = Some(outcome);
                c.cancelled.cancelled().await;
                json!({ "stopReason": "cancelled" })
            })
        })));
        let (harness, _) = make(opencode(), fake.clone());
        let stop = CancellationToken::new();
        let stopper = stop.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(100)).await;
            stopper.cancel();
        });
        let recorder = Recorder::hanging();
        let result = harness
            .run(
                run(
                    model("anthropic", "claude-opus-5-5", None, None),
                    base_rules(),
                ),
                recorder.clone(),
                stop,
            )
            .await;
        assert_eq!(result.status, Status::Stopped);
        assert_eq!(
            *answered.lock().unwrap(),
            Some(json!({ "outcome": { "outcome": "cancelled" } }))
        );
        assert!(
            fake.received
                .lock()
                .unwrap()
                .iter()
                .any(|(m, _)| m == "session/cancel")
        );
        assert!(
            recorder
                .events()
                .contains(&finished("call_0", StepStatus::Error, "Stopped"))
        );
    }

    #[tokio::test]
    async fn cuts_off_an_agent_that_ignores_the_cancel() {
        let mut fake = FakeAgent::new(Arc::new(|_c: AgentContext| {
            Box::pin(futures::future::pending::<Value>())
        }));
        fake.honor_cancel = false;
        let (harness, _) = make(opencode(), Arc::new(fake));
        let stop = CancellationToken::new();
        let stopper = stop.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(50)).await;
            stopper.cancel();
        });
        let result = harness
            .run(
                run(
                    model("anthropic", "claude-opus-5-5", None, None),
                    base_rules(),
                ),
                Recorder::new(|_| allow()),
                stop,
            )
            .await;
        assert_eq!(result.status, Status::Stopped);
    }

    #[tokio::test]
    async fn signs_in_with_the_agents_api_key_method_and_sets_model_and_mode() {
        let mut fake = FakeAgent::new(Arc::new(|c: AgentContext| {
            Box::pin(async move {
                c.say("Done.", "m");
                json!({ "stopReason": "end_turn" })
            })
        }));
        fake.require_auth = true;
        fake.init["authMethods"] = json!([{ "id": "api-key", "name": "API Key" }]);
        *fake.config_options.lock().unwrap() = json!([
            { "id": "model", "category": "model", "type": "select", "currentValue": "gpt-6.2-sol", "options": [{ "value": "gpt-6.2-sol" }, { "value": "gpt-6.2-astra" }] },
            { "id": "mode", "category": "mode", "type": "select", "currentValue": "agent", "options": [{ "value": "read-only" }, { "value": "workspace-write" }, { "value": "agent" }] },
        ]);
        let fake = Arc::new(fake);
        let (harness, provider) = make(codex(), fake.clone());
        let result = harness
            .run(
                run(
                    model("openai", "gpt-6.2-astra", Some("sk-openai"), None),
                    base_rules(),
                ),
                Recorder::new(|_| allow()),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        let methods: Vec<String> = fake
            .received
            .lock()
            .unwrap()
            .iter()
            .map(|(m, _)| m.clone())
            .take(3)
            .collect();
        assert_eq!(methods, ["initialize", "authenticate", "session/new"]);
        let current: Vec<Value> = fake
            .config_options
            .lock()
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .map(|o| o["currentValue"].clone())
            .collect();
        assert_eq!(current, [json!("gpt-6.2-astra"), json!("read-only")]);
        let env = provider.sandbox().spawns.lock().unwrap()[0].2.clone();
        assert_eq!(
            env.get("CODEX_API_KEY").map(String::as_str),
            Some("sk-openai")
        );
        assert_eq!(
            env.get("INITIAL_AGENT_MODE").map(String::as_str),
            Some("read-only")
        );
    }

    #[tokio::test]
    async fn runs_claude_code_with_its_rules_as_managed_settings_and_the_manual_mode() {
        let fake = FakeAgent::new(Arc::new(|c: AgentContext| {
            Box::pin(async move {
                c.say("Done.", "m");
                json!({ "stopReason": "end_turn" })
            })
        }));
        *fake.config_options.lock().unwrap() = json!([{ "id": "mode", "category": "mode", "type": "select", "currentValue": "auto", "options": [{ "value": "default" }, { "value": "acceptEdits" }, { "value": "auto" }] }]);
        let fake = Arc::new(fake);
        let (harness, provider) = make(claude_code(), fake.clone());
        let result = harness
            .run(
                run(
                    model("anthropic", "claude-opus-5-5", Some("ofp_x"), None),
                    base_rules(),
                ),
                Recorder::new(|_| allow()),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        assert_eq!(
            fake.config_options.lock().unwrap()[0]["currentValue"],
            "default"
        );
        let sandbox = provider.sandbox();
        assert!(
            sandbox
                .read_only
                .lock()
                .unwrap()
                .contains("/etc/claude-code/managed-settings.json")
        );
        let settings: Value = serde_json::from_str(
            &sandbox
                .text("/etc/claude-code/managed-settings.json")
                .unwrap(),
        )
        .unwrap();
        // Glob, Grep and Skill follow `read` when they have no rule of their own.
        assert_eq!(
            settings["permissions"]["allow"],
            json!(["Read", "Glob", "Grep", "Skill", "mcp__otterflo__read_file"])
        );
        assert_eq!(
            settings["permissions"]["ask"],
            json!([
                "Bash",
                "Edit",
                "Write",
                "NotebookEdit",
                "WebFetch",
                "WebSearch"
            ])
        );
    }

    #[tokio::test]
    async fn refuses_a_model_the_agent_does_not_offer_or_another_providers() {
        let fake = Arc::new(FakeAgent::new(Arc::new(|_c: AgentContext| {
            Box::pin(async { json!({ "stopReason": "end_turn" }) })
        })));
        let (harness, _) = make(opencode(), fake.clone());
        let result = harness
            .run(
                run(
                    model("anthropic", "claude-haiku-4-5", None, None),
                    base_rules(),
                ),
                Recorder::new(|_| allow()),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(result.status, Status::Failed);
        assert_eq!(
            result.summary,
            "The run failed: OpenCode doesn't offer the model anthropic/claude-haiku-4-5. It offers: anthropic/claude-sonnet-5-5, anthropic/claude-opus-5-5."
        );
        assert!(fake.prompts.lock().unwrap().is_empty());
        let (claude, provider) = make(claude_code(), fake);
        let result = claude
            .run(
                run(model("openai", "gpt-6.2-sol", None, None), base_rules()),
                Recorder::new(|_| allow()),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(
            result.summary,
            "The run failed: Claude Code only runs anthropic models. Pick one of those, or another agent."
        );
        assert!(provider.created.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn reports_an_agent_that_dies_with_what_it_wrote_to_stderr() {
        // An agent that exits at once: no answer to initialize, and a line of stderr.
        let provider = Arc::new(FakeProvider::default());
        *provider.configure.lock().unwrap() = Box::new(|sandbox| {
            *sandbox.on_spawn.lock().unwrap() = Some(Box::new(|_, _| {
                let (stdin, _) = tokio::io::duplex(64);
                let (_stdout_tx, stdout) = mpsc::channel::<Bytes>(1);
                let (stderr_tx, stderr) = mpsc::channel::<Bytes>(4);
                let _ = stderr_tx.try_send(Bytes::from_static(
                    b"Error: ANTHROPIC_API_KEY is not valid\n\0",
                ));
                SandboxProcess {
                    stdin: Box::pin(stdin),
                    stdout,
                    stderr,
                    exit: Box::pin(async { 1 }),
                }
            }));
        });
        let harness = AcpHarness {
            agent: opencode(),
            provider: provider.clone(),
            stop_timeout: Duration::from_millis(300),
        };
        let result = harness
            .run(
                run(
                    model("anthropic", "claude-opus-5-5", None, None),
                    base_rules(),
                ),
                Recorder::new(|_| allow()),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(result.status, Status::Failed);
        assert!(
            result
                .summary
                .contains("The agent said: Error: ANTHROPIC_API_KEY is not valid"),
            "{}",
            result.summary
        );
        assert!(!result.summary.contains('\0'));
    }

    #[tokio::test]
    async fn notes_an_agent_that_stopped_at_its_limit_for_one_turn_beside_its_words() {
        let provider = Arc::new(FakeProvider::default());
        *provider.configure.lock().unwrap() = Box::new(|sandbox| {
            *sandbox.on_spawn.lock().unwrap() = Some(Box::new(|_, _| {
                FakeAgent::new(Arc::new(|c: AgentContext| {
                    Box::pin(async move {
                        c.say("Exported half the data.\n\nThen it ran out of room.", "m");
                        json!({ "stopReason": "max_tokens" })
                    })
                }))
                .process()
            }));
        });
        let harness = AcpHarness {
            agent: opencode(),
            provider,
            stop_timeout: Duration::from_millis(300),
        };
        let result = harness
            .run(
                run(
                    model("anthropic", "claude-opus-5-5", None, None),
                    base_rules(),
                ),
                Recorder::new(|_| allow()),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(result.status, Status::Finished);
        // The agent's words stay its own; the note travels beside them, for any ending.
        assert_eq!(
            result.summary,
            "Exported half the data.\n\nThen it ran out of room."
        );
        assert_eq!(result.notes, [TURN_LIMIT_NOTE]);
    }

    #[tokio::test]
    async fn drops_an_endless_line_and_keeps_reading() {
        // The agent writes a line far over the limit, then its real answers.
        let provider = Arc::new(FakeProvider::default());
        *provider.configure.lock().unwrap() = Box::new(|sandbox| {
            *sandbox.on_spawn.lock().unwrap() = Some(Box::new(|_, _| {
                let fake = FakeAgent::new(Arc::new(|c: AgentContext| {
                    Box::pin(async move {
                        c.say("Done.", "m");
                        json!({ "stopReason": "end_turn" })
                    })
                }));
                let mut process = fake.process();
                let (tx, rx) = mpsc::channel::<Bytes>(8);
                let mut inner = std::mem::replace(&mut process.stdout, rx);
                tokio::spawn(async move {
                    let junk = Bytes::from(vec![b'x'; 1024 * 1024]);
                    for _ in 0..(MAX_LINE_BYTES / junk.len() + 2) {
                        if tx.send(junk.clone()).await.is_err() {
                            return;
                        }
                    }
                    let _ = tx.send(Bytes::from_static(b"\n")).await;
                    while let Some(chunk) = inner.recv().await {
                        if tx.send(chunk).await.is_err() {
                            return;
                        }
                    }
                });
                process
            }));
        });
        let harness = AcpHarness {
            agent: opencode(),
            provider,
            stop_timeout: Duration::from_millis(300),
        };
        let result = harness
            .run(
                run(
                    model("anthropic", "claude-opus-5-5", None, None),
                    base_rules(),
                ),
                Recorder::new(|_| allow()),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(
            (result.status, result.summary.as_str()),
            (Status::Finished, "Done.")
        );
    }
}
