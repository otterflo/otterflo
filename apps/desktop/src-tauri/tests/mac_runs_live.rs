//! "Run my tasks on this Mac" against the dev stack (`make up`; contracts/desktop.md, "Run my
//! tasks on this Mac"): a new person signs in the way the app does, turns it on for their
//! workspace, starts a task run on their Mac, and the app's own code runs it with a scripted
//! stand-in for Claude Code's ACP adapter (`OTTERFLO_CLAUDE_ACP`), never the real `claude` and
//! never a model: the run's text, its approval card (answered as the person), its edit recorded
//! as Claude Code's, Otterflo's MCP server reached with the run's token and lease, and its end.
//!
//! Without the stack it says so and passes; so it does while the API has no personal runners.
//! It needs `node` on `PATH` for the scripted adapter.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use base64::Engine as _;
use otterflo_desktop::accounts::keychain::MemoryStore;
use otterflo_desktop::claude_code::account;
use otterflo_desktop::mac_runs::{ClaudeInfo, Host, MacRuns};
use serde_json::{Value, json};
use sha2::Digest;

const API: &str = "http://api.otterflo.localhost:4300";
const WEB: &str = "http://app.otterflo.localhost:4300";
const DEVICE: &str = "Alex’s Mac";

/// The stand-in for `claude-agent-acp`: ACP over stdio, one scripted turn. It checks the run's MCP
/// server with the headers it was given, and writes what it saw to `$FAKE_ACP_RESULTS`.
const FAKE_ADAPTER: &str = r#"#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
const readline = require("readline");
const results = process.env.FAKE_ACP_RESULTS;
const seen = { cwd: process.cwd(), claude: process.env.CLAUDE_CODE_EXECUTABLE || null, mcpStatus: null, mcpServers: null };
const save = () => fs.writeFileSync(results, JSON.stringify(seen));
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
const waiting = new Map();
let nextId = 100;
const ask = (method, params) => new Promise((resolve) => { const id = nextId++; waiting.set(id, resolve); send({ id, method, params }); });
const update = (update) => send({ method: "session/update", params: { sessionId: "s1", update } });
let promptId = null;
const handlers = {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: { loadSession: false, mcpCapabilities: { http: true } }, authMethods: [] }),
  "session/new": async (params) => {
    seen.mcpServers = params.mcpServers.map((server) => ({ name: server.name, url: server.url, headers: server.headers.map((h) => h.name) }));
    const server = params.mcpServers[0];
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
    for (const header of server.headers) headers[header.name] = header.value;
    try {
      const response = await fetch(server.url, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake-claude-code", version: "1" } } }) });
      seen.mcpStatus = response.status;
    } catch (error) {
      seen.mcpStatus = String(error);
    }
    save();
    return { sessionId: "s1", modes: { currentModeId: "auto", availableModes: [{ id: "default", name: "Default" }, { id: "auto", name: "Auto" }] } };
  },
  "session/set_mode": () => ({}),
  "session/prompt": async (params, id) => {
    promptId = id;
    const file = path.join(process.cwd(), "notes.md");
    update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Reading the task." } });
    const call = { toolCallId: "t1", kind: "edit", title: "Write notes.md", status: "pending", locations: [{ path: file }], rawInput: { file_path: file, content: "Notes" } };
    update({ sessionUpdate: "tool_call", ...call });
    const answer = await ask("session/request_permission", { sessionId: "s1", toolCall: call, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "reject", name: "Reject", kind: "reject_once" }] });
    if (answer && answer.outcome && answer.outcome.optionId === "allow") {
      fs.writeFileSync(file, "Notes from Claude Code on this Mac.\n");
      update({ sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed", content: [{ type: "diff", path: file, newText: "Notes from Claude Code on this Mac.\n" }] });
      update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Wrote notes.md." } });
    }
    return { stopReason: "end_turn", usage: { inputTokens: 42, outputTokens: 7 } };
  },
};
readline.createInterface({ input: process.stdin }).on("line", async (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.method === "session/cancel") { if (promptId !== null) send({ id: promptId, result: { stopReason: "cancelled" } }); return; }
  if (message.method && message.id !== undefined) {
    const handler = handlers[message.method];
    if (!handler) return send({ id: message.id, error: { code: -32601, message: "No " + message.method } });
    send({ id: message.id, result: await handler(message.params, message.id) });
  } else if (message.id !== undefined && waiting.has(message.id)) {
    waiting.get(message.id)(message.result);
    waiting.delete(message.id);
  }
});
"#;

struct Person {
    api: String,
    web: String,
    cookie: String,
    user_id: String,
    workspace_id: String,
    marketing: String,
    http: reqwest::Client,
}

fn unique() -> String {
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    format!("{nanos:x}{}", std::process::id())
}

impl Person {
    async fn sign_up() -> Option<Self> {
        let api = std::env::var("OTTERFLO_API_URL").unwrap_or_else(|_| API.into());
        let web = std::env::var("OTTERFLO_WEB_URL").unwrap_or_else(|_| WEB.into());
        let http = reqwest::Client::builder().timeout(Duration::from_secs(60)).build().unwrap();
        let healthy = http.get(format!("{api}/health")).timeout(Duration::from_secs(3)).send().await.is_ok_and(|r| r.status().is_success());
        if !healthy {
            eprintln!("skipping: the dev stack isn't running at {api} (make up)");
            return None;
        }
        let email = format!("mac-runs-test-{}@example.com", unique());
        let response = http
            .post(format!("{api}/api/auth/sign-up/email"))
            .header("origin", &web)
            .json(&json!({ "name": "Alex Morgan", "email": email, "password": "correct-horse-battery-staple" }))
            .send()
            .await
            .unwrap();
        assert!(response.status().is_success(), "sign up: {}", response.status());
        let cookie = response
            .headers()
            .get_all("set-cookie")
            .iter()
            .filter_map(|v| v.to_str().ok())
            .find(|v| v.contains("session_token="))
            .and_then(|v| v.split(';').next())
            .unwrap()
            .to_string();
        let mut person = Self { api, web, cookie, user_id: String::new(), workspace_id: String::new(), marketing: String::new(), http };
        let workspace = person.call("POST", "/v1/workspaces", Some(json!({ "name": "Acme" }))).await.1;
        person.workspace_id = workspace["id"].as_str().unwrap().to_string();
        let ws = person.workspace_id.clone();
        let marketing = person.call("POST", &format!("/v1/workspaces/{ws}/teams"), Some(json!({ "name": "Marketing", "color": "indigo" }))).await.1;
        person.marketing = marketing["id"].as_str().unwrap().to_string();
        person.user_id = person.call("GET", "/v1/me", None).await.1["user"]["id"].as_str().unwrap().to_string();
        Some(person)
    }

    /// A call with the browser session: its status and body.
    async fn call(&self, method: &str, path: &str, body: Option<Value>) -> (u16, Value) {
        let mut request =
            self.http.request(method.parse().unwrap(), format!("{}{path}", self.api)).header("origin", &self.web).header("cookie", &self.cookie);
        if let Some(body) = body {
            request = request.json(&body);
        }
        let response = request.send().await.unwrap();
        let status = response.status().as_u16();
        let text = response.text().await.unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::Null))
    }

    /// A desktop session, as the app gets one (contracts/desktop.md, "Signing in").
    async fn desktop_token(&self) -> String {
        let verifier = format!("{}{}", unique(), "-otterflo-mac-runs-test-verifier-0123456789");
        let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(sha2::Sha256::digest(verifier.as_bytes()));
        let (status, grant) = self.call("POST", "/v1/desktop/grants", Some(json!({ "challenge": challenge, "device": DEVICE }))).await;
        assert_eq!(status, 201, "grant: {grant}");
        let response = self
            .http
            .post(format!("{}/v1/desktop/token", self.api))
            .header("user-agent", "Otterflo/0.0.1 (macOS; tests)")
            .json(&json!({ "code": grant["code"], "verifier": verifier }))
            .send()
            .await
            .unwrap();
        assert!(response.status().is_success(), "desktop token: {}", response.status());
        response.json::<Value>().await.unwrap()["token"].as_str().unwrap().to_string()
    }
}

/// The app around the manager: one account, the workspace in a temporary folder, the scripted
/// adapter, and the edits it records.
struct TestHost {
    user_id: String,
    session: String,
    root: PathBuf,
    claude: PathBuf,
    edits: Mutex<Vec<PathBuf>>,
}

#[async_trait]
impl Host for TestHost {
    fn owner(&self, _workspace_id: &str, _user_id: Option<&str>) -> Option<String> {
        Some(self.user_id.clone())
    }
    fn session(&self, _user_id: &str) -> Option<String> {
        Some(self.session.clone())
    }
    async fn root(&self, _user_id: &str, _workspace_id: &str) -> Option<PathBuf> {
        Some(self.root.clone())
    }
    fn edited(&self, path: &Path, _session: Option<&str>) {
        self.edits.lock().unwrap().push(path.to_path_buf());
    }
    fn changed(&self) {}
    async fn claude(&self) -> ClaudeInfo {
        // The app's own lookup, which takes OTTERFLO_CLAUDE_ACP in a debug build.
        let path_var = std::env::var("PATH").ok();
        ClaudeInfo {
            claude: Some(self.claude.clone()),
            version: Some("2.1.323".into()),
            adapter: account::find_adapter(path_var.as_deref(), Some(&self.claude)),
            path_var,
            plan: Some("Max".into()),
            email: Some("alex@acme.example".into()),
        }
    }
}

async fn eventually<T, F, Fut>(seconds: u64, mut check: F) -> Option<T>
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Option<T>>,
{
    let deadline = tokio::time::Instant::now() + Duration::from_secs(seconds);
    while tokio::time::Instant::now() < deadline {
        if let Some(found) = check().await {
            return Some(found);
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    None
}

fn executable(path: &Path, text: &str) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::write(path, text).unwrap();
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_task_run_on_this_mac_runs_with_the_persons_claude_code_against_the_dev_stack() {
    let Some(person) = Person::sign_up().await else { return };
    let ws = person.workspace_id.clone();
    let (status, _) = person.call("GET", &format!("/v1/workspaces/{ws}/runners/mine"), None).await;
    if status == 404 {
        eprintln!("skipping: the API at {} has no personal runners yet (GET /v1/workspaces/:id/runners/mine answers 404)", person.api);
        return;
    }
    if std::process::Command::new("node").arg("--version").output().is_err() {
        eprintln!("skipping: the scripted adapter needs node on PATH");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("Code/acme");
    std::fs::create_dir_all(root.join("Marketing")).unwrap();
    let bin = dir.path().join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    // A `claude` that must never run: the adapter only gets its path.
    let claude = bin.join("claude");
    executable(&claude, "#!/bin/sh\necho 'the real claude must not run in this test' >&2\nexit 3\n");
    let adapter = bin.join("fake-claude-agent-acp");
    executable(&adapter, FAKE_ADAPTER);
    let results = dir.path().join("adapter-saw.json");
    // SAFETY: set before the manager starts any process, in this test's own process.
    unsafe {
        std::env::set_var("OTTERFLO_CLAUDE_ACP", &adapter);
        std::env::set_var("FAKE_ACP_RESULTS", &results);
    }

    let host = Arc::new(TestHost {
        user_id: person.user_id.clone(),
        session: person.desktop_token().await,
        root: root.clone(),
        claude: claude.clone(),
        edits: Mutex::new(Vec::new()),
    });
    let macs = MacRuns::new(
        url::Url::parse(&person.api).unwrap(),
        "Otterflo/0.0.1 (macOS; tests)",
        DEVICE,
        &dir.path().join("data"),
        Arc::new(MemoryStore::default()),
    )
    .unwrap();
    macs.start(host.clone()).await;

    // D19: turned on, it makes this Mac in the workspace and dials out.
    let view = macs.set(&ws, true, Some(&person.user_id)).await.unwrap_or_else(|error| panic!("turning it on: {} {}", error.code, error.message));
    assert!(view.on);
    assert!(view.claude_code.adapter);
    let runner_id = view.runner_id.clone().unwrap();
    assert!(eventually(20, || async { (macs.view(&ws, None).unwrap().state == "online").then_some(()) }).await.is_some(), "it came online");
    let (_, mine) = person.call("GET", &format!("/v1/workspaces/{ws}/runners/mine"), None).await;
    assert_eq!(mine[0]["id"], json!(runner_id));
    assert_eq!(mine[0]["claudeCode"]["plan"], "Max");

    // A task run sent to this Mac.
    let (status, task) = person
        .call("POST", &format!("/v1/workspaces/{ws}/tasks"), Some(json!({ "teamId": person.marketing, "title": "Write the launch notes" })))
        .await;
    assert_eq!(status, 201, "task: {task}");
    let task_id = task["id"].as_str().unwrap().to_string();
    let (status, run) = person
        .call(
            "POST",
            &format!("/v1/tasks/{task_id}/runs?workspaceId={ws}"),
            Some(json!({ "agent": "claude-code", "where": format!("mac:{runner_id}") })),
        )
        .await;
    assert_eq!(status, 201, "start: {run}");
    assert_eq!(run["sandbox"]["kind"], "mac");
    let run_id = run["id"].as_str().unwrap().to_string();

    // Its edit asks: the card is the person's, answered in Otterflo.
    let approval = eventually(30, || async {
        let (_, pending) = person.call("GET", &format!("/v1/workspaces/{ws}/approvals?status=pending"), None).await;
        pending.as_array().and_then(|cards| cards.iter().find(|card| card["runId"] == json!(run_id)).cloned())
    })
    .await
    .expect("an approval card for the edit");
    assert_eq!(approval["tool"], "edit");
    assert_eq!(approval["title"], "Edit notes.md");
    let (status, answered) =
        person.call("POST", &format!("/v1/approvals/{}", approval["id"].as_str().unwrap()), Some(json!({ "decision": "allow_once" }))).await;
    assert_eq!(status, 200, "answer: {answered}");

    let ended = eventually(30, || async {
        let (_, run) = person.call("GET", &format!("/v1/runs/{run_id}"), None).await;
        (!run["finishedAt"].is_null()).then_some(run)
    })
    .await
    .expect("the run ended");
    assert_eq!(ended["status"], "finished", "{ended}");
    assert_eq!(ended["summary"], "Wrote notes.md.");
    assert_eq!(ended["changedFiles"], json!(["/Marketing/notes.md"]));
    assert_eq!(ended["usage"]["costCents"], 0);

    // The file is on this Mac, recorded as Claude Code's edit for the sync's label.
    let written = std::fs::canonicalize(root.join("Marketing/notes.md")).unwrap();
    assert_eq!(*host.edits.lock().unwrap(), vec![written]);
    // The adapter worked in the task's folder, was given the person's claude, and reached
    // Otterflo's MCP server with the run's token and lease.
    let saw: Value = serde_json::from_slice(&std::fs::read(&results).unwrap()).unwrap();
    assert_eq!(saw["cwd"], json!(std::fs::canonicalize(root.join("Marketing")).unwrap()));
    assert_eq!(saw["claude"], json!(claude));
    assert_eq!(saw["mcpServers"][0]["headers"], json!(["Authorization", "Otterflo-Run-Lease"]));
    assert_eq!(saw["mcpStatus"], 200, "the MCP relay: {saw}");

    // Turned off, the API forgets this Mac.
    let view = macs.set(&ws, false, None).await.unwrap();
    assert!(!view.on);
    let (_, mine) = person.call("GET", &format!("/v1/workspaces/{ws}/runners/mine"), None).await;
    assert_eq!(mine, json!([]));
}
