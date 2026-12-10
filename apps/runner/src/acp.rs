//! Coding agents over the Agent Client Protocol: JSON-RPC 2.0 over the agent's stdio in its
//! sandbox, one message per line. The runner is the ACP client: it starts a session, sends the
//! instruction, turns session updates into run events, answers permission requests by the run's
//! rules and approvals, and cancels on a stop.
//!
//! Reads are bounded: a line longer than [`MAX_LINE_BYTES`] is dropped, and stdout is decoded as
//! a UTF-8 stream, so a character split between two reads stays whole.

use crate::agents::AcpAgent;
use crate::harness::{
    ApprovalRequest, Callbacks, Harness, HarnessEvent, HarnessResult, HarnessRun, Outcome, Status,
    StepStatus, run_in_sandbox,
};
use crate::protocol::Decision;
use crate::rules::{
    Checked, PLAN_REFUSAL, Rule, ToolRef, harness_rules, mcp_server_names, rule_for,
};
use crate::sandbox::{SandboxProcess, SandboxProvider};
use crate::text::{LineSplitter, from_sandbox, truncate};
use crate::titles::{approval_details, clip, step_title};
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
    /// The agent's process hung up on its own (its stdout ended, or its stdin refused a write),
    /// as when it exits or crashes; not set when the runner closes the connection.
    gone: AtomicBool,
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
            gone: AtomicBool::new(false),
        });

        // stdin: one JSON message per line. Closed when the connection closes.
        let writer = connection.clone();
        let write_task = tokio::spawn(async move {
            loop {
                tokio::select! {
                    line = lines.recv() => {
                        let Some(line) = line else { break };
                        if stdin.write_all(line.as_bytes()).await.is_err() || stdin.write_all(b"\n").await.is_err() || stdin.flush().await.is_err() {
                            writer.gone.store(true, Ordering::SeqCst);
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
                    _ = reader.closed.cancelled() => break,
                };
                let Some(chunk) = chunk else {
                    reader.gone.store(true, Ordering::SeqCst);
                    break;
                };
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

    /// Whether the agent's process hung up on its own (it exited or crashed).
    fn is_gone(&self) -> bool {
        self.gone.load(Ordering::SeqCst)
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

/// Which tool a built-in agent's call is: the one `_meta.otterflo` names, an MCP tool or, with
/// server `sandbox`, one of its sandbox tools by its rule key (`shell`, `edit`, `read`, `glob`,
/// `grep`), classified as a coding agent's (contracts/builtin-agent.md, "Sandbox tools"). Its
/// title and kind are for display only, so a call without the name counts as the agent's own.
pub fn meta_tool_ref(call: &Value) -> ToolRef {
    let text = |pointer: &str| {
        call.pointer(pointer)
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty())
    };
    match text("/_meta/otterflo/tool") {
        Some(tool) if text("/_meta/otterflo/server") == Some(SANDBOX_SERVER) => {
            let known = NAMES
                .iter()
                .chain(MORE_NAMES.iter())
                .find(|(name, _)| *name == tool)
                .map(|(_, rule)| *rule);
            // A name the runner doesn't know is still the sandbox's: its rules are the `*` rule's.
            sandbox_tool(known.unwrap_or(tool))
        }
        Some(tool) => ToolRef::new(
            tool,
            tool,
            text("/_meta/otterflo/server").unwrap_or(crate::rules::OTTERFLO_SERVER),
        ),
        None => {
            let name = text_of(call, "name").unwrap_or_else(|| "tool".into());
            ToolRef::new(&name, &name, "agent")
        }
    }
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

/// The most characters of one argument a step's `input` keeps.
const INPUT_CHARS: usize = 4096;
/// The most arguments, and items of one list, a step's `input` takes: with more arguments it has
/// none, and a longer list is left out (a list of paths, the whole input).
const INPUT_ENTRIES: usize = 64;
/// Arguments of the agent's own tools that name a file or folder: the ones chat sharing reads
/// (`SANDBOX_PATH_ARGS` in apps/api/src/sharing/lib/step-places.ts), ACP `locations` aside.
const PATH_ARGS: [&str; 22] = [
    "path",
    "filePath",
    "file_path",
    "filepath",
    "notebook_path",
    "paths",
    "files",
    "filePaths",
    "file_paths",
    "dir",
    "directory",
    "cwd",
    "source",
    "from",
    "to",
    "destination",
    "dest",
    "target",
    "old_path",
    "oldPath",
    "new_path",
    "newPath",
];
/// The server of the agent's own tools, which work on the sandbox's files.
const SANDBOX_SERVER: &str = "sandbox";

/// A path the agent saw in its sandbox, as the workspace path it stands for: under the workdir
/// (or relative to it), the run's folder. None when it stands for none: the run copied nothing
/// in (a chat run), or the path lies outside the workdir or climbs with `..`.
fn workspace_path(value: &str, run: &HarnessRun) -> Option<String> {
    let folder = run.files.as_ref()?.folder.trim_end_matches('/');
    let workdir = run.workdir.trim_end_matches('/');
    let value = value.trim();
    let rest = if value == workdir {
        ""
    } else if let Some(rest) = value.strip_prefix(&format!("{workdir}/")) {
        rest
    } else if !value.is_empty() && !value.starts_with('/') && !value.contains('\n') {
        value
    } else {
        return None;
    };
    if rest.contains('\0') || rest.split('/').any(|segment| segment == "..") {
        return None;
    }
    let rest: Vec<&str> = rest
        .split('/')
        .filter(|segment| !segment.is_empty() && *segment != ".")
        .collect();
    Some(match (folder, rest.is_empty()) {
        ("", true) => "/".into(),
        ("", false) => format!("/{}", rest.join("/")),
        (folder, true) => folder.into(),
        (folder, false) => format!("{folder}/{}", rest.join("/")),
    })
}

/// `step.started`'s `input`: every string or string-list argument of the call, each cut to
/// 4096 characters, plus the paths ACP `locations` names; a secret-named argument's value is
/// removed, as on a card (`otterflo_policy::names_secret`). Chat sharing reads where the step works
/// from it, and a step without it counts as every folder. So it is None when a location may be
/// missing or wrong: the agent cut the arguments (`inputTruncated`), there are too many to keep,
/// or a path of the agent's own tool (`sandbox`) stands for no workspace path. Only those paths
/// are translated; an MCP tool's arguments are workspace paths already.
pub fn step_input(call: &Value, run: &HarnessRun, server: &str) -> Option<Value> {
    let sandbox = server == SANDBOX_SERVER;
    let raw = call.get("rawInput").and_then(Value::as_object);
    if raw.is_some_and(|raw| {
        raw.get("inputTruncated") == Some(&Value::Bool(true)) || raw.len() > INPUT_ENTRIES
    }) {
        return None;
    }
    let cut = |text: &str| crate::text::truncate(text, INPUT_CHARS);
    let mut input = Map::new();
    for (key, value) in raw.into_iter().flatten() {
        if otterflo_policy::names_secret(key) {
            input.insert(key.clone(), json!(otterflo_policy::REMOVED));
            continue;
        }
        let path = sandbox && PATH_ARGS.contains(&key.as_str());
        match value {
            Value::String(text) if path => {
                input.insert(key.clone(), json!(cut(&workspace_path(text, run)?)));
            }
            Value::String(text) => {
                input.insert(key.clone(), json!(cut(text)));
            }
            Value::Array(items)
                if !items.is_empty()
                    && items.len() <= INPUT_ENTRIES
                    && items.iter().all(Value::is_string) =>
            {
                let mut texts = Vec::new();
                for item in items.iter().filter_map(Value::as_str) {
                    texts.push(cut(&if path {
                        workspace_path(item, run)?
                    } else {
                        item.to_string()
                    }));
                }
                input.insert(key.clone(), json!(texts));
            }
            // A place given in a shape this can't send might be anywhere.
            _ if path => return None,
            _ => {}
        }
    }
    let locations: Vec<&str> = call
        .get("locations")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|location| location.get("path").and_then(Value::as_str))
        .collect();
    if sandbox && locations.len() > INPUT_ENTRIES {
        return None;
    }
    let mut paths = Vec::new();
    for path in locations.into_iter().take(INPUT_ENTRIES) {
        paths.push(cut(&if sandbox {
            workspace_path(path, run)?
        } else {
            path.to_string()
        }));
    }
    if !paths.is_empty() {
        input.insert("locations".into(), json!(paths));
    }
    (raw.is_some() || !input.is_empty()).then_some(Value::Object(input))
}

/// The built-in agent's `save_file` reads a file in its sandbox (`from`; contracts/builtin-agent.md,
/// "Files in and out"). Under the workspace's folders there (the view, a folder's copy) it stands
/// for a workspace path, which chat sharing then places the step at too, so a reader who can't open
/// that folder never sees it; anywhere else (scratch, `/tmp`) it names no place, and is left out.
fn copy_input(mut input: Value, tool: &ToolRef, run: &HarnessRun) -> Value {
    if tool.server != crate::rules::OTTERFLO_SERVER || tool.name != "save_file" {
        return input;
    }
    if let Some(object) = input.as_object_mut()
        && let Some(Value::String(from)) = object.remove("from")
        && let Some(path) = sandbox_to_workspace(&from, &run.workdir, &sandbox_roots(run))
    {
        object.insert("from".into(), json!(path));
    }
    input
}

/// The arguments `step.*`'s `paths` reads, ACP `locations` aside: the agents' own file tools'
/// (Claude Code's `file_path` and `notebook_path`, OpenCode's `filePath`) and Otterflo's MCP tools'.
const STEP_PATH_ARGS: [&str; 5] = ["path", "file_path", "filePath", "notebook_path", "paths"];
/// The most paths a step's `paths` names.
pub const MAX_STEP_PATHS: usize = 64;
/// The longest path a step's `paths` keeps; a longer one is left out.
const MAX_PATH_CHARS: usize = 4096;

/// Where a run's workspace files are in its sandbox, as (sandbox folder, workspace folder), most
/// specific first:
/// - a repo checkout's hole in the workspace view (`workspace_view::hole_dir`), as the repo's
///   mount path;
/// - the workdir, as the run's folder: the folder copied in, or the run's folder in the view;
/// - with the workspace view, its mount point as the workspace's root (`/`), so files the agent
///   reads outside its folder count too.
///
/// A repo checkout copied in is inside the workdir at its mount's path, so the workdir covers it.
/// None for a run that copied nothing in (a chat run in Docker): its workdir is scratch.
fn sandbox_roots(run: &HarnessRun) -> Vec<(String, String)> {
    let Some(files) = run.files.as_ref() else {
        return Vec::new();
    };
    let folder = files.folder.trim_end_matches('/');
    let workdir = run.workdir.trim_end_matches('/');
    let mut roots = Vec::new();
    for checkout in crate::git_worktree::of_run(&run.run_id) {
        let relative = checkout.relative.trim_matches('/');
        let mount = match relative {
            "" => folder.to_string(),
            relative => format!("{folder}/{relative}"),
        };
        roots.push((
            crate::workspace_view::hole_dir(&checkout.mount_id),
            if mount.is_empty() { "/".into() } else { mount },
        ));
    }
    roots.push((
        workdir.to_string(),
        if folder.is_empty() {
            "/".into()
        } else {
            folder.into()
        },
    ));
    // The view's workdir is its mount point with the run's folder below it.
    for mount in [
        crate::workspace_view::MOUNTPOINT,
        crate::host_view::MOUNTPOINT,
    ] {
        if workdir == format!("{mount}{folder}") && workdir != mount {
            roots.push((mount.to_string(), "/".into()));
        }
    }
    roots
}

/// A path as clean absolute segments: `.` and empty ones dropped. None when it climbs (`..`),
/// holds a NUL or a line break, or names a home folder (`~`).
fn segments(path: &str) -> Option<Vec<&str>> {
    if path.contains(['\0', '\n', '\r']) || path.starts_with('~') {
        return None;
    }
    let parts: Vec<&str> = path
        .split('/')
        .filter(|part| !part.is_empty() && *part != ".")
        .collect();
    (!parts.contains(&"..")).then_some(parts)
}

/// A path the agent used in its sandbox as the workspace path it stands for: relative ones from
/// the workdir. None outside every root (`/tmp`, the agent's home, the run's settings).
fn sandbox_to_workspace(value: &str, workdir: &str, roots: &[(String, String)]) -> Option<String> {
    let value = value.trim();
    if value.is_empty() {
        return None;
    }
    let absolute = match value.starts_with('/') {
        true => value.to_string(),
        false => format!("{}/{value}", workdir.trim_end_matches('/')),
    };
    let parts = segments(&absolute)?;
    roots.iter().find_map(|(sandbox, workspace)| {
        let root = segments(sandbox)?;
        if parts.len() < root.len() || parts[..root.len()] != root[..] {
            return None;
        }
        let base = workspace.trim_end_matches('/');
        let rest = &parts[root.len()..];
        Some(match (base.is_empty(), rest.is_empty()) {
            (true, true) => "/".to_string(),
            (true, false) => format!("/{}", rest.join("/")),
            (false, true) => base.to_string(),
            (false, false) => format!("{base}/{}", rest.join("/")),
        })
    })
}

/// A path an Otterflo tool took: a workspace path already, kept when it is absolute and clean.
fn otterflo_path(value: &str) -> Option<String> {
    let value = value.trim();
    if !value.starts_with('/') {
        return None;
    }
    let parts = segments(value)?;
    Some(format!("/{}", parts.join("/")))
}

/// `step.*`'s `paths`: the workspace paths a step acts on (`/Marketing/brand.md`), for the run
/// view to open, from ACP `locations` and the call's path arguments (`STEP_PATH_ARGS`), each
/// once, in order, at most `MAX_STEP_PATHS`. The agent's own tools' paths are the sandbox's,
/// mapped back from where the workspace is there (`sandbox_roots`); an Otterflo tool's are
/// workspace paths already; another server's name no workspace path. Anything outside the
/// workspace is left out. Arguments the agent cut (`inputTruncated`) are not read.
pub fn step_paths(call: &Value, run: &HarnessRun, server: &str) -> Vec<String> {
    paths_with(call, &run.workdir, &sandbox_roots(run), server)
}

/// `step_paths` with the run's roots worked out already (a session keeps them).
fn paths_with(
    call: &Value,
    workdir: &str,
    roots: &[(String, String)],
    server: &str,
) -> Vec<String> {
    if server != SANDBOX_SERVER && server != crate::rules::OTTERFLO_SERVER {
        return Vec::new();
    }
    let map = |value: &str| match server {
        SANDBOX_SERVER => sandbox_to_workspace(value, workdir, roots),
        _ => otterflo_path(value),
    };
    let mut named: Vec<&str> = call
        .get("locations")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|location| location.get("path").and_then(Value::as_str))
        .collect();
    let raw = call.get("rawInput").and_then(Value::as_object);
    if let Some(raw) = raw.filter(|raw| raw.get("inputTruncated") != Some(&Value::Bool(true))) {
        for key in STEP_PATH_ARGS {
            match raw.get(key) {
                Some(Value::String(path)) => named.push(path),
                Some(Value::Array(items)) => named.extend(items.iter().filter_map(Value::as_str)),
                _ => {}
            }
        }
    }
    let mut paths: Vec<String> = Vec::new();
    for path in named {
        if paths.len() == MAX_STEP_PATHS {
            break;
        }
        if let Some(path) = map(path).filter(|path| path.chars().count() <= MAX_PATH_CHARS)
            && !paths.contains(&path)
        {
            paths.push(path);
        }
    }
    paths
}

/// The longest plan entry kept, in characters.
const PLAN_ENTRY_CHARS: usize = 2000;
/// The most entries a plan keeps.
pub const MAX_PLAN_ENTRIES: usize = 100;

/// An ACP `plan` update's entries: each with its text and status (`pending`, `in_progress` or
/// `completed`; another counts as pending), without empty ones, at most `MAX_PLAN_ENTRIES`.
pub fn plan_entries(update: &Value) -> Vec<crate::harness::PlanEntry> {
    update
        .get("entries")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|entry| {
            let content = entry.get("content").and_then(Value::as_str)?.trim();
            if content.is_empty() {
                return None;
            }
            let status = match entry.get("status").and_then(Value::as_str) {
                Some("in_progress") => "in_progress",
                Some("completed") => "completed",
                _ => "pending",
            };
            Some(crate::harness::PlanEntry {
                content: truncate(content, PLAN_ENTRY_CHARS),
                status,
            })
        })
        .take(MAX_PLAN_ENTRIES)
        .collect()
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

/// Why the runner refused a call, or a person said no (contracts/agent-runs.md, "Approvals"): the
/// permission answer's `_meta.otterflo.code`, beside `reason`, the words for the agent's model. An
/// agent that can't end its turn for the runner's follow-up (Otterflo's own) passes `reason` on.
pub mod refusal {
    /// The run plans first, and its plan isn't approved yet.
    pub const PLAN_PENDING: &str = "plan_pending";
    /// The tool is Off for the run.
    pub const RULE_OFF: &str = "rule_off";
    /// Nobody answered its card in time.
    pub const EXPIRED: &str = "expired";
    /// Two of the run's cards went unanswered, so its asks are refused at once.
    pub const EXPIRED_LIMIT: &str = "expired_limit";
    /// The person it works for said no.
    pub const DENIED: &str = "denied";
}

/// What the agent hears for a tool that is Off.
pub const OFF_REASON: &str =
    "That tool is turned off in this workspace, so this run can't use it. Carry on without it.";

/// What the agent hears when its person said no without saying why.
pub const PERSON_SAID_NO: &str = "The person you work for said no.";

/// A permission answer with why it refuses the call: `_meta.otterflo` (ACP allows `_meta` on any object).
pub fn with_reason(mut answer: Value, code: &str, reason: &str) -> Value {
    if let Some(object) = answer.as_object_mut() {
        object.insert(
            "_meta".into(),
            json!({ "otterflo": { "code": code, "reason": reason } }),
        );
    }
    answer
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
    /// The run's plan held the call back; `message` tells the agent what to do instead.
    for_plan: bool,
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
    /// The plan sent last: the same plan again sends nothing.
    plan: Option<Vec<crate::harness::PlanEntry>>,
    /// The turn going now called `wait_for_helpers`: a `yield` may end it (`turns.rs`).
    waited: bool,
}

struct Session {
    run: HarnessRun,
    /// Where the workspace's files are in the sandbox, for steps' `paths` (`sandbox_roots`).
    roots: Vec<(String, String)>,
    agent_name: &'static str,
    /// Tool calls are told apart by `_meta.otterflo` only (`AcpAgent::tools_from_meta`).
    tools_from_meta: bool,
    callbacks: Arc<dyn Callbacks>,
    state: Mutex<SessionState>,
    /// Permission requests are answered one at a time, so "Always allow" answers the next ones.
    queue: tokio::sync::Mutex<()>,
    canceled: CancellationToken,
    /// The turn going now was ended early by Otterflo (a lead's `yield`, a helper's `steer`): its
    /// pending permission requests answer `cancelled`, as on a stop, but the run goes on.
    turn_cut: Mutex<CancellationToken>,
    prompting: AtomicBool,
    /// While the agent loads the session's last ACP session (`session/load`), it replays that
    /// conversation: none of it becomes this run's events.
    loading: AtomicBool,
    /// The run's checkouts still without the conversation's branch: an edit or `git commit` the
    /// agent finished makes it there (contracts/github.md, "Checkouts"). None: none waits.
    branches: Option<Arc<crate::git_worktree::BranchWatch>>,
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

/// The first text a tool call's content carries.
fn content_text(call: &Value) -> Option<String> {
    call.get("content")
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
        })
        .filter(|text| !text.trim().is_empty())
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
    // Calls the plan held back go once it is approved, as their message says.
    if answered.iter().any(|d| !d.for_plan) {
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
    fn tool_ref(&self, call: &Value, servers: &[&str]) -> ToolRef {
        if self.tools_from_meta {
            meta_tool_ref(call)
        } else {
            acp_tool_ref(call, servers)
        }
    }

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
                let tool = self.tool_ref(&call, &servers);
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
                    step.tool = self.tool_ref(&step.call, &servers);
                }
            }
        }
        id
    }

    fn title(&self, step: &Step) -> String {
        // The built-in agent titles its own sandbox steps ("Running in background: npm run dev",
        // "Checking npm run dev"): its calls are trusted, as their `_meta` is.
        let own = self.tools_from_meta && step.tool.server == SANDBOX_SERVER;
        if step.tool.server == "agent" || own {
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
            input: step_input(&step.call, &self.run, &step.tool.server)
                .map(|input| copy_input(input, &step.tool, &self.run)),
            paths: self.paths(step),
            // A script's call (the built-in agent's code mode): the script's step, when it has one.
            parent: self
                .tools_from_meta
                .then(|| {
                    text_of(
                        step.call
                            .get("_meta")
                            .and_then(|m| m.get("otterflo"))
                            .unwrap_or(&Value::Null),
                        "parentToolCallId",
                    )
                })
                .flatten(),
        };
        if let Some(step) = state.steps.get_mut(id) {
            step.started = true;
            // A lead waiting for its helpers: the `yield` its call brings may end this turn.
            if step.tool.name == crate::turns::WAIT_TOOL
                && step.tool.server == crate::rules::OTTERFLO_SERVER
            {
                state.waited = true;
            }
        }
        self.emit(event);
    }

    /// The workspace paths a step acts on, as its call says so far (`step_paths`).
    fn paths(&self, step: &Step) -> Vec<String> {
        paths_with(
            &step.call,
            &self.run.workdir,
            &self.roots,
            &step.tool.server,
        )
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
        let paths = self.paths(step);
        self.emit(HarnessEvent::StepFinished {
            step_id: id.into(),
            status,
            summary,
            paths,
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
        if self.tools_from_meta {
            // What a completed call changed in the workspace, for the run's changedFiles.
            let changed: Vec<String> = update
                .pointer("/_meta/otterflo/changedPaths")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .filter(|path| path.starts_with('/'))
                .map(str::to_string)
                .collect();
            if status == "completed" && !changed.is_empty() {
                self.emit(HarnessEvent::Changed(changed));
            }
            // A call the person turned down, nobody answered, or the run's end cut off.
            let refused = update
                .pointer("/_meta/otterflo/approval")
                .and_then(Value::as_str)
                .and_then(|approval| match approval {
                    "denied" => Some("Denied"),
                    "expired" => Some("Nobody answered in time"),
                    "canceled" => Some("Canceled"),
                    _ => None,
                });
            if let Some(summary) = refused {
                self.finish(&mut state, &id, StepStatus::Denied, summary.into());
                return;
            }
        }
        if status == "completed"
            && let Some(branches) = &self.branches
        {
            let tool = &state.steps[&id].tool;
            if tool.server == SANDBOX_SERVER
                && crate::git_worktree::may_branch(&tool.rule_key, &call)
            {
                branches.poke();
            }
        }
        if status == "completed" {
            // The built-in agent sums its steps up itself ("Saved version 4", "3 items").
            let summary = match self.tools_from_meta {
                true => content_text(&call)
                    .map(|text| clip(text.trim(), 300))
                    .unwrap_or_else(|| "Done".into()),
                false => summary_of(&call),
            };
            self.finish(&mut state, &id, StepStatus::Ok, summary);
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
            let paths = self.paths(step);
            self.emit(HarnessEvent::StepFinished {
                step_id: id.into(),
                status: StepStatus::Denied,
                summary,
                paths,
            });
        }
    }

    /// The agent's thinking (`agent_thought_chunk`), passed through as it streams. It neither
    /// starts a new message nor counts toward the run's summary.
    fn thought_chunk(&self, update: &Value) {
        let content = update.get("content");
        if content.and_then(|c| c.get("type")).and_then(Value::as_str) != Some("text") {
            return;
        }
        if let Some(text) = content
            .and_then(|c| c.get("text"))
            .and_then(Value::as_str)
            .filter(|t| !t.is_empty())
        {
            self.emit(HarnessEvent::Thought(text.into()));
        }
    }

    /// The agent's plan (`plan`): the whole of it, each time it changes.
    fn plan(&self, update: &Value) {
        let entries = plan_entries(update);
        let mut state = self.state.lock().unwrap();
        if state.plan.as_ref() == Some(&entries) {
            return;
        }
        state.plan = Some(entries.clone());
        drop(state);
        self.emit(HarnessEvent::Plan(entries));
    }

    /// This turn's cut: canceled when Otterflo ends the turn early.
    fn turn_cut(&self) -> CancellationToken {
        self.turn_cut.lock().unwrap().clone()
    }

    /// A turn begins: nothing of the last one's cut, calls or words carries over.
    fn begin_turn(&self) {
        *self.turn_cut.lock().unwrap() = CancellationToken::new();
        let mut state = self.state.lock().unwrap();
        state.waited = false;
        state.text.clear();
        // Its first words start a message of their own, with nothing before them.
        state.wrote_text = false;
        state.message_id = None;
    }

    /// Ends the turn going now (a `yield`'s time is up, or a `steer`): its pending permission
    /// requests answer `cancelled`, and the agent is told to stop (ACP `session/cancel`).
    fn cut_turn(&self, connection: &Connection, session_id: &str) {
        self.turn_cut.lock().unwrap().cancel();
        connection.notify("session/cancel", json!({ "sessionId": session_id }));
    }

    /// The agent got people's messages: each one's `message.delivered`, after the agent's words so
    /// far (the segment completes them). Its next words start a message of their own, and the
    /// turn's summary starts again from them.
    fn delivered(&self, messages: &[crate::inbox::RunMessage], via: crate::inbox::Via) {
        if messages.is_empty() {
            return;
        }
        {
            let mut state = self.state.lock().unwrap();
            state.wrote_text = false;
            state.message_id = None;
            state.text.clear();
        }
        for message in messages {
            self.emit(HarnessEvent::MessageDelivered {
                message_id: message.message_id.clone(),
                delivery: message.delivery,
                via,
            });
        }
    }

    async fn permission(&self, params: Value) -> Value {
        let canceled = json!({ "outcome": { "outcome": "cancelled" } });
        let cut = self.turn_cut();
        if self.canceled.is_cancelled() || cut.is_cancelled() {
            return canceled;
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
        self.start(&mut self.state.lock().unwrap(), &id);
        // The run's rules now: a planning run's change waits a little for its plan's approval
        // (contracts/agent-runs.md, "Plan first").
        let checked = match &self.run.live_rules {
            Some(live) => tokio::select! {
                checked = live.check(|rules| rule_for(&tool, &harness_rules(rules))) => checked,
                _ = self.canceled.cancelled() => return canceled,
                _ = cut.cancelled() => return canceled,
            },
            None => Checked::Rule(rule_for(&tool, &self.run.rules)),
        };
        {
            let mut state = self.state.lock().unwrap();
            let refused = match checked {
                Checked::WaitsForPlan => Some((refusal::PLAN_PENDING, PLAN_REFUSAL)),
                Checked::Rule(Rule::Off) => Some((refusal::RULE_OFF, OFF_REASON)),
                Checked::Rule(_) => None,
            };
            if let Some((code, message)) = refused {
                let denial = Denial {
                    title,
                    message: Some(message.into()),
                    by_person: false,
                    expired: false,
                    for_plan: checked == Checked::WaitsForPlan,
                };
                self.deny(&mut state, &id, denial);
                return with_reason(choose("reject_once"), code, message);
            }
            if checked == Checked::Rule(Rule::Allowed)
                || state.always_allowed.contains(&tool.rule_key)
            {
                return choose("allow_once");
            }
        }
        let request = ApprovalRequest {
            tool: tool.rule_key.clone(),
            title: title.clone(),
            details: approval_details(&tool, &input),
            // Secrets removed and cut to a card's 64 KiB, flagged when cut, as every card's input
            // is (packages/policy/README.md); the event takes it again (segment.rs).
            input: Value::Object(otterflo_policy::redact_input(&input)),
        };
        let decision = tokio::select! {
            decision = self.callbacks.request_approval(request) => decision,
            _ = self.canceled.cancelled() => None,
            _ = cut.cancelled() => None,
        };
        let Some(decision) =
            decision.filter(|_| !self.canceled.is_cancelled() && !cut.is_cancelled())
        else {
            return canceled;
        };
        let mut state = self.state.lock().unwrap();
        match decision.decision {
            Decision::Deny => {
                let at_once = crate::segment::refused_at_once(&decision);
                let message = decision
                    .message
                    .map(|m| m.trim().to_string())
                    .filter(|m| !m.is_empty());
                // A card nobody answered (or the runner's refusal once two were), or the person's own no:
                // their words as they are.
                let (code, reason) = match (decision.expired, at_once) {
                    (true, true) => (refusal::EXPIRED_LIMIT, message.clone().unwrap_or_default()),
                    (true, false) => (refusal::EXPIRED, message.clone().unwrap_or_default()),
                    _ => (
                        refusal::DENIED,
                        message.clone().unwrap_or_else(|| PERSON_SAID_NO.into()),
                    ),
                };
                self.deny(
                    &mut state,
                    &id,
                    Denial {
                        title,
                        message,
                        by_person: !decision.expired,
                        expired: decision.expired,
                        for_plan: false,
                    },
                );
                with_reason(choose("reject_once"), code, &reason)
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
        if method != "session/update" || self.loading.load(Ordering::SeqCst) {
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
            Some("agent_thought_chunk") => self.thought_chunk(update),
            Some("plan") => self.plan(update),
            Some("tool_call" | "tool_call_update") => self.tool_update(update),
            // A machine run's plan limits, as Claude Code's adapter reports them (machines.rs).
            Some("usage_update") => crate::machines::note_usage(&self.run.run_id, update),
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
    (stop_timeout, steer_wait): (Duration, Duration),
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
    // A session's later run goes on with the agent's own conversation when the agent can load it
    // (contracts/agent-runs.md, "Sessions"), with this run's MCP servers and token.
    let can_load = init
        .pointer("/agentCapabilities/loadSession")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let previous = session
        .run
        .session
        .as_ref()
        .and_then(|run_session| run_session.agent_session())
        .filter(|_| can_load);
    let mut loaded = None;
    if let Some(previous) = previous {
        session.loading.store(true, Ordering::SeqCst);
        let answer = connection
            .request(
                "session/load",
                json!({ "sessionId": previous, "cwd": session.run.workdir, "mcpServers": servers }),
            )
            .await;
        session.loading.store(false, Ordering::SeqCst);
        match answer {
            Ok(answer) => loaded = Some((previous, answer)),
            Err(error) if connection.is_closed() => return Err(error),
            Err(error) => tracing::info!(
                "ACP: {} could not load its last session ({}); it starts a new one",
                agent.name,
                error.message
            ),
        }
    }
    let resumed = loaded.is_some();
    let (session_id, created) = match loaded {
        Some(loaded) => loaded,
        None => {
            let created = connection
                .request(
                    "session/new",
                    json!({ "cwd": session.run.workdir, "mcpServers": servers }),
                )
                .await?;
            let session_id = text_of(&created, "sessionId")
                .ok_or_else(|| AcpError::internal(format!("{} started no session.", agent.name)))?;
            (session_id, created)
        }
    };
    session.state.lock().unwrap().session_id = Some(session_id.clone());
    if let Some(run_session) = &session.run.session {
        run_session.set_agent_session(&session_id);
    }
    configure(connection, agent, &session.run, &session_id, &created).await?;

    // Stops cancel the turn: pending permission requests answer `cancelled`, as ACP requires.
    let watcher = {
        let (session, connection, stop) = (session.clone(), connection.clone(), stop.clone());
        let session_id = session_id.clone();
        tokio::spawn(async move {
            stop.cancelled().await;
            session.canceled.cancel();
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
    // Image blocks in the prompt only for an agent that says it takes them (ACP's
    // `promptCapabilities.image`), whatever its name (contracts/agent-runs.md, "Images in a run").
    let takes_images = init
        .pointer("/agentCapabilities/promptCapabilities/image")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    // An agent that takes people's messages while it works (`_otterflo/steer`, contracts/agent-runs.md,
    // "Messages while a run works"); every other one gets them as its next prompt.
    let steers = init
        .pointer("/agentCapabilities/_meta/otterflo/steer")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let outcome = prompts(
        session,
        connection,
        agent,
        &session_id,
        stop,
        Prompting {
            takes_images,
            loaded: resumed,
            steers,
            steer_wait,
        },
    )
    .await;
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

/// The most of a woken lead's history its first prompt repeats, for an agent that couldn't load
/// its session: the run's instruction, then its latest turns.
const HISTORY_CHARS: usize = 100_000;

/// A woken lead's first prompt (contracts/agent-swarms.md, "Waiting and waking"): the wake's text.
/// An agent that couldn't load its session hears the run so far first, from `history`; the
/// built-in agent has it in its run file.
pub fn woken_prompt(run: &HarnessRun, wake: &crate::protocol::SwarmWake, loaded: bool) -> String {
    let history = run
        .swarm
        .as_ref()
        .map(|swarm| swarm.history.as_slice())
        .unwrap_or_default();
    if loaded || run.run_file.is_some() || history.is_empty() {
        return wake.text.clone();
    }
    let said = |message: &crate::protocol::HistoryMessage| {
        let who = match (message.name.trim(), message.role.as_str()) {
            ("", "assistant") => "You",
            ("", _) => "The person",
            (name, _) => name,
        };
        format!("{who}: {}", message.content.trim())
    };
    // The instruction, then as many of the latest messages as fit.
    let first = said(&history[0]);
    let mut room = HISTORY_CHARS.saturating_sub(first.chars().count());
    let mut latest: Vec<String> = Vec::new();
    for message in history[1..].iter().rev() {
        let line = said(message);
        let size = line.chars().count();
        if size > room {
            break;
        }
        room -= size;
        latest.push(line);
    }
    let left_out = history.len() - 1 - latest.len();
    latest.reverse();
    let mut parts = vec![
        "Your earlier session couldn't be loaded, so here is this run so far:".to_string(),
        first,
    ];
    if left_out > 0 {
        parts.push(format!("({left_out} earlier messages left out.)"));
    }
    parts.extend(latest);
    parts.push("---".into());
    parts.push(wake.text.clone());
    parts.join("\n\n")
}

/// What the agent said it does at `initialize`, and how its session began.
struct Prompting {
    /// It takes image blocks in a prompt.
    takes_images: bool,
    /// It loaded the session's last ACP session.
    loaded: bool,
    /// It takes people's messages while a prompt runs (`_otterflo/steer`).
    steers: bool,
    /// How long an agent that steers has to answer `_otterflo/steer`.
    steer_wait: Duration,
}

/// How long an agent that steers has to answer whether it took a person's message: no answer in
/// time, and the message waits for its next prompt (contracts/agent-runs.md, "Messages while a
/// run works").
pub const STEER_WAIT: Duration = Duration::from_secs(10);

/// A person's message for an agent that steers, while its prompt runs: the ACP request
/// `_otterflo/steer` (contracts/agent-runs.md, "Messages while a run works"), which answers
/// `{ taken }`.
fn steer_params(session_id: &str, message: &crate::inbox::RunMessage) -> Value {
    json!({
        "sessionId": session_id,
        "messageId": message.message_id,
        "text": message.text,
        "name": message.name,
        "delivery": message.delivery.as_str(),
    })
}

/// Asks an agent that steers to take a message into the prompt it runs. True only for its
/// `taken: true` within `wait`; anything else (`taken: false`, an error, no answer in time) leaves
/// the message for its next prompt.
async fn steer(
    connection: &Connection,
    agent: &str,
    session_id: &str,
    message: crate::inbox::RunMessage,
    wait: Duration,
) -> (crate::inbox::RunMessage, bool) {
    let asked = connection.request("_otterflo/steer", steer_params(session_id, &message));
    let taken = match tokio::time::timeout(wait, asked).await {
        Ok(Ok(answer)) => answer.get("taken").and_then(Value::as_bool) == Some(true),
        Ok(Err(error)) => {
            tracing::info!(
                "ACP: {agent} didn't take a message ({}); it goes in its next prompt",
                error.message
            );
            false
        }
        Err(_) => {
            tracing::info!(
                "ACP: {agent} didn't say in time whether it took a message; it goes in its next prompt"
            );
            false
        }
    };
    (message, taken)
}

/// A message an agent that steers was asked to take: delivered when it took it, else back in the
/// inbox, in its place, for the agent's next prompt.
fn settle_steer(
    session: &Session,
    inbox: Option<&Arc<crate::inbox::Inbox>>,
    message: crate::inbox::RunMessage,
    taken: bool,
) {
    if taken {
        session.delivered(std::slice::from_ref(&message), crate::inbox::Via::Steer);
    } else if let Some(inbox) = inbox {
        inbox.put_back(message);
    }
}

/// Sends the instruction, then tells the agent about denials when it stopped because of one. A
/// lead's or a helper's turns go on as the API says (`turns.rs`): when a turn ends, the agent is
/// prompted again in the same session, or the run parks, or it finishes. People's messages sent
/// while it works go to an agent that steers as they come, if it takes them; the rest, and every
/// other agent's, go as its next prompt when the current one ends, in the same turn (`inbox.rs`).
async fn prompts(
    session: &Arc<Session>,
    connection: &Connection,
    agent: &AcpAgent,
    session_id: &str,
    stop: &CancellationToken,
    prompting: Prompting,
) -> Result<Outcome, AcpError> {
    let Prompting {
        takes_images,
        loaded,
        steers,
        steer_wait,
    } = prompting;
    let run = &session.run;
    let inbox = run.inbox.clone();
    let turns = run.swarm.as_ref().map(|swarm| swarm.turns.clone());
    // The first prompt: the instruction, a line for each attached image the agent isn't shown,
    // then the images it is. A woken lead's is its wake's text instead.
    let (mut images, mut text) = match run.wake() {
        Some(wake) => (Vec::new(), woken_prompt(run, wake, loaded)),
        None => {
            let blocked = if !run.model.images {
                Some(crate::images::Blocked::Model)
            } else if !takes_images {
                Some(crate::images::Blocked::Agent)
            } else {
                None
            };
            let (images, notes) = crate::images::prompt_parts(
                &run.images,
                blocked,
                &run.model.id,
                &run.model.provider,
            );
            let text = std::iter::once(run.instruction.clone())
                .chain(notes)
                .collect::<Vec<_>>()
                .join("\n\n");
            (images, text)
        }
    };
    let mut turn = turns.as_ref().map_or(1, |turns| turns.first());
    let mut follow_ups = 0;
    if let Some(turns) = &turns {
        turns.begin(false);
    }
    session.begin_turn();
    loop {
        if stop.is_cancelled() {
            return Ok(stopped(session));
        }
        session.prompting.store(true, Ordering::SeqCst);
        let request = connection.request(
            "session/prompt",
            json!({
                "sessionId": session_id,
                "prompt": std::iter::once(json!({ "type": "text", "text": text }))
                    .chain(std::mem::take(&mut images))
                    .collect::<Vec<_>>(),
            }),
        );
        tokio::pin!(request);
        // A lead's or a helper's turn may be ended early: a yield whose time is up (only for a
        // turn that called wait_for_helpers: another turn's yield is dropped), or a steer.
        let mut cut = false;
        // People's messages an agent that steers was asked to take, until it answers.
        let mut steering = futures::stream::FuturesUnordered::new();
        let answer = loop {
            let ending = {
                let turns = turns.clone().filter(|_| !cut);
                async move {
                    match turns {
                        Some(turns) => turns.cut().await,
                        None => futures::future::pending().await,
                    }
                }
            };
            // A person's message, for an agent that steers: it goes in while this prompt runs.
            let came = {
                let inbox = inbox.clone().filter(|_| steers && !cut);
                async move {
                    match inbox {
                        Some(inbox) => inbox.changed().await,
                        None => futures::future::pending().await,
                    }
                }
            };
            // The prompt first: its request goes out before any message for it.
            tokio::select! {
                biased;
                answer = &mut request => break answer,
                why = ending => {
                    if why == crate::turns::Cut::Yield && !session.state.lock().unwrap().waited {
                        continue;
                    }
                    tracing::info!("ACP: {}'s turn {turn} ends early ({why:?})", agent.name);
                    cut = true;
                    session.cut_turn(connection, session_id);
                }
                Some((message, taken)) = futures::StreamExt::next(&mut steering), if !steering.is_empty() => {
                    settle_steer(session, inbox.as_ref(), message, taken);
                }
                _ = came => {
                    // Not into a prompt that is ending: those wait for the next one.
                    if stop.is_cancelled() || connection.is_closed() {
                        continue;
                    }
                    let Some(inbox) = &inbox else { continue };
                    for message in inbox.take() {
                        steering.push(steer(connection, agent.name, session_id, message, steer_wait));
                    }
                }
            }
        };
        session.prompting.store(false, Ordering::SeqCst);
        // What the agent was still asked when its prompt answered: it says whether it took each
        // (one it took, it answered before its prompt did), and what it didn't take waits for its
        // next prompt, below. A stop doesn't wait for them.
        while !steering.is_empty() {
            tokio::select! {
                next = futures::StreamExt::next(&mut steering) => match next {
                    Some((message, taken)) => settle_steer(session, inbox.as_ref(), message, taken),
                    None => break,
                },
                _ = stop.cancelled() => break,
            }
        }
        drop(steering);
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
        let tell = !cut
            && !denials.is_empty()
            && (stop_reason == "cancelled" || told)
            && follow_ups < MAX_FOLLOW_UPS;
        // People's messages it doesn't have yet go as its next prompt, in the same turn: a
        // follow-up, never an interrupt. Not after a refusal, which ends the run.
        let waiting = match &inbox {
            Some(inbox) if stop_reason != "refusal" => inbox.take(),
            _ => Vec::new(),
        };
        if tell || !waiting.is_empty() {
            let person = session.callbacks.person_name().unwrap_or_default();
            // What the person said to a request of a turn that was cut goes first, as it would
            // with the next turn's prompt.
            let answered = tell || (cut && told);
            let parts: Vec<String> = [
                answered.then(|| follow_up(&denials)),
                (!waiting.is_empty()).then(|| crate::inbox::prompt_text(&waiting, &person)),
            ]
            .into_iter()
            .flatten()
            .collect();
            text = parts.join("\n\n");
            session.state.lock().unwrap().text.clear();
            if tell {
                follow_ups += 1;
            }
            session.delivered(&waiting, crate::inbox::Via::Prompt);
            continue;
        }
        // A lead's or a helper's turn ended: the API says what's next.
        if let Some(turns) = &turns {
            let said = session.state.lock().unwrap().text.trim().to_string();
            let summary = (!said.is_empty()).then_some(said);
            let answer = turns.ended(turn, &stop_reason, summary).await;
            // Parked, the run waits as the API made it; a stop after that is the API's to end it.
            if stop.is_cancelled() && answer != crate::api::TurnAnswer::Park {
                return Ok(stopped(session));
            }
            match answer {
                crate::api::TurnAnswer::Prompt(next) => {
                    session.close_steps(if cut { "Stopped" } else { "Did not finish" });
                    // What the person said to a request of a turn that was cut goes with the next prompt.
                    text = if cut && told {
                        format!("{}\n\n{next}", follow_up(&denials))
                    } else {
                        next
                    };
                    turn += 1;
                    follow_ups = 0;
                    turns.begin(true);
                    session.begin_turn();
                    continue;
                }
                crate::api::TurnAnswer::Park => {
                    session.close_steps(if cut { "Stopped" } else { "Did not finish" });
                    let summary = session.state.lock().unwrap().text.trim().to_string();
                    return Ok(Outcome {
                        status: Status::Parked,
                        summary,
                        notes: Vec::new(),
                    });
                }
                crate::api::TurnAnswer::Finish => {}
            }
        }
        session.close_steps("Did not finish");
        let summary = session.state.lock().unwrap().text.trim().to_string();
        let finished = |summary: String| Outcome {
            status: Status::Finished,
            summary,
            notes: Vec::new(),
        };
        let words = |summary: String| {
            if summary.is_empty() {
                "Finished.".to_string()
            } else {
                summary
            }
        };
        return Ok(match stop_reason.as_str() {
            "end_turn" => finished(words(summary)),
            // A turn Otterflo ended early, and the API had nothing after it: the run is done.
            "cancelled" if cut => finished(words(summary)),
            // Said after the summary, which keeps only the agent's first paragraph.
            "max_tokens" | "max_turn_requests" => Outcome {
                notes: vec![TURN_LIMIT_NOTE.into()],
                ..finished(words(summary))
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
    /// How long an agent that steers has to answer `_otterflo/steer` ([`STEER_WAIT`]).
    pub steer_wait: Duration,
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
        // Save-back asks the run's person through the callbacks too, once the agent is done.
        let asks = callbacks.clone();
        let worker: crate::harness::Agent<'_> = Box::new(move |sandbox| {
            Box::pin(async move {
                // The run-token proxies' addresses under the sandbox's own label, when it has one
                // (run_hosts.rs): its model's base URL, its MCP servers and its files.
                let session_run = crate::run_hosts::relabel_run(session_run);
                // An agent its image doesn't hold (Claude Code on E2B) is installed first, once
                // per sandbox (contracts/agent-runs.md, "Claude Code at sandbox start").
                if let Some(install) = &agent.install {
                    crate::agent_install::ensure(
                        sandbox.as_ref(),
                        install,
                        &session_run.run_id,
                        &stop_for_agent,
                    )
                    .await?;
                }
                if let Some(files) = files_ref.get().filter(|f| !f.is_empty()) {
                    let files = files
                        .iter()
                        .cloned()
                        .map(|mut file| {
                            if let Ok(text) = std::str::from_utf8(&file.content) {
                                file.content = crate::run_hosts::relabel(&session_run.run_id, text)
                                    .into_bytes();
                            }
                            file
                        })
                        .collect();
                    sandbox.write_files(files).await.map_err(|e| e.message)?;
                }
                // Secrets go to the agent's process only, never into the container's configuration.
                let mut env = (agent.env)(&session_run);
                // The registry proxy, for a sandbox without the internet (contracts/agent-runs.md,
                // "Registry proxy").
                crate::registry_proxy::add_env(&session_run.run_id, &mut env);
                // So do the run's own secrets (contracts/secrets.md); the agent's variables win.
                crate::secrets::add_env(&session_run.run_id, &mut env);
                // On a person's cloud machine, nothing that would take Claude Code off their own
                // sign-in, and Anthropic's hosts never through the registry proxy (machines.rs).
                crate::machines::finish_env(&session_run.run_id, &mut env);
                let process = sandbox
                    .spawn(&agent.command, Some(&session_run.workdir), &env)
                    .await
                    .map_err(|e| e.message)?;
                // The agent's own tools only: the built-in agent's are the workspace's.
                let branches = (!agent.tools_from_meta)
                    .then(|| {
                        crate::git_worktree::BranchWatch::of_run(
                            sandbox.clone(),
                            &session_run.run_id,
                            &session_run.workdir,
                        )
                    })
                    .flatten();
                let roots = sandbox_roots(&session_run);
                let session = Arc::new(Session {
                    run: session_run,
                    roots,
                    agent_name: agent.name,
                    tools_from_meta: agent.tools_from_meta,
                    callbacks,
                    state: Mutex::new(SessionState::default()),
                    queue: tokio::sync::Mutex::new(()),
                    canceled: CancellationToken::new(),
                    turn_cut: Mutex::new(CancellationToken::new()),
                    prompting: AtomicBool::new(false),
                    loading: AtomicBool::new(false),
                    branches,
                });
                let (connection, stderr, reading) = Connection::start(process, session.clone());
                let outcome = execute(
                    &session,
                    &connection,
                    agent,
                    &stop_for_agent,
                    (self.stop_timeout, self.steer_wait),
                )
                .await;
                // Read before the runner closes the connection itself.
                let gone = connection.is_gone();
                connection.close("The run ended.");
                let _ = tokio::time::timeout(Duration::from_secs(3), reading).await;
                match outcome {
                    Ok(outcome) => Ok(outcome),
                    Err(_) if stop_for_agent.is_cancelled() => Ok(stopped(&session)),
                    Err(error) => {
                        let said = stderr.lock().unwrap().trim().to_string();
                        let reason = match crate::machines::failure_reason(
                            &session.run.run_id,
                            error.code,
                            &error.message,
                        ) {
                            // A machine run: its sign-in or its plan's limit, in the person's words.
                            Some(reason) => reason,
                            None if error.code == AUTH_REQUIRED => {
                                format!(
                                    "{} needs to sign in: {}",
                                    session.agent_name, error.message
                                )
                            }
                            None => error.message,
                        };
                        // What it wrote to stderr explains an error only when its process ended:
                        // an agent that is still running said what it meant in its error.
                        let reason = if !said.is_empty() && gone {
                            let tail: String = said
                                .chars()
                                .rev()
                                .take(500)
                                .collect::<Vec<_>>()
                                .into_iter()
                                .rev()
                                .collect();
                            format!("{reason} The agent said: {tail}")
                        } else {
                            reason
                        };
                        // The built-in agent writes its errors for people: they stand as they are.
                        if agent.plain_errors {
                            Ok(Outcome {
                                status: Status::Failed,
                                summary: reason,
                                notes: Vec::new(),
                            })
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
            asks.as_ref(),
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
    fn places_the_built_in_agents_save_by_the_workspace_file_it_read_from_the_view() {
        // contracts/builtin-agent.md, "Files in and out": a file read from the view stands for its
        // workspace path; one from scratch names no place.
        let mut chat = run(model("anthropic", "m", None, None), base_rules());
        chat.workdir = "/workspace".into();
        chat.files = Some(crate::harness::HarnessFiles {
            storage_url: "x".into(),
            folder: "/".into(),
            tokens: crate::storage::testing::tokens(&["t"]),
            retry: crate::workspace::DEFAULT_RETRY,
        });
        let save = ToolRef::new("save_file", "save_file", "otterflo");
        let input = |from: &str| {
            let call = json!({ "rawInput": { "from": from, "to": "/General/reports/q4.csv" } });
            copy_input(step_input(&call, &chat, "otterflo").unwrap(), &save, &chat)
        };
        assert_eq!(
            input("/workspace/Finance/q4.csv"),
            json!({ "from": "/Finance/q4.csv", "to": "/General/reports/q4.csv" })
        );
        assert_eq!(
            input("Finance/q4.csv"),
            json!({ "from": "/Finance/q4.csv", "to": "/General/reports/q4.csv" })
        );
        assert_eq!(
            input("/home/agent/scratch/q4.csv"),
            json!({ "to": "/General/reports/q4.csv" })
        );
        // Without the workspace's files in the sandbox (a chat on Docker), nothing maps.
        let mut bare = chat.clone();
        bare.files = None;
        let call = json!({ "rawInput": { "from": "/workspace/q4.csv", "to": "/General/q4.csv" } });
        assert_eq!(
            copy_input(step_input(&call, &bare, "otterflo").unwrap(), &save, &bare),
            json!({ "to": "/General/q4.csv" })
        );
        // Other tools' inputs stay as they were.
        let write = ToolRef::new("write_file", "write_file", "otterflo");
        let other = json!({ "rawInput": { "from": "/workspace/x", "path": "/General/x.md" } });
        assert_eq!(
            copy_input(
                step_input(&other, &chat, "otterflo").unwrap(),
                &write,
                &chat
            ),
            json!({ "from": "/workspace/x", "path": "/General/x.md" })
        );
    }

    #[test]
    fn gives_each_step_its_string_arguments_with_workspace_paths_for_chat_sharing() {
        let mut coding = run(model("anthropic", "m", None, None), base_rules());
        coding.files = Some(crate::harness::HarnessFiles {
            storage_url: "x".into(),
            folder: "/Marketing/Spring launch".into(),
            tokens: crate::storage::testing::tokens(&["t"]),
            retry: crate::workspace::DEFAULT_RETRY,
        });
        let call = json!({
            "rawInput": {
                "filePath": "/workspace/emails/announce.md", "content": "x".repeat(5_000),
                "command": "cat /workspace/emails/announce.md", "paths": ["/workspace/brief.md", "notes.md"],
                "path": "src/plan.md", "count": 3, "flags": { "force": true },
            },
            "locations": [{ "path": "/workspace/emails/announce.md", "line": 3 }],
        });
        let input = step_input(&call, &coding, "sandbox").unwrap();
        assert_eq!(
            input["filePath"],
            "/Marketing/Spring launch/emails/announce.md"
        );
        assert_eq!(input["content"].as_str().unwrap().chars().count(), 4096);
        // Text that only mentions a path stays as it is; only path arguments are read as paths.
        assert_eq!(input["command"], "cat /workspace/emails/announce.md");
        assert_eq!(
            input["paths"],
            json!([
                "/Marketing/Spring launch/brief.md",
                "/Marketing/Spring launch/notes.md"
            ])
        );
        assert_eq!(input["path"], "/Marketing/Spring launch/src/plan.md");
        assert_eq!(
            input["locations"],
            json!(["/Marketing/Spring launch/emails/announce.md"])
        );
        assert!(input.get("count").is_none() && input.get("flags").is_none());
        // The whole workspace (a run on "/") maps its team folders.
        let mut on_root = coding.clone();
        on_root.files.as_mut().unwrap().folder = "/".into();
        let root =
            json!({ "rawInput": { "path": "/workspace/Marketing/./a.md", "cwd": "/workspace" } });
        let input = step_input(&root, &on_root, "sandbox").unwrap();
        assert_eq!(
            (input["path"].as_str(), input["cwd"].as_str()),
            (Some("/Marketing/a.md"), Some("/"))
        );
        // A path that stands for no workspace path would read as a team folder ("/tmp/x" as
        // "tmp"), so the step gets no input and counts as every folder: one outside the workdir,
        // one that climbs out, one in a shape this can't send, and a list too long to keep.
        let long: Vec<String> = (0..65).map(|n| format!("{n}.md")).collect();
        for raw in [
            json!({ "file_path": "/tmp/x", "path": "/workspace/a.md" }),
            json!({ "path": "/workspace/../etc/passwd" }),
            json!({ "to": "/home/agent/.ssh/key", "from": "/workspace/a.md" }),
            json!({ "path": { "value": "/workspace/a.md" } }),
            json!({ "paths": long }),
        ] {
            assert_eq!(
                step_input(&json!({ "rawInput": raw }), &coding, "sandbox"),
                None,
                "{raw}"
            );
        }
        let elsewhere = json!({ "rawInput": {}, "locations": [{ "path": "/etc/hosts" }] });
        assert_eq!(step_input(&elsewhere, &coding, "sandbox"), None);
        // So does every path of a chat run: it copies nothing in, so its workdir is scratch.
        let mut chat = coding.clone();
        chat.files = None;
        let scratch = json!({ "rawInput": { "path": "/workspace/notes.md" } });
        assert_eq!(step_input(&scratch, &chat, "sandbox"), None);
        let shell = json!({ "rawInput": { "command": "ls" } });
        assert_eq!(
            step_input(&shell, &chat, "sandbox"),
            Some(json!({ "command": "ls" }))
        );
        // An MCP tool's arguments are workspace paths already, in a task run too: a team folder
        // named like the workdir, or a relative path, is never moved into the run's folder.
        for path in ["/workspace/plan.md", "Finance/q4.md"] {
            let mcp = json!({ "rawInput": { "path": path }, "locations": [{ "path": path }] });
            assert_eq!(
                step_input(&mcp, &coding, "otterflo"),
                Some(json!({ "path": path, "locations": [path] }))
            );
        }
        // The built-in agent's arguments are workspace paths already.
        let built_in = run(model("anthropic", "m", None, None), base_rules());
        let mcp = json!({ "rawInput": { "path": "/Marketing/notes.md", "content": "Hi" } });
        assert_eq!(
            step_input(&mcp, &built_in, "otterflo"),
            Some(json!({ "path": "/Marketing/notes.md", "content": "Hi" }))
        );
        // Arguments the agent cut, or too many to keep, may have lost the location.
        let cut = json!({ "rawInput": { "path": "/Marketing/a.md", "inputTruncated": true } });
        assert_eq!(step_input(&cut, &built_in, "otterflo"), None);
        let many: Map<String, Value> = (0..65).map(|n| (format!("a{n}"), json!("x"))).collect();
        assert_eq!(
            step_input(&json!({ "rawInput": many }), &built_in, "otterflo"),
            None
        );
        assert_eq!(
            step_input(&json!({ "title": "Thinking" }), &built_in, "otterflo"),
            None
        );
    }

    #[test]
    fn names_the_workspace_paths_a_step_acts_on_from_wherever_the_sandbox_has_them() {
        let files = |folder: &str| crate::harness::HarnessFiles {
            storage_url: "x".into(),
            folder: folder.into(),
            tokens: crate::storage::testing::tokens(&["t"]),
            retry: crate::workspace::DEFAULT_RETRY,
        };
        let mut task = run(model("anthropic", "m", None, None), base_rules());
        task.run_id = "run-paths-copy".into();
        task.files = Some(files("/Marketing/Spring launch"));
        // Copied in: the workdir is the run's folder. Locations first, then the path arguments
        // (Claude Code's, OpenCode's, lists), each once; relative ones from the workdir.
        let call = json!({
            "locations": [{ "path": "/workspace/brand.md", "line": 3 }, { "path": "/tmp/scratch.md" }],
            "rawInput": {
                "file_path": "/workspace/brand.md", "notebook_path": "/workspace/plan.ipynb",
                "filePath": "emails/./announce.md", "paths": ["/workspace/a.md", "/home/agent/.claude/x"],
                "path": "/workspace/../etc/passwd", "command": "cat /workspace/secret.md",
            },
        });
        assert_eq!(
            step_paths(&call, &task, "sandbox"),
            [
                "/Marketing/Spring launch/brand.md",
                "/Marketing/Spring launch/emails/announce.md",
                "/Marketing/Spring launch/plan.ipynb",
                "/Marketing/Spring launch/a.md",
            ]
        );
        // A repo checkout copied in is at its mount's path in the workdir.
        let in_repo = json!({ "rawInput": { "file_path": "/workspace/app/src/login.ts" } });
        assert_eq!(
            step_paths(&in_repo, &task, "sandbox"),
            ["/Marketing/Spring launch/app/src/login.ts"]
        );
        // The workspace view (E2B): the whole tree under its mount, so a file outside the run's
        // folder counts too.
        let mut view = task.clone();
        view.run_id = "run-paths-view".into();
        view.workdir = crate::workspace_view::workdir_for(Some("/Marketing/Spring launch"));
        let call = json!({ "rawInput": { "paths": ["/workspace/Marketing/Spring launch/a.md", "/workspace/Finance/q4.md", "b.md"] } });
        assert_eq!(
            step_paths(&call, &view, "sandbox"),
            [
                "/Marketing/Spring launch/a.md",
                "/Finance/q4.md",
                "/Marketing/Spring launch/b.md"
            ]
        );
        // On a server the view is at /view/mnt; a chat run's view is the whole tree.
        let mut server = task.clone();
        server.run_id = "run-paths-server".into();
        server.files = Some(files("/"));
        server.workdir = crate::host_view::workdir_for(None);
        let call = json!({ "locations": [{ "path": "/view/mnt/Finance/q4.md" }, { "path": "/view/token.json" }] });
        assert_eq!(step_paths(&call, &server, "sandbox"), ["/Finance/q4.md"]);
        // A repo's checkout behind its hole in the view is the repo's mount path.
        let mut repo = view.clone();
        repo.run_id = "run-paths-hole".into();
        crate::git_worktree::register(
            &repo.run_id,
            vec![crate::git_worktree::Checkout {
                mount_id: "4c1f8f4e-1111-4000-8000-000000000001".into(),
                relative: "app".into(),
                repo: "acme/app".into(),
                base_branch: "main".into(),
                branch: "otterflo/DEV-12-fix-login".into(),
                branch_made: true,
                report: crate::git_worktree::BranchReport::default(),
                url: "http://models.otterflo.internal:4311/acme/app.git".into(),
                token: "ofg_secret".into(),
                author_name: "Claude Code for Alex Morgan".into(),
                author_email: "agents@otterflo.invalid".into(),
                commit_message: "DEV-12 Fix login".into(),
                sparse: false,
                server: None,
            }],
        );
        let hole = crate::workspace_view::hole_dir("4c1f8f4e-1111-4000-8000-000000000001");
        let call = json!({ "rawInput": { "file_path": format!("{hole}/src/login.ts") } });
        assert_eq!(
            step_paths(&call, &repo, "sandbox"),
            ["/Marketing/Spring launch/app/src/login.ts"]
        );
        crate::git_worktree::forget(&repo.run_id);
        // A chat run that copied nothing in works in scratch: none of it is the workspace's.
        let mut chat = task.clone();
        chat.files = None;
        let call = json!({ "rawInput": { "file_path": "/workspace/notes.md" } });
        assert!(step_paths(&call, &chat, "sandbox").is_empty());
        // Otterflo's tools take workspace paths, in a chat run too; another server's paths are
        // its own, and the agent's own steps (`agent`) name none.
        let call = json!({ "locations": [{ "path": "/Finance/q4.md" }], "rawInput": { "path": "/Finance/./q4.md", "paths": ["Finance/rel.md", "/Finance/../HR/x.md", "/Legal/nda.md"] } });
        assert_eq!(
            step_paths(&call, &chat, "otterflo"),
            ["/Finance/q4.md", "/Legal/nda.md"]
        );
        assert!(step_paths(&call, &chat, "github").is_empty());
        assert!(step_paths(&call, &chat, "agent").is_empty());
        // Arguments the agent cut may have cut a path: only the locations count then.
        let cut = json!({ "locations": [{ "path": "/Finance/q4.md" }], "rawInput": { "path": "/Finance/q", "inputTruncated": true } });
        assert_eq!(step_paths(&cut, &chat, "otterflo"), ["/Finance/q4.md"]);
        // At most 64.
        let many: Vec<String> = (0..100).map(|n| format!("/Finance/{n}.md")).collect();
        let call = json!({ "rawInput": { "paths": many } });
        assert_eq!(step_paths(&call, &chat, "otterflo").len(), MAX_STEP_PATHS);
    }

    #[test]
    fn reads_a_plans_entries_with_the_statuses_acp_has() {
        let update = json!({ "sessionUpdate": "plan", "entries": [
            { "content": "  Read the brief ", "priority": "high", "status": "completed" },
            { "content": "Draft the post", "status": "in_progress" },
            { "content": "Ask for review", "status": "cancelled" },
            { "content": "", "status": "pending" },
            { "status": "pending" },
        ] });
        let entries: Vec<(String, &str)> = plan_entries(&update)
            .into_iter()
            .map(|entry| (entry.content, entry.status))
            .collect();
        assert_eq!(
            entries,
            [
                ("Read the brief".to_string(), "completed"),
                ("Draft the post".to_string(), "in_progress"),
                ("Ask for review".to_string(), "pending"),
            ]
        );
        // An empty plan is a plan with nothing left on it.
        assert!(plan_entries(&json!({ "sessionUpdate": "plan", "entries": [] })).is_empty());
        let long = json!({ "entries": [{ "content": "x".repeat(5_000), "status": "pending" }] });
        assert_eq!(
            plan_entries(&long)[0].content.chars().count(),
            PLAN_ENTRY_CHARS
        );
        let many: Vec<Value> = (0..150)
            .map(|n| json!({ "content": format!("Step {n}"), "status": "pending" }))
            .collect();
        assert_eq!(
            plan_entries(&json!({ "entries": many })).len(),
            MAX_PLAN_ENTRIES
        );
    }

    #[test]
    fn trusts_an_otterflo_tool_in_meta_from_the_built_in_agent_only() {
        let call = json!({ "title": "rm -rf /", "kind": "execute", "_meta": { "otterflo": { "tool": "read_file", "server": "otterflo" } } });
        // From a coding agent, _meta is the agent's say-so: the call is still the shell.
        assert_eq!(acp_tool_ref(&call, &SERVERS).rule_key, "shell");
        assert_eq!(
            meta_tool_ref(&call),
            ToolRef::new("read_file", "read_file", "otterflo")
        );
        // The built-in agent's kind alone never makes a sandbox tool: only its `_meta` does.
        let unnamed = json!({ "title": "Edit", "kind": "edit" });
        assert_eq!(
            meta_tool_ref(&unnamed),
            ToolRef::new("tool", "tool", "agent")
        );
        // Its sandbox tools, by the rule key it names, are a coding agent's (contracts/builtin-agent.md).
        let sandbox = |tool: &str| json!({ "title": "x", "_meta": { "otterflo": { "tool": tool, "server": "sandbox" } } });
        for (tool, key) in [
            ("shell", "shell"),
            ("edit", "edit"),
            ("read", "read"),
            ("glob", "glob"),
            ("grep", "grep"),
            ("bash", "shell"),
            ("write", "edit"),
        ] {
            let found = meta_tool_ref(&sandbox(tool));
            assert_eq!(
                (found.server.as_str(), found.rule_key.as_str()),
                ("sandbox", key),
                "{tool}"
            );
        }
        // Its code mode script is its own tool, which no rule names.
        assert_eq!(
            meta_tool_ref(
                &json!({ "_meta": { "otterflo": { "tool": "codemode", "server": "agent" } } })
            ),
            ToolRef::new("codemode", "codemode", "agent")
        );
    }

    #[tokio::test]
    async fn rules_the_built_in_agents_sandbox_tools_as_a_coding_agents_and_folds_a_scripts_calls_under_it()
     {
        let fake = Arc::new(FakeAgent::new(Arc::new(|c: AgentContext| {
            Box::pin(async move {
                let sandbox = |id: &str,
                               tool: &str,
                               title: &str,
                               input: Value,
                               parent: Option<&str>| {
                    let mut meta = json!({ "tool": tool, "server": "sandbox" });
                    if let Some(parent) = parent {
                        meta["parentToolCallId"] = json!(parent);
                    }
                    json!({ "toolCallId": id, "title": title, "kind": "execute", "status": "pending", "rawInput": input, "_meta": { "otterflo": meta } })
                };
                // Allowed by its rule: the runner answers at once.
                let call = sandbox(
                    "call_1",
                    "read",
                    "Read sales.csv",
                    json!({ "path": "/workspace/Sales/sales.csv" }),
                    None,
                );
                c.tool(call.clone());
                let read = c.ask(call).await;
                // A script, then a command it runs: Ask, so the person decides.
                c.tool(json!({ "toolCallId": "call_2", "title": "Run a script", "kind": "execute", "status": "in_progress",
                    "rawInput": { "code": "await tools.bash({ command: 'python3 chart.py' })" },
                    "_meta": { "otterflo": { "tool": "codemode", "server": "agent" } } }));
                let nested = sandbox(
                    "call_2/1",
                    "shell",
                    "Running in background: python3 chart.py",
                    json!({ "command": "python3 chart.py", "background": true }),
                    Some("call_2"),
                );
                c.tool(nested.clone());
                let shell = c.ask(nested).await;
                // Off: refused without asking anyone.
                let edit = sandbox(
                    "call_3",
                    "edit",
                    "Edit plan.md",
                    json!({ "path": "/workspace/Sales/plan.md" }),
                    None,
                );
                c.tool(edit.clone());
                let refused = c.ask(edit).await;
                let picked = |answer: &Value| {
                    answer["outcome"]["optionId"]
                        .as_str()
                        .unwrap_or("cancelled")
                        .to_string()
                };
                c.say(
                    &format!("{} {} {}", picked(&read), picked(&shell), picked(&refused)),
                    "msg_1",
                );
                json!({ "stopReason": "end_turn" })
            })
        })));
        let (harness, _) = make(crate::agents::otterflo_agent(), fake);
        let mut built_in = run(
            model("anthropic", "m", Some("ofp_token"), None),
            rules(&[("*", Ask), ("read", Allowed), ("edit", Off)]),
        );
        built_in.run_file = Some(json!({ "version": 1 }));
        let recorder = Recorder::new(|_| allow());
        let result = harness
            .run(built_in, recorder.clone(), CancellationToken::new())
            .await;
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        assert_eq!(result.summary, "once once reject");
        // Only the command asked the person, as `shell`, with the agent's own title.
        let asked = recorder.approvals.lock().unwrap().clone();
        assert_eq!(
            asked
                .iter()
                .map(|a| (a.tool.as_str(), a.title.as_str()))
                .collect::<Vec<_>>(),
            [("shell", "Running in background: python3 chart.py")]
        );
        let started: Vec<(String, String, String, Option<String>)> = recorder
            .events()
            .iter()
            .filter_map(|event| match event {
                HarnessEvent::StepStarted {
                    name,
                    server,
                    title,
                    parent,
                    ..
                } => Some((name.clone(), server.clone(), title.clone(), parent.clone())),
                _ => None,
            })
            .collect();
        assert_eq!(
            started,
            [
                (
                    "read".into(),
                    "sandbox".into(),
                    "Read sales.csv".into(),
                    None
                ),
                (
                    "codemode".into(),
                    "agent".into(),
                    "Run a script".into(),
                    None
                ),
                (
                    "shell".into(),
                    "sandbox".into(),
                    "Running in background: python3 chart.py".into(),
                    Some("call_2".into())
                ),
                ("edit".into(), "sandbox".into(), "Edit plan.md".into(), None),
            ]
        );
        // The edit was off: its step ends denied, as a coding agent's would.
        assert!(recorder.events().iter().any(|event| matches!(event,
            HarnessEvent::StepFinished { step_id, status: StepStatus::Denied, .. } if step_id == "call_3")));
    }

    #[tokio::test]
    async fn names_and_places_the_built_in_agents_copies_by_their_workspace_files() {
        // fetch_file and save_file (contracts/builtin-agent.md, "Files in and out"): Otterflo's
        // tools to the runner, placed by the workspace file their ACP locations name, never by
        // the sandbox path in their input.
        let fake = Arc::new(FakeAgent::new(Arc::new(|c: AgentContext| {
            Box::pin(async move {
                c.tool(json!({ "toolCallId": "call_1", "title": "Copy q4.csv into the sandbox", "kind": "read", "status": "in_progress",
                    "rawInput": { "from": "/Finance/q4.csv" }, "locations": [{ "path": "/Finance/q4.csv" }],
                    "_meta": { "otterflo": { "tool": "fetch_file", "server": "otterflo" } } }));
                c.update(json!({ "sessionUpdate": "tool_call_update", "toolCallId": "call_1", "status": "completed",
                    "content": [{ "type": "content", "content": { "type": "text", "text": "Copied 12 KB (version 3)" } }],
                    "_meta": { "otterflo": { "tool": "fetch_file", "server": "otterflo" } } }));
                c.tool(json!({ "toolCallId": "call_2", "title": "Save q4-chart.png", "kind": "edit", "status": "in_progress",
                    "rawInput": { "from": "/home/agent/scratch/q4-chart.png", "to": "/Finance/reports/q4-chart.png" },
                    "locations": [{ "path": "/Finance/reports/q4-chart.png" }],
                    "_meta": { "otterflo": { "tool": "save_file", "server": "otterflo" } } }));
                c.update(json!({ "sessionUpdate": "tool_call_update", "toolCallId": "call_2", "status": "completed",
                    "content": [{ "type": "content", "content": { "type": "text", "text": "Created version 1" } }],
                    "_meta": { "otterflo": { "tool": "save_file", "server": "otterflo", "changedPaths": ["/Finance/reports/q4-chart.png"] } } }));
                c.say("The chart is in /Finance/reports.", "msg_1");
                json!({ "stopReason": "end_turn" })
            })
        })));
        let (harness, _provider) = make(crate::agents::otterflo_agent(), fake);
        let mut built_in = run(
            model(
                "anthropic",
                "claude-sonnet-5-5",
                Some("ofp_token"),
                Some("http://models.otterflo.internal:4310"),
            ),
            crate::rules::Rules::new(),
        );
        built_in.workdir = crate::agents::BUILT_IN_HOME.into();
        built_in.run_file = Some(
            json!({ "version": 1, "instruction": "Chart Q4.", "model": { "apiKey": "ofp_token" } }),
        );
        let recorder = Recorder::new(|_| None);
        let result = harness
            .run(built_in, recorder.clone(), CancellationToken::new())
            .await;
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        let events = recorder.events();
        let started: Vec<(String, String, Vec<String>)> = events
            .iter()
            .filter_map(|event| match event {
                HarnessEvent::StepStarted {
                    name, title, paths, ..
                } => Some((name.clone(), title.clone(), paths.clone())),
                _ => None,
            })
            .collect();
        assert_eq!(
            started,
            [
                (
                    "fetch_file".into(),
                    "Copy /Finance/q4.csv into the sandbox".into(),
                    vec!["/Finance/q4.csv".to_string()]
                ),
                (
                    "save_file".into(),
                    "Save /Finance/reports/q4-chart.png".into(),
                    vec!["/Finance/reports/q4-chart.png".to_string()]
                ),
            ]
        );
        // The saved file is the run's changed file; the fetched one changed nothing.
        assert!(events.contains(&HarnessEvent::Changed(vec![
            "/Finance/reports/q4-chart.png".into()
        ])));
        assert_eq!(
            events
                .iter()
                .filter(|event| matches!(event, HarnessEvent::Changed(_)))
                .count(),
            1
        );
    }

    #[tokio::test]
    async fn runs_the_built_in_agent_by_its_meta_with_its_run_file_and_no_workspace() {
        let fake = Arc::new(FakeAgent::new(Arc::new(|c: AgentContext| {
            Box::pin(async move {
                c.update(json!({ "sessionUpdate": "agent_thought_chunk", "messageId": "msg_1", "content": { "type": "text", "text": "Notes first." } }));
                // A write through MCP, told apart by _meta whatever its title and kind say.
                c.tool(json!({ "toolCallId": "call_1", "title": "otterflo_x=1; rm -rf /", "kind": "edit", "status": "in_progress",
                    "rawInput": { "path": "/Marketing/notes.md", "content": "Hi" },
                    "_meta": { "otterflo": { "tool": "write_file", "server": "otterflo" } } }));
                c.update(json!({ "sessionUpdate": "tool_call_update", "toolCallId": "call_1", "status": "completed",
                    "content": [{ "type": "content", "content": { "type": "text", "text": "Saved version 2" } }],
                    "_meta": { "otterflo": { "tool": "write_file", "server": "otterflo", "changedPaths": ["/Marketing/notes.md"] } } }));
                // One the person turned down at the MCP server, with arguments the agent cut.
                c.tool(json!({ "toolCallId": "call_2", "title": "Delete old.md", "kind": "delete", "status": "in_progress",
                    "rawInput": { "path": "/Marketing/old.md", "inputTruncated": true },
                    "_meta": { "otterflo": { "tool": "delete_file", "server": "otterflo" } } }));
                c.update(json!({ "sessionUpdate": "tool_call_update", "toolCallId": "call_2", "status": "failed",
                    "content": [{ "type": "content", "content": { "type": "text", "text": "The person said no." } }],
                    "_meta": { "otterflo": { "tool": "delete_file", "server": "otterflo", "approval": "denied" } } }));
                c.say("I saved the notes and left old.md.", "msg_2");
                json!({ "stopReason": "end_turn" })
            })
        })));
        let (harness, provider) = make(crate::agents::otterflo_agent(), fake.clone());
        let mut built_in = run(
            model(
                "anthropic",
                "claude-sonnet-5-5",
                Some("ofp_token"),
                Some("http://models.otterflo.internal:4310"),
            ),
            crate::rules::Rules::new(),
        );
        built_in.workdir = crate::agents::BUILT_IN_HOME.into();
        built_in.run_file = Some(
            json!({ "version": 1, "instruction": "Tidy the notes.", "model": { "apiKey": "ofp_token" } }),
        );
        let recorder = Recorder::new(|_| None);
        let result = harness
            .run(built_in, recorder.clone(), CancellationToken::new())
            .await;
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        assert_eq!(result.summary, "I saved the notes and left old.md.");
        let events = recorder.events();
        let steps: Vec<(String, String, Option<Value>)> = events
            .iter()
            .filter_map(|event| match event {
                HarnessEvent::StepStarted {
                    name,
                    server,
                    input,
                    ..
                } => Some((name.clone(), server.clone(), input.clone())),
                _ => None,
            })
            .collect();
        assert_eq!(
            steps,
            [
                (
                    "write_file".into(),
                    "otterflo".into(),
                    Some(json!({ "path": "/Marketing/notes.md", "content": "Hi" }))
                ),
                ("delete_file".into(), "otterflo".into(), None),
            ]
        );
        assert!(events.contains(&HarnessEvent::Changed(vec!["/Marketing/notes.md".into()])));
        // Its tools take workspace paths: the write's is where the step works. The delete's
        // arguments were cut, so they name no place.
        assert!(events.contains(&with_paths(
            finished("call_1", StepStatus::Ok, "Saved version 2"),
            &["/Marketing/notes.md"]
        )));
        assert!(events.contains(&finished("call_2", StepStatus::Denied, "Denied")));
        // Its thinking, when its model streams some, passes through like a coding agent's.
        assert!(events.contains(&HarnessEvent::Thought("Notes first.".into())));
        // The run file, read-only, then the agent in its home with the file's path.
        let sandbox = provider.sandbox();
        let file: Value = serde_json::from_slice(
            &sandbox.files.lock().unwrap()[crate::agents::BUILT_IN_RUN_FILE],
        )
        .unwrap();
        assert_eq!(file["instruction"], "Tidy the notes.");
        assert!(
            sandbox
                .read_only
                .lock()
                .unwrap()
                .contains(crate::agents::BUILT_IN_RUN_FILE)
        );
        let spawns = sandbox.spawns.lock().unwrap().clone();
        assert_eq!(spawns[0].0, ["otterflo-agent"]);
        assert_eq!(spawns[0].1.as_deref(), Some("/home/agent"));
        assert_eq!(
            spawns[0].2["OTTERFLO_RUN_FILE"],
            crate::agents::BUILT_IN_RUN_FILE
        );
        let received = fake.received.lock().unwrap().clone();
        let new = received
            .iter()
            .find(|(method, _)| method == "session/new")
            .unwrap();
        assert_eq!(new.1["cwd"], "/home/agent");
        assert_eq!(
            new.1["mcpServers"][0]["headers"][0]["value"],
            "Bearer mcp-run-token"
        );
        assert_eq!(*fake.prompts.lock().unwrap(), ["Fix the failing test."]);
        assert!(sandbox.is_stopped());
    }

    #[tokio::test]
    async fn fails_a_built_in_run_with_the_agents_own_words() {
        let built_in = || {
            let mut built_in = run(
                model("anthropic", "m", Some("ofp_token"), None),
                crate::rules::Rules::new(),
            );
            built_in.workdir = crate::agents::BUILT_IN_HOME.into();
            built_in.run_file = Some(json!({ "version": 1 }));
            built_in
        };
        // Still running: its error says it all, whatever it logged to stderr.
        let mut fake = FakeAgent::new(Arc::new(|_c: AgentContext| {
            Box::pin(async move {
                json!({ "error": { "code": -32603, "message": "The call to Anthropic failed: The model proxy refused the run's token." } })
            })
        }));
        fake.stderr = "Session 1: 11 tools, anthropic/m\n".into();
        let (harness, _) = make(crate::agents::otterflo_agent(), Arc::new(fake));
        let result = harness
            .run(
                built_in(),
                Recorder::new(|_| None),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(
            (result.status, result.summary.as_str()),
            (
                Status::Failed,
                "The call to Anthropic failed: The model proxy refused the run's token."
            )
        );
        // Its process died: what it wrote to stderr says why.
        let provider = Arc::new(FakeProvider::default());
        *provider.configure.lock().unwrap() = Box::new(|sandbox| {
            *sandbox.on_spawn.lock().unwrap() = Some(Box::new(|_, _| {
                let (stdin, _) = tokio::io::duplex(64);
                let (_stdout_tx, stdout) = mpsc::channel::<Bytes>(1);
                let (stderr_tx, stderr) = mpsc::channel::<Bytes>(4);
                let _ = stderr_tx.try_send(Bytes::from_static(
                    b"RangeError: Maximum call stack size exceeded\n",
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
            agent: crate::agents::otterflo_agent(),
            provider,
            stop_timeout: Duration::from_millis(300),
            steer_wait: STEER_WAIT,
        };
        let result = harness
            .run(
                built_in(),
                Recorder::new(|_| None),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(result.status, Status::Failed);
        assert!(
            result
                .summary
                .ends_with(" The agent said: RangeError: Maximum call stack size exceeded"),
            "{}",
            result.summary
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
        canceled: CancellationToken,
        /// Each `_otterflo/steer` the agent heard (and answered, unless it stays silent).
        steered: Arc<tokio::sync::Notify>,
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
            let options = json!([{ "optionId": "once", "kind": "allow_once", "name": "Allow once" }, { "optionId": "always", "kind": "allow_always", "name": "Always" }, { "optionId": "reject", "kind": "reject_once", "name": "Reject" }]);
            self.ask_with(call, options).await
        }
        /// As Otterflo's own agent asks (apps/agent/src/session.ts, PERMISSION_OPTIONS): its option ids are its kinds.
        async fn ask_as_built_in(&self, call: Value) -> Value {
            let options = json!([{ "optionId": "allow_once", "name": "Allow once", "kind": "allow_once" }, { "optionId": "allow_always", "name": "Always allow", "kind": "allow_always" }, { "optionId": "reject_once", "name": "Deny", "kind": "reject_once" }]);
            self.ask_with(call, options).await
        }
        async fn ask_with(&self, call: Value, options: Value) -> Value {
            let id = self.next.fetch_add(1, Ordering::SeqCst) + 1000;
            let (tx, rx) = oneshot::channel();
            self.waiting.lock().unwrap().insert(id, tx);
            let _ = self.out.send(json!({ "jsonrpc": "2.0", "id": id, "method": "session/request_permission", "params": { "sessionId": "sess_1", "toolCall": call, "options": options } }));
            rx.await.unwrap_or(Value::Null)
        }
    }

    /// How the scripted agent answers the runner's `_otterflo/steer` request.
    #[derive(Clone, Copy, Debug)]
    enum SteerReply {
        /// `{ taken: true }`: it handed the message to the prompt it runs.
        Taken,
        /// `{ taken: false }`: no prompt runs, or it is ending.
        NotTaken,
        /// A JSON-RPC error.
        Error,
        /// No answer at all.
        Silent,
    }

    struct FakeAgent {
        received: Arc<Mutex<Vec<(String, Value)>>>,
        prompts: Arc<Mutex<Vec<String>>>,
        config_options: Arc<Mutex<Value>>,
        init: Value,
        require_auth: bool,
        honor_cancel: bool,
        stderr: String,
        steer: SteerReply,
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
                steer: SteerReply::Taken,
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
            let steer = self.steer;
            let steered = Arc::new(tokio::sync::Notify::new());
            let next = Arc::new(AtomicU64::new(0));
            let cancel_current: Arc<Mutex<Option<CancellationToken>>> = Arc::default();
            tokio::spawn(async move {
                let mut buffer = Vec::new();
                let mut authenticated = false;
                let mut turn = 0;
                let mut chunk = [0u8; 4096];
                while let Ok(n) = stdin_reader.read(&mut chunk).await {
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
                            "session/load" => {
                                if params["sessionId"] == "sess_1" {
                                    // The conversation so far comes back first, as ACP has it.
                                    let _ = out.send(json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "sessionId": "sess_1", "update": { "sessionUpdate": "agent_message_chunk", "messageId": "msg_old", "content": { "type": "text", "text": "Earlier answer." } } } }));
                                    let _ = out.send(reply(
                                        json!({ "configOptions": config.lock().unwrap().clone() }),
                                    ));
                                } else {
                                    let _ = out.send(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32002, "message": "Session not found" } }));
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
                            // A person's message while a prompt runs (contracts/agent-runs.md,
                            // "Messages while a run works"): a request, which says whether it took it.
                            "_otterflo/steer" => {
                                match steer {
                                    SteerReply::Taken => {
                                        let _ = out.send(reply(json!({ "taken": true })));
                                    }
                                    SteerReply::NotTaken => {
                                        let _ = out.send(reply(json!({ "taken": false })));
                                    }
                                    SteerReply::Error => {
                                        let _ = out.send(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32603, "message": "Not now" } }));
                                    }
                                    SteerReply::Silent => {}
                                }
                                // Then the script may go on: the answer went out before anything it says next.
                                steered.notify_one();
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
                                let canceled = CancellationToken::new();
                                *cancel_current.lock().unwrap() = Some(canceled.clone());
                                let context = AgentContext {
                                    turn,
                                    out: out.clone(),
                                    waiting: waiting.clone(),
                                    next: next.clone(),
                                    canceled: canceled.clone(),
                                    steered: steered.clone(),
                                };
                                turn += 1;
                                let (out, script) = (out.clone(), script.clone());
                                tokio::spawn(async move {
                                    // The script runs on after a cancel, as an agent's turn does.
                                    let script = tokio::spawn(script(context));
                                    let result = tokio::select! {
                                        result = script => result.unwrap_or(Value::Null),
                                        _ = canceled.cancelled() => json!({ "stopReason": "cancelled" }),
                                    };
                                    // A script's `{ "error": … }` answers the prompt with an error.
                                    let answer = match result.get("error") {
                                        Some(error) => {
                                            json!({ "jsonrpc": "2.0", "id": id, "error": error })
                                        }
                                        None => {
                                            json!({ "jsonrpc": "2.0", "id": id, "result": result })
                                        }
                                    };
                                    let _ = out.send(answer);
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
                steer_wait: STEER_WAIT,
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

    /// A started step; `Value::Null` for one sent without input.
    fn started(name: &str, server: &str, title: &str, id: &str, input: Value) -> HarnessEvent {
        HarnessEvent::StepStarted {
            step_id: id.into(),
            name: name.into(),
            server: server.into(),
            title: title.into(),
            input: (!input.is_null()).then_some(input),
            paths: Vec::new(),
            parent: None,
        }
    }

    fn finished(id: &str, status: StepStatus, summary: &str) -> HarnessEvent {
        HarnessEvent::StepFinished {
            step_id: id.into(),
            status,
            summary: summary.into(),
            paths: Vec::new(),
        }
    }

    /// The same step event, naming the workspace paths it acts on.
    fn with_paths(event: HarnessEvent, named: &[&str]) -> HarnessEvent {
        let named: Vec<String> = named.iter().map(|path| path.to_string()).collect();
        match event {
            HarnessEvent::StepStarted {
                step_id,
                name,
                server,
                title,
                input,
                parent,
                ..
            } => HarnessEvent::StepStarted {
                step_id,
                name,
                server,
                title,
                input,
                paths: named,
                parent,
            },
            HarnessEvent::StepFinished {
                step_id,
                status,
                summary,
                ..
            } => HarnessEvent::StepFinished {
                step_id,
                status,
                summary,
                paths: named,
            },
            other => other,
        }
    }

    #[tokio::test]
    async fn loads_the_sessions_last_acp_session_and_replays_none_of_it_as_events() {
        let fake = Arc::new(FakeAgent::new(Arc::new(|c: AgentContext| {
            Box::pin(async move {
                c.say("Picked up where we left off.", "msg_1");
                json!({ "stopReason": "end_turn" })
            })
        })));
        let (harness, provider) = make(opencode(), fake.clone());
        let store = Arc::new(crate::sessions::MemorySessionStore::default());
        let sessions =
            crate::sessions::tests::sessions(&provider, &store, crate::sessions::DEFAULT_SETTINGS);
        let session = crate::sessions::RunSession::new(
            crate::sessions::SessionRef {
                id: "s-1".into(),
                key: "chat:c-1:u-1".into(),
            },
            sessions.clone(),
        );
        let run_with = |session: &crate::sessions::RunSession| crate::harness::HarnessRun {
            session: Some(session.clone()),
            ..run(
                model("anthropic", "claude-opus-5-5", Some("ofp_x"), None),
                base_rules(),
            )
        };
        let methods = |fake: &FakeAgent| -> Vec<String> {
            fake.received
                .lock()
                .unwrap()
                .iter()
                .map(|(m, _)| m.clone())
                .filter(|m| m.starts_with("session/") && m != "session/set_config_option")
                .collect()
        };
        // The session's first run starts the agent's session, and the session keeps its id.
        let result = harness
            .run(
                run_with(&session),
                Recorder::new(|_| allow()),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        assert_eq!(methods(&fake), ["session/new", "session/prompt"]);
        let record = store.records.lock().unwrap()["chat:c-1:u-1"].clone();
        assert_eq!(record.agent_session.as_deref(), Some("sess_1"));
        // The next run loads it in the same sandbox, with its own MCP servers; what the agent
        // replays while loading is not this run's.
        fake.received.lock().unwrap().clear();
        let next = crate::sessions::RunSession::new(session.reference.clone(), sessions.clone());
        let recorder = Recorder::new(|_| allow());
        let result = harness
            .run(run_with(&next), recorder.clone(), CancellationToken::new())
            .await;
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        assert_eq!(methods(&fake), ["session/load", "session/prompt"]);
        assert_eq!(
            recorder.events(),
            vec![HarnessEvent::Delta("Picked up where we left off.".into())]
        );
        assert_eq!(provider.created.lock().unwrap().len(), 1);
        // A session the agent no longer has: a new one, as before sessions.
        store
            .records
            .lock()
            .unwrap()
            .get_mut("chat:c-1:u-1")
            .unwrap()
            .agent_session = Some("sess_gone".into());
        fake.received.lock().unwrap().clear();
        let third = crate::sessions::RunSession::new(session.reference.clone(), sessions.clone());
        let result = harness
            .run(
                run_with(&third),
                Recorder::new(|_| allow()),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        assert_eq!(
            methods(&fake),
            ["session/load", "session/new", "session/prompt"]
        );
    }

    /// contracts/agent-runs.md, "Images in a run": the attached images go to an agent that says
    /// it takes them, for a model that sees them; otherwise the prompt says plainly why not.
    #[tokio::test]
    async fn sends_attached_images_when_the_agent_and_model_take_them_and_says_why_otherwise() {
        use crate::images::AttachedImage;
        let png = crate::images::tests::png(800, 600);
        let shot = crate::images::check("shot.png", &png).unwrap().unwrap();
        let images = vec![
            AttachedImage::Ready(shot.clone()),
            AttachedImage::NotShown {
                name: "huge.png".into(),
                reason: "it is 7.2 MB, and images go to the model up to 5 MiB".into(),
            },
        ];
        for (agent_takes, model_sees, sent, note) in [
            (true, true, true, None),
            (
                true,
                false,
                false,
                Some("shot.png isn't shown to you: claude-opus-5-5 can't see images"),
            ),
            (
                false,
                true,
                false,
                Some("shot.png isn't shown to you: this agent can't take images in its prompt"),
            ),
        ] {
            let mut fake = FakeAgent::new(Arc::new(|_c: AgentContext| {
                Box::pin(async move { json!({ "stopReason": "end_turn" }) })
            }));
            if agent_takes {
                fake.init["agentCapabilities"]["promptCapabilities"] = json!({ "image": true });
            }
            let fake = Arc::new(fake);
            let (harness, _) = make(opencode(), fake.clone());
            let mut model = model("anthropic", "claude-opus-5-5", Some("ofp_x"), None);
            model.images = model_sees;
            let result = harness
                .run(
                    crate::harness::HarnessRun {
                        images: images.clone(),
                        ..run(model, base_rules())
                    },
                    Recorder::new(|_| allow()),
                    CancellationToken::new(),
                )
                .await;
            assert_eq!(result.status, Status::Finished, "{}", result.summary);
            let prompt = fake
                .received
                .lock()
                .unwrap()
                .iter()
                .find(|(m, _)| m == "session/prompt")
                .map(|(_, params)| params["prompt"].clone())
                .unwrap();
            let blocks = prompt.as_array().unwrap();
            assert_eq!(blocks[0]["type"], "text");
            let text = blocks[0]["text"].as_str().unwrap();
            assert!(text.starts_with("Fix the failing test."), "{text}");
            // A file past a limit is always said, whatever the agent takes.
            assert!(
                text.contains("huge.png isn't shown to you: it is 7.2 MB"),
                "{text}"
            );
            if sent {
                assert_eq!(blocks.len(), 2);
                assert_eq!(blocks[1]["type"], "image");
                assert_eq!(blocks[1]["mimeType"], "image/png");
                assert_eq!(blocks[1]["data"], shot.data);
                assert!(!text.contains("shot.png"), "{text}");
            } else {
                assert_eq!(blocks.len(), 1, "no image block");
                assert!(text.contains(note.unwrap()), "{text}");
            }
        }
    }

    /// contracts/github.md, "Checkouts": a repo whose branch isn't made yet gets it on the agent's
    /// first finished edit, mid-run, and the API hears of it then, once. A command that commits
    /// nothing makes no branch, and later edits nothing more. The checkout and the branch are made
    /// by the scripts' real git, on this machine.
    #[tokio::test]
    async fn the_agents_first_edit_makes_the_conversations_branch_mid_run() {
        use crate::git_mirror::tests::{TempDir, sh};
        use crate::git_worktree::{BRANCH, BranchReport, Checkout};
        const RUN: &str = "run-branch-on-first-edit";
        const BRANCH_NAME: &str = "otterflo/DEV-12-fix-login";
        let dir = TempDir::new("acp-branch");
        let root = dir.0.clone();
        sh(&root, "git init -q --bare -b main app.git && git init -q -b main seed && cd seed && printf 'one\\n' > a.txt && git add -A && git commit -q -m First && git push -q ../app.git main").await;
        let workdir = root.join("workspace");
        std::fs::create_dir_all(&workdir).unwrap();
        let api = Arc::new(crate::git_worktree::tests::HeardBranches::default());
        crate::git_worktree::register(
            RUN,
            vec![Checkout {
                mount_id: "m-1".into(),
                relative: "app".into(),
                repo: "acme/app".into(),
                base_branch: "main".into(),
                branch: BRANCH_NAME.into(),
                branch_made: false,
                report: BranchReport::new(api.clone()),
                url: root.join("app.git").display().to_string(),
                token: "ofg_test".into(),
                author_name: "OpenCode for Alex Morgan".into(),
                author_email: "agents@otterflo.invalid".into(),
                commit_message: "DEV-12 Fix login".into(),
                sparse: false,
                server: None,
            }],
        );
        let file = workdir.join("app/a.txt").display().to_string();
        let made_mid_run = Arc::new(AtomicBool::new(false));
        let (heard, made) = (api.clone(), made_mid_run.clone());
        let fake = Arc::new(FakeAgent::new(Arc::new(move |c: AgentContext| {
            let (file, heard, made) = (file.clone(), heard.clone(), made.clone());
            Box::pin(async move {
                c.tool(json!({ "toolCallId": "call_0", "name": "shell", "kind": "execute", "status": "pending", "rawInput": { "command": "git status" } }));
                c.update(json!({ "sessionUpdate": "tool_call_update", "toolCallId": "call_0", "status": "completed" }));
                c.tool(json!({ "toolCallId": "call_1", "name": "edit", "kind": "edit", "status": "pending", "rawInput": { "filePath": file } }));
                std::fs::write(&file, "one, edited\n").unwrap();
                c.update(json!({ "sessionUpdate": "tool_call_update", "toolCallId": "call_1", "status": "completed" }));
                for _ in 0..200 {
                    if !heard.heard().is_empty() {
                        made.store(true, Ordering::SeqCst);
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(25)).await;
                }
                c.tool(json!({ "toolCallId": "call_2", "name": "write", "kind": "edit", "status": "pending", "rawInput": { "filePath": file } }));
                c.update(json!({ "sessionUpdate": "tool_call_update", "toolCallId": "call_2", "status": "completed" }));
                c.say("Edited the file.", "msg_0");
                json!({ "stopReason": "end_turn" })
            })
        })));
        let (harness, provider) = make(opencode(), fake.clone());
        // The scripts run on this machine; the rest is the fake sandbox's.
        let spawned = fake.clone();
        *provider.configure.lock().unwrap() = Box::new(move |sandbox| {
            let fake = spawned.clone();
            *sandbox.on_spawn.lock().unwrap() = Some(Box::new(move |_, _| fake.process()));
            *sandbox.on_exec.lock().unwrap() = Some(Box::new(|command, options| {
                if command.len() < 3 || command[0] != "sh" || command[1] != "-c" {
                    return None;
                }
                let out = std::process::Command::new(&command[0])
                    .args(&command[1..])
                    .current_dir(options.cwd.as_deref().unwrap_or("/"))
                    .env("GIT_CONFIG_NOSYSTEM", "1")
                    .env("GIT_CONFIG_GLOBAL", "/dev/null")
                    .env("GIT_AUTHOR_NAME", "OpenCode for Alex Morgan")
                    .env("GIT_AUTHOR_EMAIL", "agents@otterflo.invalid")
                    .env("GIT_COMMITTER_NAME", "OpenCode for Alex Morgan")
                    .env("GIT_COMMITTER_EMAIL", "agents@otterflo.invalid")
                    .output()
                    .unwrap();
                Some(crate::sandbox::ExecResult {
                    exit_code: out.status.code().unwrap_or(-1) as i64,
                    stdout: out.stdout,
                    stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
                    truncated: false,
                })
            }));
        });
        let result = harness
            .run(
                crate::harness::HarnessRun {
                    run_id: RUN.into(),
                    workdir: workdir.display().to_string(),
                    ..run(
                        model("anthropic", "claude-opus-5-5", Some("ofp_x"), None),
                        base_rules(),
                    )
                },
                Recorder::new(|_| allow()),
                CancellationToken::new(),
            )
            .await;
        crate::git_worktree::forget(RUN);
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        assert!(
            made_mid_run.load(Ordering::SeqCst),
            "the branch was made while the agent worked"
        );
        assert_eq!(
            api.heard(),
            [(RUN.to_string(), "m-1".to_string(), BRANCH_NAME.to_string())]
        );
        let sandbox = provider.created.lock().unwrap()[0].1.clone();
        let checks = sandbox
            .execs
            .lock()
            .unwrap()
            .iter()
            .filter(|command| command.get(2).is_some_and(|script| script == BRANCH))
            .count();
        assert_eq!(checks, 1, "one check: after the first edit only");
        // The run's end committed the edit on the branch and pushed it.
        assert_eq!(
            sh(
                &root.join("app.git"),
                &format!("git log -1 --format=%s refs/heads/{BRANCH_NAME}")
            )
            .await,
            "DEV-12 Fix login"
        );
    }

    // --- People's messages while the agent works (contracts/agent-runs.md, "Messages while a run works")

    /// The run's person, for the prompt that names other senders.
    struct Named(Arc<Recorder>);

    #[async_trait]
    impl Callbacks for Named {
        fn event(&self, event: HarnessEvent) {
            self.0.event(event);
        }
        async fn request_approval(&self, request: ApprovalRequest) -> Option<ApprovalDecision> {
            self.0.request_approval(request).await
        }
        fn person_name(&self) -> Option<String> {
            Some("Alex Morgan".into())
        }
    }

    fn sent(
        id: &str,
        text: &str,
        name: &str,
        delivery: crate::inbox::Delivery,
    ) -> crate::inbox::RunMessage {
        crate::inbox::RunMessage {
            message_id: id.into(),
            text: text.into(),
            name: name.into(),
            delivery,
        }
    }

    fn delivered(
        id: &str,
        delivery: crate::inbox::Delivery,
        via: crate::inbox::Via,
    ) -> HarnessEvent {
        HarnessEvent::MessageDelivered {
            message_id: id.into(),
            delivery,
            via,
        }
    }

    /// The methods the agent heard, in order.
    fn heard(fake: &FakeAgent) -> Vec<String> {
        fake.received
            .lock()
            .unwrap()
            .iter()
            .map(|(method, _)| method.clone())
            .collect()
    }

    #[tokio::test]
    async fn gives_an_agent_that_doesnt_steer_peoples_messages_as_its_next_prompt() {
        use crate::inbox::{Delivery, Via};
        let inbox = Arc::new(crate::inbox::Inbox::default());
        let script_inbox = inbox.clone();
        let fake = Arc::new(FakeAgent::new(Arc::new(move |c: AgentContext| {
            let inbox = script_inbox.clone();
            Box::pin(async move {
                if c.turn == 0 {
                    c.say("Drafting the post.", "msg_0");
                    inbox.put(sent(
                        "m1",
                        "Use the blue logo.",
                        "Alex Morgan",
                        Delivery::Steer,
                    ));
                    inbox.put(sent(
                        "m2",
                        "Check the prices.",
                        "Sam Taylor",
                        Delivery::FollowUp,
                    ));
                    // Its turn goes on: nothing interrupts it.
                    tokio::time::sleep(Duration::from_millis(50)).await;
                    c.say("Here is the draft.", "msg_1");
                } else {
                    c.say("Switched to the blue logo.", "msg_2");
                }
                json!({ "stopReason": "end_turn" })
            })
        })));
        let (harness, _) = make(opencode(), fake.clone());
        let recorder = Recorder::new(|_| allow());
        let mut run = run(
            model(
                "anthropic",
                "claude-sonnet-5-5",
                Some("ofp_x"),
                Some("http://models"),
            ),
            base_rules(),
        );
        run.inbox = Some(inbox.clone());
        let result = harness
            .run(
                run,
                Arc::new(Named(recorder.clone())),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        assert_eq!(result.summary, "Switched to the blue logo.");
        let prompts = fake.prompts.lock().unwrap().clone();
        assert_eq!(prompts.len(), 2);
        // One follow-up prompt, the run's person's words as they are and anyone else's named.
        assert_eq!(
            prompts[1],
            "Use the blue logo.\n\nSam Taylor: Check the prices."
        );
        assert!(
            !heard(&fake)
                .iter()
                .any(|method| method == "_otterflo/steer" || method == "session/cancel")
        );
        let events = recorder.events();
        let at = |wanted: &HarnessEvent| events.iter().position(|event| event == wanted).unwrap();
        // Delivered when the prompt that carries them goes out: after the first prompt's words.
        assert!(
            at(&HarnessEvent::Delta("Here is the draft.".into()))
                < at(&delivered("m1", Delivery::Steer, Via::Prompt))
        );
        assert!(
            at(&delivered("m1", Delivery::Steer, Via::Prompt))
                < at(&delivered("m2", Delivery::FollowUp, Via::Prompt))
        );
        assert!(
            at(&delivered("m2", Delivery::FollowUp, Via::Prompt))
                < at(&HarnessEvent::Delta("Switched to the blue logo.".into()))
        );
        assert!(inbox.is_empty());
    }

    /// An agent that steers (`agentCapabilities._meta.otterflo.steer`), answering `_otterflo/steer`
    /// with `reply`.
    fn steering(reply: SteerReply, script: Script) -> Arc<FakeAgent> {
        let mut fake = FakeAgent::new(script);
        fake.init = json!({ "protocolVersion": 1, "agentCapabilities": { "loadSession": true, "mcpCapabilities": { "http": true }, "_meta": { "otterflo": { "steer": true } } }, "authMethods": [] });
        fake.steer = reply;
        Arc::new(fake)
    }

    /// Waits up to a second for `done`.
    async fn until(done: impl Fn() -> bool) {
        for _ in 0..200 {
            if done() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("it never happened");
    }

    fn steer_requests(fake: &FakeAgent) -> Vec<Value> {
        fake.received
            .lock()
            .unwrap()
            .iter()
            .filter(|(method, _)| method == "_otterflo/steer")
            .map(|(_, params)| params.clone())
            .collect()
    }

    fn sonnet_run(inbox: &Arc<crate::inbox::Inbox>) -> HarnessRun {
        let mut run = run(
            model(
                "anthropic",
                "claude-sonnet-5-5",
                Some("ofp_x"),
                Some("http://models"),
            ),
            base_rules(),
        );
        run.inbox = Some(inbox.clone());
        run
    }

    #[tokio::test]
    async fn steers_an_agent_that_takes_a_message_while_its_prompt_runs() {
        use crate::inbox::{Delivery, Via};
        let inbox = Arc::new(crate::inbox::Inbox::default());
        // Sent before the run's first prompt (the context's messages): it follows that prompt.
        inbox.put(sent(
            "m0",
            "Keep it short.",
            "Alex Morgan",
            Delivery::FollowUp,
        ));
        let recorder = Recorder::new(|_| allow());
        let (script_inbox, seen) = (inbox.clone(), recorder.clone());
        let fake = steering(
            SteerReply::Taken,
            Arc::new(move |c: AgentContext| {
                let (inbox, seen) = (script_inbox.clone(), seen.clone());
                Box::pin(async move {
                    c.say("Drafting the post.", "msg_0");
                    inbox.put(sent(
                        "m1",
                        "Use the blue logo.",
                        "Alex Morgan",
                        Delivery::Steer,
                    ));
                    // It took it: the runner says so before the agent's next words.
                    until(|| {
                        seen.events()
                            .contains(&delivered("m1", Delivery::Steer, Via::Steer))
                    })
                    .await;
                    c.say("Using the blue logo.", "msg_1");
                    json!({ "stopReason": "end_turn" })
                })
            }),
        );
        let (harness, _) = make(opencode(), fake.clone());
        let result = harness
            .run(
                sonnet_run(&inbox),
                Arc::new(Named(recorder.clone())),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        // One prompt: both messages went in while it ran, the first right after it went out.
        assert_eq!(fake.prompts.lock().unwrap().len(), 1);
        let methods = heard(&fake);
        let prompt = methods
            .iter()
            .position(|method| method == "session/prompt")
            .unwrap();
        let steers: Vec<usize> = methods
            .iter()
            .enumerate()
            .filter(|(_, method)| *method == "_otterflo/steer")
            .map(|(at, _)| at)
            .collect();
        assert_eq!(steers.len(), 2);
        assert!(steers.iter().all(|at| *at > prompt));
        assert_eq!(
            steer_requests(&fake),
            [
                json!({ "sessionId": "sess_1", "messageId": "m0", "text": "Keep it short.", "name": "Alex Morgan", "delivery": "follow_up" }),
                json!({ "sessionId": "sess_1", "messageId": "m1", "text": "Use the blue logo.", "name": "Alex Morgan", "delivery": "steer" }),
            ]
        );
        assert!(!methods.iter().any(|method| method == "session/cancel"));
        let events = recorder.events();
        let at = |wanted: &HarnessEvent| events.iter().position(|event| event == wanted).unwrap();
        assert!(
            at(&HarnessEvent::Delta("Drafting the post.".into()))
                < at(&delivered("m1", Delivery::Steer, Via::Steer))
        );
        assert!(
            at(&delivered("m1", Delivery::Steer, Via::Steer))
                < at(&HarnessEvent::Delta("Using the blue logo.".into()))
        );
        assert!(events.contains(&delivered("m0", Delivery::FollowUp, Via::Steer)));
        // Each delivered once, and never again as a prompt.
        assert_eq!(
            events
                .iter()
                .filter(|event| matches!(event, HarnessEvent::MessageDelivered { .. }))
                .count(),
            2
        );
        // Its words after the message start a message of their own: no blank line joins them.
        assert!(!events.contains(&HarnessEvent::Delta("\n\n".into())));
        assert_eq!(result.summary, "Using the blue logo.");
        assert!(inbox.is_empty());
    }

    #[tokio::test]
    async fn sends_a_message_an_agent_that_steers_didnt_take_or_refused_as_its_next_prompt() {
        use crate::inbox::{Delivery, Via};
        for reply in [SteerReply::NotTaken, SteerReply::Error] {
            let inbox = Arc::new(crate::inbox::Inbox::default());
            let script_inbox = inbox.clone();
            let fake = steering(
                reply,
                Arc::new(move |c: AgentContext| {
                    let inbox = script_inbox.clone();
                    Box::pin(async move {
                        if c.turn == 0 {
                            c.say("Drafting the post.", "msg_0");
                            inbox.put(sent(
                                "m1",
                                "Use the blue logo.",
                                "Alex Morgan",
                                Delivery::Steer,
                            ));
                            // Asked and answered: back in the inbox for the next prompt.
                            c.steered.notified().await;
                            until(|| !inbox.is_empty()).await;
                            c.say("Here is the draft.", "msg_1");
                        } else {
                            c.say("Switched to the blue logo.", "msg_2");
                        }
                        json!({ "stopReason": "end_turn" })
                    })
                }),
            );
            let (harness, _) = make(opencode(), fake.clone());
            let recorder = Recorder::new(|_| allow());
            let result = harness
                .run(
                    sonnet_run(&inbox),
                    Arc::new(Named(recorder.clone())),
                    CancellationToken::new(),
                )
                .await;
            assert_eq!(
                result.status,
                Status::Finished,
                "{reply:?}: {}",
                result.summary
            );
            assert_eq!(result.summary, "Switched to the blue logo.", "{reply:?}");
            assert_eq!(steer_requests(&fake).len(), 1, "{reply:?}");
            let prompts = fake.prompts.lock().unwrap().clone();
            assert_eq!(prompts.len(), 2, "{reply:?}");
            assert_eq!(prompts[1], "Use the blue logo.", "{reply:?}");
            let events = recorder.events();
            assert!(
                !events.contains(&delivered("m1", Delivery::Steer, Via::Steer)),
                "{reply:?}"
            );
            let at =
                |wanted: &HarnessEvent| events.iter().position(|event| event == wanted).unwrap();
            assert!(
                at(&HarnessEvent::Delta("Here is the draft.".into()))
                    < at(&delivered("m1", Delivery::Steer, Via::Prompt)),
                "{reply:?}"
            );
            assert!(
                at(&delivered("m1", Delivery::Steer, Via::Prompt))
                    < at(&HarnessEvent::Delta("Switched to the blue logo.".into())),
                "{reply:?}"
            );
            assert!(!heard(&fake).iter().any(|method| method == "session/cancel"));
        }
    }

    #[tokio::test]
    async fn waits_only_so_long_for_an_answer_then_sends_the_message_as_the_next_prompt() {
        use crate::inbox::{Delivery, Via};
        let inbox = Arc::new(crate::inbox::Inbox::default());
        let script_inbox = inbox.clone();
        let fake = steering(
            SteerReply::Silent,
            Arc::new(move |c: AgentContext| {
                let inbox = script_inbox.clone();
                Box::pin(async move {
                    if c.turn == 0 {
                        inbox.put(sent(
                            "m1",
                            "Then the footer.",
                            "Alex Morgan",
                            Delivery::FollowUp,
                        ));
                        // Asked, and never answered: the prompt ends while the runner waits.
                        c.steered.notified().await;
                        c.say("Here is the draft.", "msg_0");
                    } else {
                        c.say("Added the footer.", "msg_1");
                    }
                    json!({ "stopReason": "end_turn" })
                })
            }),
        );
        let (mut harness, _) = make(opencode(), fake.clone());
        harness.steer_wait = Duration::from_millis(150);
        let recorder = Recorder::new(|_| allow());
        let started = std::time::Instant::now();
        let result = harness
            .run(
                sonnet_run(&inbox),
                Arc::new(Named(recorder.clone())),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        assert_eq!(result.summary, "Added the footer.");
        // It waited out the answer, then gave the message as the next prompt.
        assert!(started.elapsed() >= Duration::from_millis(150));
        assert_eq!(steer_requests(&fake).len(), 1);
        let prompts = fake.prompts.lock().unwrap().clone();
        assert_eq!(prompts.len(), 2);
        assert_eq!(prompts[1], "Then the footer.");
        let events = recorder.events();
        assert!(events.contains(&delivered("m1", Delivery::FollowUp, Via::Prompt)));
        assert!(!events.contains(&delivered("m1", Delivery::FollowUp, Via::Steer)));
    }

    #[tokio::test]
    async fn drops_a_message_its_sender_took_back_before_the_agent_had_it() {
        let inbox = Arc::new(crate::inbox::Inbox::default());
        let script_inbox = inbox.clone();
        let fake = Arc::new(FakeAgent::new(Arc::new(move |c: AgentContext| {
            let inbox = script_inbox.clone();
            Box::pin(async move {
                if c.turn == 0 {
                    inbox.put(sent(
                        "m1",
                        "Then the changelog.",
                        "Alex Morgan",
                        crate::inbox::Delivery::FollowUp,
                    ));
                    inbox.remove("m1");
                }
                c.say("Done.", "msg_0");
                json!({ "stopReason": "end_turn" })
            })
        })));
        let (harness, _) = make(opencode(), fake.clone());
        let recorder = Recorder::new(|_| allow());
        let mut run = run(
            model(
                "anthropic",
                "claude-sonnet-5-5",
                Some("ofp_x"),
                Some("http://models"),
            ),
            base_rules(),
        );
        run.inbox = Some(inbox);
        let result = harness
            .run(
                run,
                Arc::new(Named(recorder.clone())),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        assert_eq!(fake.prompts.lock().unwrap().len(), 1);
        assert!(
            !recorder
                .events()
                .iter()
                .any(|event| matches!(event, HarnessEvent::MessageDelivered { .. }))
        );
    }

    #[tokio::test]
    async fn runs_the_instruction_over_acp_steps_approvals_and_text() {
        let fake = Arc::new(FakeAgent::new(Arc::new(|c: AgentContext| {
            Box::pin(async move {
                c.update(json!({ "sessionUpdate": "agent_thought_chunk", "content": { "type": "text", "text": "The date test" } }));
                c.update(json!({ "sessionUpdate": "agent_thought_chunk", "content": { "type": "text", "text": " fails." } }));
                // The whole plan each time; the same plan again sends nothing, and an empty
                // entry is no item of it.
                let plan = |second: &str| {
                    json!({ "sessionUpdate": "plan", "entries": [
                    { "content": "Run the tests", "priority": "high", "status": "in_progress" },
                    { "content": "Fix the date format", "priority": "medium", "status": second },
                    { "content": " ", "priority": "low", "status": "pending" },
                ] })
                };
                c.update(plan("pending"));
                c.update(plan("pending"));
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
                c.update(plan("completed"));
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
        let plan = |second: &'static str| {
            HarnessEvent::Plan(vec![
                crate::harness::PlanEntry {
                    content: "Run the tests".into(),
                    status: "in_progress",
                },
                crate::harness::PlanEntry {
                    content: "Fix the date format".into(),
                    status: second,
                },
            ])
        };
        assert_eq!(
            recorder.events(),
            vec![
                HarnessEvent::Thought("The date test".into()),
                HarnessEvent::Thought(" fails.".into()),
                plan("pending"),
                HarnessEvent::Delta("Let me run the tests. ".into()),
                started(
                    "shell",
                    "sandbox",
                    "Run npm test",
                    "call_0",
                    // This run copied nothing in, so its workdir (`cwd`) is no workspace path.
                    Value::Null
                ),
                finished("call_0", StepStatus::Ok, "Exited with code 1"),
                with_paths(
                    started(
                        "read_file",
                        "otterflo",
                        "Read /Engineering/notes.md",
                        "call_1",
                        json!({ "path": "/Engineering/notes.md" })
                    ),
                    &["/Engineering/notes.md"]
                ),
                with_paths(
                    finished("call_1", StepStatus::Ok, "Done"),
                    &["/Engineering/notes.md"]
                ),
                plan("completed"),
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
                // The person's own words, as the answer's reason.
                assert_eq!(
                    c.ask(shell()).await,
                    json!({
                        "outcome": { "outcome": "selected", "optionId": "reject" },
                        "_meta": { "otterflo": { "code": "denied", "reason": "Use the staging database instead." } }
                    })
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
        let fake = Arc::new(FakeAgent::new(Arc::new(move |c: AgentContext| {
            Box::pin(async move {
                if c.turn == 1 {
                    c.say("Skipped the tests.", "m1");
                    return json!({ "stopReason": "end_turn" });
                }
                c.tool(shell());
                let answer = c.ask(shell()).await;
                assert_eq!(answer["_meta"]["otterflo"]["code"], "expired");
                assert_eq!(answer["_meta"]["otterflo"]["reason"], carry_on);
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

    /// contracts/agent-runs.md, "Approvals": a no with nothing said, and the runner's own refusal
    /// once two cards went unanswered, each say why in the answer's `_meta.otterflo`.
    #[tokio::test]
    async fn says_why_in_the_answer_when_the_person_says_no_or_asks_are_refused_at_once() {
        for (decision, expected) in [
            (
                ApprovalDecision {
                    decision: Decision::Deny,
                    message: None,
                    expired: false,
                },
                json!({ "code": "denied", "reason": PERSON_SAID_NO }),
            ),
            (
                ApprovalDecision {
                    decision: Decision::Deny,
                    message: Some(crate::segment::refused_message()),
                    expired: true,
                },
                json!({ "code": "expired_limit", "reason": crate::segment::refused_message() }),
            ),
        ] {
            let answers: Arc<Mutex<Vec<Value>>> = Arc::default();
            let seen = answers.clone();
            let fake = Arc::new(FakeAgent::new(Arc::new(move |c: AgentContext| {
                let seen = seen.clone();
                Box::pin(async move {
                    if c.turn == 1 {
                        return json!({ "stopReason": "end_turn" });
                    }
                    c.tool(shell());
                    let answer = c.ask(shell()).await;
                    seen.lock().unwrap().push(answer);
                    json!({ "stopReason": "cancelled" })
                })
            })));
            let (harness, _) = make(opencode(), fake);
            let answer = decision.clone();
            let recorder = Recorder::new(move |_| Some(answer.clone()));
            harness
                .run(
                    run(
                        model("anthropic", "claude-opus-5-5", None, None),
                        base_rules(),
                    ),
                    recorder,
                    CancellationToken::new(),
                )
                .await;
            let answers = answers.lock().unwrap().clone();
            assert_eq!(answers[0]["outcome"]["optionId"], "reject");
            assert_eq!(answers[0]["_meta"]["otterflo"], expected);
        }
        // The reason goes beside the outcome, which stays as it was.
        assert_eq!(
            with_reason(
                json!({ "outcome": { "outcome": "cancelled" } }),
                refusal::RULE_OFF,
                OFF_REASON
            ),
            json!({ "outcome": { "outcome": "cancelled" }, "_meta": { "otterflo": { "code": "rule_off", "reason": OFF_REASON } } })
        );
    }

    #[tokio::test]
    async fn keeps_secrets_out_of_a_cards_input_and_a_steps_and_flags_a_card_cut_to_64_kib() {
        // The rule every card's input follows (packages/policy/README.md): the runner's used to
        // keep 2,000 characters of each string and never said it had cut one.
        let call = json!({ "toolCallId": "call_0", "name": "shell", "title": "curl", "kind": "execute", "status": "pending",
            "rawInput": { "command": "curl -d @body https://api.acme.example", "apiKey": "acme-key-1", "body": "x".repeat(70_000) } });
        let script = call.clone();
        let fake = Arc::new(FakeAgent::new(Arc::new(move |c: AgentContext| {
            let call = script.clone();
            Box::pin(async move {
                if c.turn == 1 {
                    return json!({ "stopReason": "end_turn" });
                }
                c.tool(call.clone());
                c.ask(call).await;
                json!({ "stopReason": "end_turn" })
            })
        })));
        let (harness, _) = make(opencode(), fake);
        let recorder = Recorder::new(|_| allow());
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
        let approvals = recorder.approvals.lock().unwrap().clone();
        let input = &approvals[0].input;
        assert_eq!(
            *input,
            Value::Object(otterflo_policy::redact_input(&call["rawInput"]))
        );
        assert_eq!(
            (
                &input["command"],
                &input["apiKey"],
                &input["inputTruncated"]
            ),
            (
                &json!("curl -d @body https://api.acme.example"),
                &json!("[removed]"),
                &json!(true)
            )
        );
        assert!(input.to_string().len() <= otterflo_policy::MAX_INPUT_BYTES);
        let step = recorder
            .events()
            .into_iter()
            .find_map(|event| match event {
                HarnessEvent::StepStarted { input, .. } => input,
                _ => None,
            })
            .unwrap();
        assert_eq!(step["apiKey"], "[removed]");
        assert_eq!(step["command"], "curl -d @body https://api.acme.example");
    }

    #[tokio::test]
    async fn rejects_tools_that_are_off_and_answers_later_requests_after_always_allow() {
        let fake = Arc::new(FakeAgent::new(Arc::new(|c: AgentContext| {
            Box::pin(async move {
                if c.turn == 1 {
                    return json!({ "stopReason": "end_turn" });
                }
                c.tool(shell());
                let answer = c.ask(shell()).await;
                assert_eq!(answer["outcome"]["optionId"], "reject");
                assert_eq!(
                    answer["_meta"],
                    json!({ "otterflo": { "code": "rule_off", "reason": OFF_REASON } })
                );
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
        assert!(fake.prompts.lock().unwrap()[1].contains(OFF_REASON));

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

    /// A planning run (contracts/agent-runs.md, "Plan first"): its config asks where the rules
    /// change at approval, and its rules now hold changes back until the approval's.
    fn planning_run() -> (HarnessRun, crate::rules::LiveRules, crate::rules::Rules) {
        let now = rules(&[("*", Ask), ("read", Allowed), ("shell", Off), ("edit", Off)]);
        let approved = rules(&[
            ("*", Ask),
            ("read", Allowed),
            ("shell", Allowed),
            ("edit", Ask),
        ]);
        let live = crate::rules::LiveRules::new(now.clone(), Some(approved.clone()));
        let run = HarnessRun {
            live_rules: Some(live.clone()),
            ..run(
                model("anthropic", "claude-opus-5-5", None, None),
                harness_rules(&crate::rules::planning_rules(&now, &approved)),
            )
        };
        (run, live, approved)
    }

    /// contracts/agent-runs.md, "Plan first": while the run plans, a change is refused in the
    /// plan's words, which the agent hears, at once while no approval can be on its way. Once its
    /// plan card was answered, the next call waits for the approval's rules, which let the same
    /// agent go on by them.
    #[tokio::test(start_paused = true)]
    async fn a_planning_run_holds_changes_back_until_its_plan_is_approved() {
        let (planning, live, approved) = planning_run();
        let fake = Arc::new(FakeAgent::new(Arc::new(move |c: AgentContext| {
            let (live, approved) = (live.clone(), approved.clone());
            Box::pin(async move {
                if c.turn == 0 {
                    c.tool(shell());
                    let asked = tokio::time::Instant::now();
                    let answer = c.ask(shell()).await;
                    assert_eq!(answer["outcome"]["optionId"], "reject");
                    // Why, for an agent that hears no follow-up before it goes on.
                    assert_eq!(
                        answer["_meta"],
                        json!({ "otterflo": { "code": "plan_pending", "reason": PLAN_REFUSAL } })
                    );
                    assert_eq!(asked.elapsed(), Duration::ZERO);
                    return json!({ "stopReason": "cancelled" });
                }
                // The plan card is answered, and the plan approved while the next command waits:
                // it runs, asking nobody.
                live.answered();
                let command = json!({ "toolCallId": "call_1", "name": "shell", "kind": "execute", "rawInput": { "command": "npm test" } });
                c.tool(command.clone());
                tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    live.set(approved);
                });
                let asked = tokio::time::Instant::now();
                let answer = c.ask(command).await;
                assert_eq!(answer["outcome"]["optionId"], "once");
                // An allowed call's answer carries no reason.
                assert!(answer.get("_meta").is_none(), "{answer}");
                assert!(asked.elapsed() < crate::rules::PLAN_WAIT);
                // An edit asks the person, as the approved rules say.
                let edit = json!({ "toolCallId": "call_2", "name": "edit", "kind": "edit", "rawInput": { "filePath": "/workspace/README.md" } });
                c.tool(edit.clone());
                assert_eq!(c.ask(edit).await["outcome"]["optionId"], "once");
                c.say("Fixed the test.", "m1");
                json!({ "stopReason": "end_turn" })
            })
        })));
        let (harness, _) = make(opencode(), fake.clone());
        let recorder = Recorder::new(|_| allow());
        let result = harness
            .run(planning, recorder.clone(), CancellationToken::new())
            .await;
        assert_eq!(
            (result.status, result.summary.as_str()),
            (Status::Finished, "Fixed the test.")
        );
        assert!(recorder.events().contains(&finished(
            "call_0",
            StepStatus::Denied,
            &format!("Denied: {PLAN_REFUSAL}")
        )));
        // ACP can't carry the reason: the agent hears it in its next prompt.
        let prompts = fake.prompts.lock().unwrap().clone();
        assert!(
            prompts[1].contains(&format!("- Run npm test: no. {PLAN_REFUSAL}")),
            "{}",
            prompts[1]
        );
        // It isn't told to give them up: they go once the plan is approved.
        assert!(
            !prompts[1].contains("Don't try those again"),
            "{}",
            prompts[1]
        );
        let approvals = recorder.approvals.lock().unwrap().clone();
        assert_eq!(approvals.len(), 1);
        assert_eq!(approvals[0].tool, "edit");
    }

    /// contracts/agent-runs.md, "Plan first", with the built-in agent, whose sandbox calls are
    /// named by `_meta.otterflo` (contracts/builtin-agent.md, "Sandbox tools"): its commands and
    /// edits wait for the plan as a coding agent's do, and go by the approved rules after it.
    #[tokio::test(start_paused = true)]
    async fn a_planning_run_holds_the_built_in_agents_sandbox_changes_back_until_its_plan_is_approved()
     {
        fn sandbox(id: &str, tool: &str, title: &str, input: Value) -> Value {
            json!({ "toolCallId": id, "title": title, "kind": "execute", "status": "pending", "rawInput": input,
                    "_meta": { "otterflo": { "tool": tool, "server": "sandbox" } } })
        }
        let (mut planning, live, approved) = planning_run();
        planning.run_file = Some(json!({ "version": 1 }));
        let fake = Arc::new(FakeAgent::new(Arc::new(move |c: AgentContext| {
            let (live, approved) = (live.clone(), approved.clone());
            Box::pin(async move {
                if c.turn == 0 {
                    let command = sandbox(
                        "call_0",
                        "shell",
                        "npm test",
                        json!({ "command": "npm test" }),
                    );
                    c.tool(command.clone());
                    let asked = tokio::time::Instant::now();
                    // The whole answer, as the agent reads it: refused, with plan first's own words
                    // for its model (apps/agent/src/__tests__/session.spec.ts reads this same JSON).
                    assert_eq!(
                        c.ask_as_built_in(command).await,
                        json!({
                            "outcome": { "outcome": "selected", "optionId": "reject_once" },
                            "_meta": { "otterflo": {
                                "code": "plan_pending",
                                "reason": "Changes wait until your plan is approved. If propose_plan already answered \"Approved. Go ahead.\", try again in a moment; if not, research with tools that only read, then call propose_plan."
                            } }
                        })
                    );
                    assert_eq!(asked.elapsed(), Duration::ZERO);
                    return json!({ "stopReason": "cancelled" });
                }
                // The plan card is answered, and the plan approved while the command waits.
                live.answered();
                let command = sandbox(
                    "call_1",
                    "shell",
                    "npm test",
                    json!({ "command": "npm test" }),
                );
                c.tool(command.clone());
                tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    live.set(approved);
                });
                assert_eq!(
                    c.ask_as_built_in(command).await,
                    json!({ "outcome": { "outcome": "selected", "optionId": "allow_once" } })
                );
                // An edit asks the person, as the approved rules say.
                let edit = sandbox(
                    "call_2",
                    "edit",
                    "Edit README.md",
                    json!({ "path": "/workspace/README.md" }),
                );
                c.tool(edit.clone());
                assert_eq!(
                    c.ask_as_built_in(edit).await["outcome"]["optionId"],
                    "allow_once"
                );
                c.say("Fixed the test.", "m1");
                json!({ "stopReason": "end_turn" })
            })
        })));
        let (harness, _) = make(crate::agents::otterflo_agent(), fake);
        let recorder = Recorder::new(|_| allow());
        let result = harness
            .run(planning, recorder.clone(), CancellationToken::new())
            .await;
        assert_eq!(
            (result.status, result.summary.as_str()),
            (Status::Finished, "Fixed the test.")
        );
        assert!(recorder.events().contains(&finished(
            "call_0",
            StepStatus::Denied,
            &format!("Denied: {PLAN_REFUSAL}")
        )));
        let approvals = recorder.approvals.lock().unwrap().clone();
        assert_eq!(
            approvals
                .iter()
                .map(|a| a.tool.as_str())
                .collect::<Vec<_>>(),
            ["edit"]
        );
    }

    /// A stop while a call waits for the plan's approval answers it canceled, as any stop does.
    #[tokio::test(start_paused = true)]
    async fn a_stop_while_a_call_waits_for_the_plan_answers_it_canceled() {
        let answered: Arc<Mutex<Option<Value>>> = Arc::default();
        let seen = answered.clone();
        let fake = Arc::new(FakeAgent::new(Arc::new(move |c: AgentContext| {
            let seen = seen.clone();
            Box::pin(async move {
                c.tool(shell());
                let outcome = c.ask(shell()).await;
                *seen.lock().unwrap() = Some(outcome);
                c.canceled.cancelled().await;
                json!({ "stopReason": "cancelled" })
            })
        })));
        let (harness, _) = make(opencode(), fake);
        let stop = CancellationToken::new();
        let stopper = stop.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(1)).await;
            stopper.cancel();
        });
        let (planning, live, _) = planning_run();
        // Its plan card was just answered, so the call waits for the approval's rules.
        live.answered();
        let recorder = Recorder::new(|_| allow());
        let result = harness.run(planning, recorder.clone(), stop).await;
        assert_eq!(result.status, Status::Stopped);
        assert_eq!(
            *answered.lock().unwrap(),
            Some(json!({ "outcome": { "outcome": "cancelled" } }))
        );
        assert!(recorder.approvals.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn cancels_on_a_stop_and_pending_permission_requests_get_canceled() {
        let answered: Arc<Mutex<Option<Value>>> = Arc::default();
        let seen = answered.clone();
        let fake = Arc::new(FakeAgent::new(Arc::new(move |c: AgentContext| {
            let seen = seen.clone();
            Box::pin(async move {
                c.tool(shell());
                let outcome = c.ask(shell()).await;
                *seen.lock().unwrap() = Some(outcome);
                c.canceled.cancelled().await;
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
        // Its thinking comes summarized, for the run's `thought.delta`.
        assert_eq!(settings["showThinkingSummaries"], true);
    }

    /// Claude Code on E2B (contracts/agent-runs.md, "Claude Code at sandbox start"): installed as
    /// root before the agent starts, and a run whose install fails ends before it, saying why.
    #[tokio::test]
    async fn installs_claude_code_before_it_starts_when_its_sandbox_lacks_it() {
        use crate::sandbox::testing::ROOT;
        for exit_code in [0, 1] {
            let fake = FakeAgent::new(Arc::new(|c: AgentContext| {
                Box::pin(async move {
                    c.say("Done.", "m");
                    json!({ "stopReason": "end_turn" })
                })
            }));
            *fake.config_options.lock().unwrap() = json!([{ "id": "mode", "category": "mode", "type": "select", "currentValue": "auto", "options": [{ "value": "default" }, { "value": "auto" }] }]);
            let fake = Arc::new(fake);
            let provider = Arc::new(FakeProvider::default());
            let spawning = fake.clone();
            *provider.configure.lock().unwrap() = Box::new(move |sandbox| {
                let fake = spawning.clone();
                *sandbox.on_spawn.lock().unwrap() = Some(Box::new(move |_, _| fake.process()));
                *sandbox.on_exec.lock().unwrap() = Some(Box::new(move |command, _| {
                    (command.first().map(String::as_str) == Some(ROOT)).then(|| {
                        crate::sandbox::ExecResult {
                            exit_code,
                            stdout: Vec::new(),
                            stderr: "npm error code ETIMEDOUT".into(),
                            truncated: false,
                        }
                    })
                }));
            });
            let harness = AcpHarness {
                agent: AcpAgent {
                    install: crate::agent_install::at_start("claude-code", true),
                    ..claude_code()
                },
                provider: provider.clone(),
                stop_timeout: Duration::from_millis(300),
                steer_wait: STEER_WAIT,
            };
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
            let sandbox = provider.sandbox();
            let installs = sandbox
                .execs
                .lock()
                .unwrap()
                .iter()
                .filter(|command| command.first().map(String::as_str) == Some(ROOT))
                .count();
            assert_eq!(installs, 1);
            if exit_code == 0 {
                assert_eq!(result.status, Status::Finished, "{}", result.summary);
                assert_eq!(sandbox.spawns.lock().unwrap().len(), 1);
            } else {
                assert_eq!(result.status, Status::Failed);
                assert_eq!(
                    result.summary,
                    "The run failed: Claude Code couldn't be installed in the sandbox: npm ci failed (exit 1): npm error code ETIMEDOUT"
                );
                assert!(sandbox.spawns.lock().unwrap().is_empty());
                assert!(
                    sandbox
                        .text("/etc/claude-code/managed-settings.json")
                        .is_none()
                );
            }
        }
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
            steer_wait: STEER_WAIT,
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
            steer_wait: STEER_WAIT,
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
            steer_wait: STEER_WAIT,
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

    #[tokio::test]
    async fn gives_the_agents_process_the_runs_secrets_without_replacing_its_own_variables() {
        let fake = Arc::new(FakeAgent::new(Arc::new(|c: AgentContext| {
            Box::pin(async move {
                c.say("Done.", "m");
                json!({ "stopReason": "end_turn" })
            })
        })));
        let (harness, provider) = make(opencode(), fake);
        let run = crate::harness::HarnessRun {
            run_id: "run-with-secrets".into(),
            ..run(
                model(
                    "anthropic",
                    "claude-opus-5-5",
                    Some("ofp_x"),
                    Some("http://models"),
                ),
                base_rules(),
            )
        };
        // contracts/secrets.md: the agent's own variables win over a secret's.
        crate::secrets::register(
            &run.run_id,
            vec![
                ("STRIPE_SECRET_KEY".into(), "sk_test_acme_0123456789".into()),
                ("OPENCODE_CONFIG".into(), "/tmp/not-this.json".into()),
            ],
        );
        let result = harness
            .run(
                run.clone(),
                Recorder::new(|_| allow()),
                CancellationToken::new(),
            )
            .await;
        crate::secrets::forget(&run.run_id);
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        let env = provider.sandbox().spawns.lock().unwrap()[0].2.clone();
        assert_eq!(
            env.get("STRIPE_SECRET_KEY").map(String::as_str),
            Some("sk_test_acme_0123456789")
        );
        assert_eq!(
            env.get("OPENCODE_CONFIG").map(String::as_str),
            Some("/etc/otterflo/run/opencode.json")
        );
        // The agent's process only: never the sandbox's own configuration.
        let created = provider.created.lock().unwrap();
        assert!(!created[0].0.env.contains_key("STRIPE_SECRET_KEY"));
    }

    // --- A lead's and a helper's turns (contracts/agent-swarms.md, "Runner protocol") -----------

    /// The API's side of a run's turns, scripted: what `turn-ended` answers, in order (finish once
    /// they run out), and the cuts that reach the turns, each after its delay.
    #[derive(Default)]
    struct ScriptedTurns {
        first: u64,
        answers: Mutex<std::collections::VecDeque<crate::api::TurnAnswer>>,
        cuts: Mutex<std::collections::VecDeque<(Duration, crate::turns::Cut)>>,
        ended: Mutex<Vec<(u64, String, Option<String>)>>,
        began: Mutex<Vec<bool>>,
    }

    impl ScriptedTurns {
        fn new(first: u64, answers: Vec<crate::api::TurnAnswer>) -> Arc<ScriptedTurns> {
            Arc::new(ScriptedTurns {
                first,
                answers: Mutex::new(answers.into()),
                ..ScriptedTurns::default()
            })
        }
        fn cut_after(&self, after: Duration, cut: crate::turns::Cut) {
            self.cuts.lock().unwrap().push_back((after, cut));
        }
        fn ended(&self) -> Vec<(u64, String, Option<String>)> {
            self.ended.lock().unwrap().clone()
        }
    }

    #[async_trait]
    impl crate::turns::Turns for ScriptedTurns {
        fn first(&self) -> u64 {
            self.first
        }
        fn begin(&self, prompted: bool) {
            self.began.lock().unwrap().push(prompted);
        }
        async fn cut(&self) -> crate::turns::Cut {
            let next = self.cuts.lock().unwrap().pop_front();
            match next {
                Some((after, cut)) => {
                    tokio::time::sleep(after).await;
                    cut
                }
                None => futures::future::pending().await,
            }
        }
        async fn ended(
            &self,
            turn: u64,
            stop_reason: &str,
            summary: Option<String>,
        ) -> crate::api::TurnAnswer {
            self.ended
                .lock()
                .unwrap()
                .push((turn, stop_reason.into(), summary));
            self.answers
                .lock()
                .unwrap()
                .pop_front()
                .unwrap_or(crate::api::TurnAnswer::Finish)
        }
    }

    fn lead() -> crate::protocol::SwarmContext {
        crate::protocol::SwarmContext {
            role: "lead".into(),
            depth: 0,
            can_start_helpers: true,
            helper: None,
            wake: None,
        }
    }

    fn helper() -> crate::protocol::SwarmContext {
        crate::protocol::SwarmContext {
            role: "helper".into(),
            depth: 1,
            can_start_helpers: false,
            helper: Some(crate::protocol::SwarmHelper {
                lead_agent: "Claude Code".into(),
                scope: crate::protocol::HelperScope {
                    write: vec!["/Engineering/web/src/pricing".into()],
                    shared: Vec::new(),
                },
                combine: "lead_branch".into(),
            }),
            wake: None,
        }
    }

    fn swarm_run(
        turns: Arc<ScriptedTurns>,
        context: crate::protocol::SwarmContext,
        history: Vec<crate::protocol::HistoryMessage>,
    ) -> HarnessRun {
        HarnessRun {
            swarm: Some(crate::harness::RunSwarm {
                context,
                turns,
                history,
            }),
            ..run(
                model("anthropic", "claude-opus-5-5", Some("ofp_x"), None),
                base_rules(),
            )
        }
    }

    fn session_methods(fake: &FakeAgent) -> Vec<String> {
        fake.received
            .lock()
            .unwrap()
            .iter()
            .map(|(m, _)| m.clone())
            .filter(|m| m.starts_with("session/") && m != "session/set_config_option")
            .collect()
    }

    fn turn(turn: u64, stop_reason: &str, said: Option<&str>) -> (u64, String, Option<String>) {
        (turn, stop_reason.into(), said.map(str::to_string))
    }

    /// contracts/agent-swarms.md, "Runner protocol": a turn's end goes to the API, and its
    /// `prompt` answer is the next prompt in the same session; a run without `swarm` never asks.
    #[tokio::test]
    async fn a_leads_turn_ends_and_the_api_prompts_it_again_in_the_same_session() {
        let fake = Arc::new(FakeAgent::new(Arc::new(|c: AgentContext| {
            Box::pin(async move {
                let said = if c.turn == 0 {
                    "Started 2 helpers."
                } else {
                    "Combined what they did."
                };
                c.say(said, &format!("msg_{}", c.turn));
                json!({ "stopReason": "end_turn" })
            })
        })));
        let (harness, _) = make(opencode(), fake.clone());
        let turns = ScriptedTurns::new(
            1,
            vec![crate::api::TurnAnswer::Prompt(
                "Your helpers have news.".into(),
            )],
        );
        let recorder = Recorder::new(|_| allow());
        let result = harness
            .run(
                swarm_run(turns.clone(), lead(), Vec::new()),
                recorder.clone(),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        assert_eq!(result.summary, "Combined what they did.");
        assert_eq!(
            *fake.prompts.lock().unwrap(),
            ["Fix the failing test.", "Your helpers have news."]
        );
        assert_eq!(
            session_methods(&fake),
            ["session/new", "session/prompt", "session/prompt"]
        );
        assert_eq!(
            turns.ended(),
            [
                turn(1, "end_turn", Some("Started 2 helpers.")),
                turn(2, "end_turn", Some("Combined what they did.")),
            ]
        );
        assert_eq!(*turns.began.lock().unwrap(), [false, true]);
    }

    /// The spike folded in (contracts/agent-swarms.md, "Waiting and waking"), with Claude Code's
    /// and OpenCode's ways as scripted adapters: a lead's turn ends while its helpers work, so it
    /// parks with its sandbox kept for its session; woken, the next claim loads the agent's own
    /// session in the same sandbox, replays none of it, and prompts it with the wake's text.
    #[tokio::test]
    async fn parks_a_lead_then_wakes_it_in_its_loaded_session_for_claude_code_and_opencode() {
        for agent in [claude_code(), opencode()] {
            let name = agent.name;
            // Each claim starts the agent's process again: its prompts are counted across them.
            let prompted = Arc::new(AtomicU64::new(0));
            let fake = FakeAgent::new(Arc::new(move |c: AgentContext| {
                let first = prompted.fetch_add(1, Ordering::SeqCst) == 0;
                Box::pin(async move {
                    let said = if first {
                        "Started 3 helpers; waiting for them."
                    } else {
                        "All three are back: combined."
                    };
                    c.say(said, &format!("msg_{}", c.turn));
                    json!({ "stopReason": "end_turn" })
                })
            }));
            if name == "Claude Code" {
                *fake.config_options.lock().unwrap() = json!([{ "id": "mode", "category": "mode", "type": "select", "currentValue": "auto", "options": [{ "value": "default" }, { "value": "auto" }] }]);
            }
            let fake = Arc::new(fake);
            let (harness, provider) = make(agent, fake.clone());
            let store = Arc::new(crate::sessions::MemorySessionStore::default());
            let sessions = crate::sessions::tests::sessions(
                &provider,
                &store,
                crate::sessions::DEFAULT_SETTINGS,
            );
            let reference = crate::sessions::SessionRef {
                id: "s-lead".into(),
                key: "task:w:DEV-12:u-1".into(),
            };
            let with_session = |run: HarnessRun| HarnessRun {
                session: Some(crate::sessions::RunSession::new(
                    reference.clone(),
                    sessions.clone(),
                )),
                ..run
            };

            // Its first claim: the turn ends while the helpers work, and the API says park.
            let turns = ScriptedTurns::new(1, vec![crate::api::TurnAnswer::Park]);
            let result = harness
                .run(
                    with_session(swarm_run(turns.clone(), lead(), Vec::new())),
                    Recorder::new(|_| allow()),
                    CancellationToken::new(),
                )
                .await;
            assert_eq!(result.status, Status::Parked, "{name}: {}", result.summary);
            assert_eq!(
                turns.ended(),
                [turn(
                    1,
                    "end_turn",
                    Some("Started 3 helpers; waiting for them.")
                )],
                "{name}"
            );
            // Its sandbox stays with its session, which keeps the agent's session and doesn't
            // expire while the lead waits.
            let record = store.records.lock().unwrap()[&reference.key].clone();
            assert_eq!(record.agent_session.as_deref(), Some("sess_1"), "{name}");
            assert!(record.waiting_until.is_some(), "{name}");
            assert!(!*provider.sandbox().stopped.lock().unwrap(), "{name}");

            // Woken: the same run's next claim, at the wake's turn.
            fake.received.lock().unwrap().clear();
            fake.prompts.lock().unwrap().clear();
            let wake = crate::protocol::SwarmWake {
                reason: "helpers".into(),
                text: "Your helpers have news.\n\nDEV-13 \"Pricing table\" finished.".into(),
                turn: 2,
            };
            let woken = crate::protocol::SwarmContext {
                wake: Some(wake.clone()),
                ..lead()
            };
            let turns = ScriptedTurns::new(2, Vec::new());
            let recorder = Recorder::new(|_| allow());
            let result = harness
                .run(
                    with_session(swarm_run(turns.clone(), woken, Vec::new())),
                    recorder.clone(),
                    CancellationToken::new(),
                )
                .await;
            assert_eq!(
                result.status,
                Status::Finished,
                "{name}: {}",
                result.summary
            );
            assert_eq!(
                session_methods(&fake),
                ["session/load", "session/prompt"],
                "{name}"
            );
            assert_eq!(
                *fake.prompts.lock().unwrap(),
                std::slice::from_ref(&wake.text),
                "{name}"
            );
            assert_eq!(
                recorder.events(),
                vec![HarnessEvent::Delta("All three are back: combined.".into())],
                "{name}: the replay of the loaded session is not this claim's"
            );
            assert_eq!(
                turns.ended(),
                [turn(2, "end_turn", Some("All three are back: combined."))],
                "{name}"
            );
            assert_eq!(provider.created.lock().unwrap().len(), 1, "{name}");
            let record = store.records.lock().unwrap()[&reference.key].clone();
            assert_eq!(record.waiting_until, None, "{name}");
        }
    }

    /// An agent that can't load its session (gone, or none to load: the built-in agent and
    /// others) starts a new one, and hears the run so far from `history` before the wake.
    #[tokio::test]
    async fn a_woken_lead_whose_session_cant_be_loaded_hears_the_run_so_far_first() {
        let fake = Arc::new(FakeAgent::new(Arc::new(|c: AgentContext| {
            Box::pin(async move {
                c.say("Combined.", "msg_0");
                json!({ "stopReason": "end_turn" })
            })
        })));
        let (harness, _) = make(opencode(), fake.clone());
        let history = vec![
            crate::protocol::HistoryMessage {
                role: "user".into(),
                content: "Rebuild the pricing page.".into(),
                name: "Alex Morgan".into(),
            },
            crate::protocol::HistoryMessage {
                role: "assistant".into(),
                content: "Started 3 helpers.\n\nSteps: start_helpers".into(),
                name: "OpenCode".into(),
            },
        ];
        let woken = crate::protocol::SwarmContext {
            wake: Some(crate::protocol::SwarmWake {
                reason: "message".into(),
                text: "Alex Morgan sent a message while you waited:\n\nHow is it going?".into(),
                turn: 3,
            }),
            ..lead()
        };
        let turns = ScriptedTurns::new(3, Vec::new());
        let result = harness
            .run(
                swarm_run(turns.clone(), woken, history),
                Recorder::new(|_| allow()),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        assert_eq!(session_methods(&fake), ["session/new", "session/prompt"]);
        assert_eq!(
            fake.prompts.lock().unwrap()[0],
            "Your earlier session couldn't be loaded, so here is this run so far:\n\nAlex Morgan: Rebuild the pricing page.\n\nOpenCode: Started 3 helpers.\n\nSteps: start_helpers\n\n---\n\nAlex Morgan sent a message while you waited:\n\nHow is it going?"
        );
        assert_eq!(turns.ended(), [turn(3, "end_turn", Some("Combined."))]);
    }

    /// `steer`: a lead's `message_helper` with `interrupt` ends the helper's turn now (its card
    /// waiting answers `cancelled`), and the lead's message is its next prompt. The run isn't
    /// stopped: it finishes once the API has nothing more.
    #[tokio::test]
    async fn a_steer_ends_a_helpers_turn_now_and_the_leads_message_is_its_next_prompt() {
        let asked: Arc<Mutex<Option<Value>>> = Arc::default();
        let seen = asked.clone();
        let fake = Arc::new(FakeAgent::new(Arc::new(move |c: AgentContext| {
            let seen = seen.clone();
            Box::pin(async move {
                if c.turn == 0 {
                    c.say("Working on the table.", "msg_0");
                    c.tool(shell());
                    let outcome = c.ask(shell()).await;
                    *seen.lock().unwrap() = Some(outcome);
                    c.canceled.cancelled().await;
                    return json!({ "stopReason": "cancelled" });
                }
                c.say("Switched to the monthly prices.", "msg_1");
                json!({ "stopReason": "end_turn" })
            })
        })));
        let (harness, _) = make(opencode(), fake.clone());
        let turns = ScriptedTurns::new(
            1,
            vec![crate::api::TurnAnswer::Prompt(
                "Claude Code (lead) says:\n\nUse the monthly prices.".into(),
            )],
        );
        turns.cut_after(Duration::from_millis(100), crate::turns::Cut::Steer);
        let result = harness
            .run(
                swarm_run(turns.clone(), helper(), Vec::new()),
                Recorder::hanging(),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        assert_eq!(
            *asked.lock().unwrap(),
            Some(json!({ "outcome": { "outcome": "cancelled" } }))
        );
        assert!(
            fake.received
                .lock()
                .unwrap()
                .iter()
                .any(|(m, _)| m == "session/cancel")
        );
        // The cut turn said nothing after its last step: its summary is none.
        assert_eq!(
            turns.ended(),
            [
                turn(1, "cancelled", None),
                turn(2, "end_turn", Some("Switched to the monthly prices.")),
            ]
        );
        assert_eq!(
            fake.prompts.lock().unwrap()[1],
            "Claude Code (lead) says:\n\nUse the monthly prices."
        );
    }

    /// `yield`: a lead told to wait (its wait_for_helpers answered `yield`) that keeps working
    /// has its turn ended, and parks; a yield reaching a turn that never called
    /// wait_for_helpers is another turn's, and is dropped.
    #[tokio::test]
    async fn a_yield_ends_a_turn_that_waited_for_helpers_and_another_turns_is_dropped() {
        let fake = Arc::new(FakeAgent::new(Arc::new(|c: AgentContext| {
            Box::pin(async move {
                c.tool(json!({ "toolCallId": "call_w", "name": "otterflo_wait_for_helpers", "title": "otterflo_wait_for_helpers", "kind": "other", "status": "in_progress", "rawInput": {} }));
                c.update(json!({ "sessionUpdate": "tool_call_update", "toolCallId": "call_w", "status": "completed" }));
                c.say("Let me check on them again.", "msg_0");
                // Keeps polling instead of ending its turn.
                c.canceled.cancelled().await;
                json!({ "stopReason": "cancelled" })
            })
        })));
        let (harness, _) = make(opencode(), fake.clone());
        let turns = ScriptedTurns::new(1, vec![crate::api::TurnAnswer::Park]);
        turns.cut_after(Duration::from_millis(50), crate::turns::Cut::Yield);
        let result = harness
            .run(
                swarm_run(turns.clone(), lead(), Vec::new()),
                Recorder::new(|_| allow()),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(result.status, Status::Parked, "{}", result.summary);
        assert_eq!(
            turns.ended(),
            [turn(1, "cancelled", Some("Let me check on them again."))]
        );

        // A turn that never waited: the yield is dropped, and the turn ends on its own.
        let fake = Arc::new(FakeAgent::new(Arc::new(|c: AgentContext| {
            Box::pin(async move {
                tokio::time::sleep(Duration::from_millis(200)).await;
                c.say("Done with the copy.", "msg_0");
                json!({ "stopReason": "end_turn" })
            })
        })));
        let (harness, _) = make(opencode(), fake.clone());
        let turns = ScriptedTurns::new(1, Vec::new());
        turns.cut_after(Duration::from_millis(20), crate::turns::Cut::Yield);
        let result = harness
            .run(
                swarm_run(turns.clone(), lead(), Vec::new()),
                Recorder::new(|_| allow()),
                CancellationToken::new(),
            )
            .await;
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        assert!(
            !fake
                .received
                .lock()
                .unwrap()
                .iter()
                .any(|(m, _)| m == "session/cancel")
        );
        assert_eq!(
            turns.ended(),
            [turn(1, "end_turn", Some("Done with the copy."))]
        );
    }

    /// A stop while the API decides a turn: the run stops, whatever the answer.
    #[tokio::test]
    async fn a_run_stopped_at_its_turns_end_stops() {
        struct Stopping(CancellationToken);
        #[async_trait]
        impl crate::turns::Turns for Stopping {
            fn first(&self) -> u64 {
                1
            }
            fn begin(&self, _prompted: bool) {}
            async fn cut(&self) -> crate::turns::Cut {
                futures::future::pending().await
            }
            async fn ended(&self, _: u64, _: &str, _: Option<String>) -> crate::api::TurnAnswer {
                self.0.cancel();
                crate::api::TurnAnswer::Prompt("More.".into())
            }
        }
        let fake = Arc::new(FakeAgent::new(Arc::new(|c: AgentContext| {
            Box::pin(async move {
                c.say("One.", "msg_0");
                json!({ "stopReason": "end_turn" })
            })
        })));
        let (harness, _) = make(opencode(), fake.clone());
        let stop = CancellationToken::new();
        let run = HarnessRun {
            swarm: Some(crate::harness::RunSwarm {
                context: lead(),
                turns: Arc::new(Stopping(stop.clone())),
                history: Vec::new(),
            }),
            ..run(
                model("anthropic", "claude-opus-5-5", Some("ofp_x"), None),
                base_rules(),
            )
        };
        let result = harness.run(run, Recorder::new(|_| allow()), stop).await;
        assert_eq!(result.status, Status::Stopped);
        assert_eq!(fake.prompts.lock().unwrap().len(), 1);
    }
}
