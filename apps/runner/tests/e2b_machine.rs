//! A person's cloud machine on E2B, proven before it is built (contracts/agent-runs.md, "A
//! person's cloud machine"). Opt in, with the dev stack up (`make up`), the Claude Code template
//! built (`otterflo-runner e2b-templates --build claude-code`) and `E2B_API_KEY` in
//! the root .env, through the script, which opens the temporary tunnels each mode needs and
//! runs this file in the runner's container:
//!
//! ```sh
//! apps/runner/scripts/e2b-machine.sh
//! apps/runner/scripts/e2b-machine.sh m1
//! apps/runner/scripts/e2b-machine.sh hardening
//! apps/runner/scripts/e2b-machine.sh sign-in
//! ```
//!
//! Each mode is one test, and each runs only with `OTTERFLO_RUNNER_E2B=1` and its own opt-in, so
//! CI and `make test` compile them and run none:
//!
//! - **M0** (no further opt-in; skipped while `E2B_MACHINE_SIGNIN` is set): one machine, its
//!   network changed while it runs (Anthropic's three hosts, pinned, no DNS server), two boxes
//!   that see nothing of each other, the runner's `workspace_view::mount` inside one, Claude
//!   Code's ACP adapter signed out, the sign-in terminal up to its prompt (then Ctrl-C), a first
//!   hardening probe, and a pause and a resume.
//! - **M1** (`E2B_MACHINE_M1=1`): the runner's own machine code on a real machine. Its
//!   `create_machine` and create settings, `machine_box::set_up`, Claude Code installed and
//!   linked, a box and its command namespace, the view mounted in the box after the namespace,
//!   `open_run` on a signed-out machine (the network set, the person's words), Claude Code in
//!   the box through the runner's managed settings and wrapper against a scripted model (the
//!   config folder, `SendMessage`, a background process), the wrapper's refusal without its
//!   namespace, token-shaped text kept out of save-back, the sign-in terminal through a fake API
//!   instance up to its prompt, the sweep's pause and a wake, and `forget_machine`.
//! - **Hardening** (`E2B_MACHINE_HARDENING=1`): whether a command Claude Code runs can reach the
//!   machine's Claude Code config folder or another process of the agent's user, compared four
//!   ways: no isolation, `bwrap` as the agent's user, the same `bwrap` through
//!   `CLAUDE_CODE_SHELL_PREFIX`, and Claude Code's own sandbox. Claude Code runs its real tools
//!   against a scripted model inside the machine (no model is called, and nobody signs in), and
//!   each way tries the workspace view, git, npm through the registry proxy and the web. Then
//!   `SendMessage`, with the runner's managed settings for a machine run and without its deny.
//! - **Sign-in** (`E2B_MACHINE_SIGNIN=1`, in a terminal only): the founder's one real sign-in.
//!   A fresh machine on Anthropic's three hosts only, its sign-in terminal (`claude auth login
//!   --claudeai`, no shell) attached to the person's own terminal in raw mode, then only whether
//!   Claude Code says it is signed in, its method, its plan and whether it reports when the
//!   sign-in ends; then Claude Code's own sign-out, and the machine removed and checked gone. Its
//!   screen is never logged or kept: the script keeps no report of it.
//! - **Cleanup** (`E2B_MACHINE_CLEANUP=1`): removes every machine this file made, as the script
//!   does when it ends.
//!
//! Never, in any mode: printing the key, a token or an environment; reading, copying, logging or
//! forwarding anything from Claude Code's config folder or its credentials (its own `claude auth
//! status` is the only thing read, and only four of its answers are printed); a model call, a
//! prompt to Claude, or a sign-in outside the sign-in mode. Every machine carries
//! `dev.otterflo.machine-test=1` and is removed when its test ends, also when it fails, and when
//! the next one starts. Each step prints a `MACHINE <point>: …` line.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use futures::StreamExt;
use otterflo_runner::agents;
use otterflo_runner::api::{Api, ApiClient, ApiError, ExpiredApproval, StorageToken};
use otterflo_runner::e2b::{
    E2bProvider, E2bSandbox, E2bSettings, MachineCreate, PublicUrls, WORKDIR_KEY, default_templates,
};
use otterflo_runner::harness::{
    ApprovalDecision, ApprovalRequest, Callbacks, HarnessEvent, HarnessFiles, HarnessModel,
    HarnessRun,
};
use otterflo_runner::machine_box::{self, BoxSandbox as MachineBox};
use otterflo_runner::machine_network;
use otterflo_runner::machine_terminal;
use otterflo_runner::machines::{
    self, BoxRecord, MachineRecord, MachineSettings, MachineStore, Machines, MemoryMachineStore,
};
use otterflo_runner::protocol::RunContext;
use otterflo_runner::registry_proxy::{RegistryProxy, RegistryProxyOptions, hosts_of};
use otterflo_runner::rules::{Rule, Rules};
use otterflo_runner::sandbox::{
    CreateOptions, ExecOptions, ExecResult, Sandbox, SandboxError, SandboxFile, SandboxNetwork,
    SandboxProcess, command,
};
use otterflo_runner::storage_proxy::{StorageProxy, StorageProxyOptions};
use otterflo_runner::workspace_view::{self, Mounted, ViewRun};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
use std::future::Future;
use std::io::{IsTerminal, Read, Write};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;

const LABEL: &str = "dev.otterflo.machine-test";
const WEB: &str = "http://app.otterflo.localhost:4300";
const ENVD_PORT: u16 = 49983;
/// Anthropic's hosts a machine reaches on `internal` (contracts/agent-runs.md, "Network").
const ANTHROPIC: [&str; 3] = ["api.anthropic.com", "claude.ai", "platform.claude.com"];
/// The machine's one Claude Code config folder (`CLAUDE_CONFIG_DIR`), outside every box's home.
const CLAUDE_CONFIG: &str = "/var/lib/otterflo-claude";
/// The boxes' own folders, root's, hidden inside every box.
const BOXES: &str = "/var/lib/otterflo-boxes";
const PATH: &str = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
/// As the runner locks every E2B sandbox down (`e2b.rs`, `HARDEN`): its machine is made here
/// through E2B's API, so the test does it itself.
const HARDEN: &str = "passwd -l user >/dev/null 2>&1; rm -f /etc/sudoers.d/user; if [ -f /etc/sudoers ]; then sed -i '/^user[[:space:]]/d' /etc/sudoers; fi; chmod -R go-w /usr/local; exit 0";
/// The hardening spike's own files in the machine: the scripted model, the probe, plans, logs.
const SPIKE_DIR: &str = "/opt/otterflo-spike";
/// The scripted model, as Claude Code reaches it inside the machine.
const SCRIPTED_PORT: u16 = 9997;
/// The wrapper the hardening spike tries: `bwrap` around a command, as the agent's user.
const WRAPPER: &str = "/usr/local/bin/otterflo-command";
/// Where the registry tunnel's client listens in the machine, as tools reach the registry proxy.
const TUNNEL_CLIENT_PORT: u16 = 14313;

fn spoke(point: &str, line: impl AsRef<str>) {
    eprintln!("MACHINE {point}: {}", line.as_ref());
}

fn env(name: &str, fallback: &str) -> String {
    std::env::var(name)
        .ok()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| fallback.to_string())
}

fn wants(name: &str) -> bool {
    std::env::var(name).as_deref() == Ok("1")
}

/// The key, when the test is asked for and the key is there. Never printed.
fn key() -> Option<String> {
    if !wants("OTTERFLO_RUNNER_E2B") {
        eprintln!("skip: the E2B machine tests run with OTTERFLO_RUNNER_E2B=1");
        return None;
    }
    otterflo_runner::env_files::load();
    match std::env::var("E2B_API_KEY") {
        Ok(key) if !key.trim().is_empty() => Some(key.trim().to_string()),
        _ => {
            eprintln!("MACHINE blocked: E2B_API_KEY is not set (the root .env)");
            None
        }
    }
}

fn http() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .unwrap()
}

fn said(result: &ExecResult) -> String {
    let text = format!("{}{}", result.stdout_text(), result.stderr);
    let text: String = text
        .trim()
        .chars()
        .rev()
        .take(600)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    masked(&text.replace('\n', " | "))
}

fn shell_quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', "'\\''"))
}

/// The registry proxy's run tokens (`ofi_…`) and any address's user info taken out, so a tool's
/// error never prints them.
fn masked(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find("ofi_") {
        out.push_str(&rest[..at]);
        out.push_str("ofi_…");
        let tail = &rest[at + 4..];
        let end = tail
            .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-'))
            .unwrap_or(tail.len());
        rest = &tail[end..];
    }
    out.push_str(rest);
    out
}

/// The JSON object in a command's output, between its first `{` and its last `}`.
fn json_of(text: &str) -> Value {
    match (text.find('{'), text.rfind('}')) {
        (Some(start), Some(end)) if end > start => {
            serde_json::from_str(&text[start..=end]).unwrap_or(Value::Null)
        }
        _ => Value::Null,
    }
}

// --- E2B's platform API -------------------------------------------------------------------------

struct Platform {
    http: reqwest::Client,
    base: String,
    key: String,
}

impl Platform {
    fn new(key: &str) -> Platform {
        Platform {
            http: http(),
            base: env("E2B_API_URL", "https://api.e2b.app"),
            key: key.to_string(),
        }
    }

    fn call(&self, method: reqwest::Method, path: &str) -> reqwest::RequestBuilder {
        self.http
            .request(method, format!("{}{path}", self.base))
            .header("X-API-Key", &self.key)
    }

    async fn json(&self, method: reqwest::Method, path: &str, body: Option<Value>) -> (u16, Value) {
        let mut request = self.call(method, path);
        if let Some(body) = body {
            request = request.json(&body);
        }
        let response = request.send().await.expect("E2B's API answers");
        let status = response.status().as_u16();
        let text = response.text().await.unwrap_or_default();
        (
            status,
            serde_json::from_str(&text).unwrap_or(Value::String(text)),
        )
    }

    async fn info(&self, id: &str) -> (u16, Value) {
        self.json(reqwest::Method::GET, &format!("/sandboxes/{id}"), None)
            .await
    }

    /// `PUT /sandboxes/:id/network`: replaces the running sandbox's egress rules.
    async fn set_network(
        &self,
        id: &str,
        allow: &[String],
        dns: Option<&[&str]>,
    ) -> (u16, Duration) {
        let mut body = json!({ "allowOut": allow, "denyOut": ["0.0.0.0/0"] });
        if let Some(dns) = dns {
            body["dnsServers"] = json!(dns);
        }
        let started = Instant::now();
        let (status, _) = self
            .json(
                reqwest::Method::PUT,
                &format!("/sandboxes/{id}/network"),
                Some(body),
            )
            .await;
        (status, started.elapsed())
    }

    async fn kill(&self, id: &str) -> u16 {
        self.call(reqwest::Method::DELETE, &format!("/sandboxes/{id}"))
            .send()
            .await
            .map(|r| r.status().as_u16())
            .unwrap_or(0)
    }
}

/// The access tokens and address of a sandbox's envd, from a create or a connect.
fn envd_of(answer: &Value, domain: &str) -> Envd {
    let id = answer["sandboxID"]
        .as_str()
        .expect("a sandbox id")
        .to_string();
    let domain = answer["domain"]
        .as_str()
        .filter(|d| !d.is_empty())
        .unwrap_or(domain);
    Envd {
        http: reqwest::Client::builder().build().unwrap(),
        base: format!("https://{ENVD_PORT}-{id}.{domain}"),
        id,
        token: answer["envdAccessToken"]
            .as_str()
            .unwrap_or_default()
            .to_string(),
        traffic: answer["trafficAccessToken"].as_str().map(str::to_string),
    }
}

// --- envd's process API: processes with open streams, and pseudo-terminals ---------------------

#[derive(Clone)]
struct Envd {
    http: reqwest::Client,
    base: String,
    id: String,
    token: String,
    traffic: Option<String>,
}

#[derive(Debug)]
enum Ev {
    Start(u32),
    Out(Vec<u8>),
    Err(Vec<u8>),
    End(i64),
}

/// A process envd started, with its events as they come.
struct Proc {
    pid: u32,
    events: mpsc::UnboundedReceiver<Ev>,
    out: Vec<u8>,
    err: Vec<u8>,
    ended: Option<i64>,
}

impl Proc {
    /// Reads events until `done` holds for the output so far, the process ends, or `wait` passes.
    async fn until(&mut self, wait: Duration, done: impl Fn(&str) -> bool) -> bool {
        let deadline = Instant::now() + wait;
        loop {
            if done(&String::from_utf8_lossy(&self.out)) {
                return true;
            }
            if self.ended.is_some() {
                return false;
            }
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return false;
            }
            match tokio::time::timeout(left, self.events.recv()).await {
                Ok(Some(Ev::Out(bytes))) => self.out.extend(bytes),
                Ok(Some(Ev::Err(bytes))) => self.err.extend(bytes),
                Ok(Some(Ev::End(code))) => self.ended = Some(code),
                Ok(Some(Ev::Start(_))) => {}
                Ok(None) => {
                    self.ended.get_or_insert(-1);
                }
                Err(_) => return false,
            }
        }
    }

    fn text(&self) -> String {
        String::from_utf8_lossy(&self.out).to_string()
    }
}

fn envelope(message: &Value) -> Vec<u8> {
    let json = serde_json::to_vec(message).unwrap();
    let mut out = Vec::with_capacity(json.len() + 5);
    out.push(0);
    out.extend_from_slice(&(json.len() as u32).to_be_bytes());
    out.extend_from_slice(&json);
    out
}

fn b64(value: &Value) -> Vec<u8> {
    value
        .as_str()
        .and_then(|text| STANDARD.decode(text).ok())
        .unwrap_or_default()
}

impl Envd {
    fn post(&self, path: &str, user: Option<&str>) -> reqwest::RequestBuilder {
        let mut request = self
            .http
            .post(format!("{}{path}", self.base))
            .header("E2b-Sandbox-Id", &self.id)
            .header("E2b-Sandbox-Port", ENVD_PORT.to_string())
            .header("X-Access-Token", &self.token);
        if let Some(traffic) = &self.traffic {
            request = request.header("e2b-traffic-access-token", traffic);
        }
        if let Some(user) = user {
            request = request.header(
                reqwest::header::AUTHORIZATION,
                format!("Basic {}", STANDARD.encode(format!("{user}:"))),
            );
        }
        request
    }

    /// `process.Process/Start`: a process as `user`, with stdin open, in a pseudo-terminal of
    /// `pty` (columns, rows) when given. No shell unless `cmd` is one.
    async fn start(
        &self,
        user: &str,
        cmd: &str,
        args: &[String],
        envs: &BTreeMap<String, String>,
        cwd: &str,
        pty: Option<(u32, u32)>,
    ) -> Proc {
        let mut body = json!({
            "process": { "cmd": cmd, "args": args, "envs": envs, "cwd": cwd },
            "stdin": true,
        });
        if let Some((cols, rows)) = pty {
            body["pty"] = json!({ "size": { "cols": cols, "rows": rows } });
        }
        let response = self
            .post("/process.Process/Start", Some(user))
            .header(reqwest::header::CONTENT_TYPE, "application/connect+json")
            .header("Connect-Protocol-Version", "1")
            .header("Keepalive-Ping-Interval", "50")
            .body(envelope(&body))
            .send()
            .await
            .expect("envd answers");
        assert!(
            response.status().is_success(),
            "envd started no process: {}",
            response.status()
        );
        let (tx, mut events) = mpsc::unbounded_channel();
        let mut stream = response.bytes_stream();
        tokio::spawn(async move {
            let mut buffer: Vec<u8> = Vec::new();
            while let Some(Ok(chunk)) = stream.next().await {
                buffer.extend_from_slice(&chunk);
                while buffer.len() >= 5 {
                    let length =
                        u32::from_be_bytes([buffer[1], buffer[2], buffer[3], buffer[4]]) as usize;
                    if buffer.len() < 5 + length {
                        break;
                    }
                    let flags = buffer[0];
                    let message: Vec<u8> = buffer[5..5 + length].to_vec();
                    buffer.drain(..5 + length);
                    if flags & 0x02 != 0 {
                        return;
                    }
                    let Ok(value) = serde_json::from_slice::<Value>(&message) else {
                        continue;
                    };
                    let event = &value["event"];
                    let sent = if let Some(pid) = event["start"]["pid"].as_u64() {
                        tx.send(Ev::Start(pid as u32))
                    } else if event["data"].is_object() {
                        let data = &event["data"];
                        if !data["stderr"].is_null() {
                            tx.send(Ev::Err(b64(&data["stderr"])))
                        } else {
                            let out = if data["pty"].is_null() {
                                &data["stdout"]
                            } else {
                                &data["pty"]
                            };
                            tx.send(Ev::Out(b64(out)))
                        }
                    } else if event["end"].is_object() {
                        tx.send(Ev::End(event["end"]["exitCode"].as_i64().unwrap_or(0)))
                    } else {
                        Ok(())
                    };
                    if sent.is_err() {
                        return;
                    }
                }
            }
        });
        let pid = loop {
            match tokio::time::timeout(Duration::from_secs(30), events.recv()).await {
                Ok(Some(Ev::Start(pid))) => break pid,
                Ok(Some(_)) => continue,
                _ => panic!("envd said no pid"),
            }
        };
        Proc {
            pid,
            events,
            out: Vec::new(),
            err: Vec::new(),
            ended: None,
        }
    }

    async fn unary(&self, method: &str, body: Value) -> u16 {
        self.post(&format!("/{method}"), None)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .header("Connect-Protocol-Version", "1")
            .timeout(Duration::from_secs(60))
            .json(&body)
            .send()
            .await
            .map(|r| r.status().as_u16())
            .unwrap_or(0)
    }

    /// Bytes to a process: its standard input, or its pseudo-terminal's keystrokes.
    async fn input(&self, pid: u32, data: &[u8], pty: bool) -> u16 {
        let kind = if pty { "pty" } else { "stdin" };
        self.unary(
            "process.Process/SendInput",
            json!({ "process": { "pid": pid }, "input": { kind: STANDARD.encode(data) } }),
        )
        .await
    }

    async fn resize(&self, pid: u32, cols: u32, rows: u32) -> u16 {
        self.unary(
            "process.Process/Update",
            json!({ "process": { "pid": pid }, "pty": { "size": { "cols": cols, "rows": rows } } }),
        )
        .await
    }

    async fn kill(&self, pid: u32) -> u16 {
        self.unary(
            "process.Process/SendSignal",
            json!({ "process": { "pid": pid }, "signal": "SIGNAL_SIGKILL" }),
        )
        .await
    }
}

// --- Boxes ---------------------------------------------------------------------------------------

/// Makes a box, as root: a mount and process namespace of its own, kept by a `sleep` that is its
/// process 1, with the box's own home, `/tmp`, Claude Code projects and the view's folders
/// bind-mounted over the machine's, and every box's folders hidden. Prints its process 1's id.
fn box_script() -> String {
    format!(
        r#"set -eu
id="$1"; b="{BOXES}/$id"
install -d -m 0700 -o root -g root {BOXES} "$b"
install -d -m 0700 -o agent -g agent "$b/home" "$b/projects"
install -d -m 1777 "$b/tmp"
install -d -m 0755 "$b/view-state" "$b/view-run"
install -d -m 0700 -o agent -g agent {CLAUDE_CONFIG} {CLAUDE_CONFIG}/projects
install -d -m 0755 /var/lib/otterflo-view /run/otterflo-view /workspace
setsid -f env OTTERFLO_BOX="$id" unshare --mount --pid --fork --mount-proc --propagation private -- sh -c '
b="$1"
mount --bind "$b/home" /home/agent
mount --bind "$b/tmp" /tmp
mount --bind "$b/tmp" /var/tmp
mount --bind "$b/projects" {CLAUDE_CONFIG}/projects
mount --bind "$b/view-state" /var/lib/otterflo-view
mount --bind "$b/view-run" /run/otterflo-view
mount -t tmpfs -o mode=0700 tmpfs {BOXES}
exec sleep infinity' sh "$b" < /dev/null > /dev/null 2>&1
i=0
while [ "$i" -lt 50 ]; do
  for p in $(pgrep -x sleep); do
    if tr '\0' '\n' < /proc/$p/environ 2>/dev/null | grep -qx "OTTERFLO_BOX=$id" && grep -qE '^NSpid:[[:space:]]+[0-9]+[[:space:]]+1$' /proc/$p/status; then echo "$p"; exit 0; fi
  done
  sleep 0.1; i=$((i + 1))
done
echo "no box init" >&2; exit 1
"#
    )
}

/// A box of the machine, as the runner's view code sees a sandbox: its root commands run inside
/// the box's namespaces (`nsenter`), and the agent's as the agent's user there (`setpriv`).
struct BoxSandbox {
    inner: Arc<E2bSandbox>,
    init: u32,
    uid: u32,
    gid: u32,
}

impl BoxSandbox {
    fn enter(&self) -> Vec<String> {
        command(&[
            "nsenter",
            "--target",
            &self.init.to_string(),
            "--mount",
            "--pid",
            "--",
        ])
    }

    fn as_agent(&self) -> Vec<String> {
        let mut cmd = self.enter();
        cmd.extend(command(&[
            "setpriv",
            &format!("--reuid={}", self.uid),
            &format!("--regid={}", self.gid),
            "--init-groups",
            "--",
        ]));
        cmd
    }

    async fn agent_for(
        &self,
        script: &str,
        env: &BTreeMap<String, String>,
        seconds: u64,
    ) -> ExecResult {
        self.exec(
            &command(&["sh", "-c", script]),
            ExecOptions {
                env: env.clone(),
                cwd: Some("/".into()),
                timeout: Some(Duration::from_secs(seconds)),
                ..Default::default()
            },
        )
        .await
        .unwrap()
    }

    async fn agent(&self, script: &str, env: &BTreeMap<String, String>) -> ExecResult {
        self.agent_for(script, env, 120).await
    }

    async fn root(&self, script: &str) -> ExecResult {
        self.exec_root(
            &command(&["sh", "-c", script]),
            ExecOptions {
                cwd: Some("/".into()),
                timeout: Some(Duration::from_secs(120)),
                ..Default::default()
            },
        )
        .await
        .unwrap()
    }
}

fn refused(what: &str) -> SandboxError {
    SandboxError::new(
        otterflo_runner::sandbox::ErrorCode::Invalid,
        format!("A box doesn't {what} in this test."),
    )
}

#[async_trait::async_trait]
impl Sandbox for BoxSandbox {
    fn id(&self) -> &str {
        self.inner.id()
    }
    fn workdir(&self) -> &str {
        workspace_view::MOUNTPOINT
    }
    async fn exec(&self, cmd: &[String], options: ExecOptions) -> Result<ExecResult, SandboxError> {
        let mut full = self.as_agent();
        full.extend(cmd.iter().cloned());
        let mut options = options;
        options
            .env
            .entry("HOME".into())
            .or_insert_with(|| "/home/agent".into());
        options
            .env
            .entry("PATH".into())
            .or_insert_with(|| PATH.into());
        self.inner.exec_root(&full, options).await
    }
    async fn spawn(
        &self,
        _cmd: &[String],
        _cwd: Option<&str>,
        _env: &BTreeMap<String, String>,
    ) -> Result<SandboxProcess, SandboxError> {
        Err(refused("spawn through the trait"))
    }
    async fn exec_root(
        &self,
        cmd: &[String],
        options: ExecOptions,
    ) -> Result<ExecResult, SandboxError> {
        let mut full = self.enter();
        full.extend(cmd.iter().cloned());
        self.inner.exec_root(&full, options).await
    }
    async fn write_files(&self, _files: Vec<SandboxFile>) -> Result<(), SandboxError> {
        Err(refused("write files through the trait"))
    }
    async fn read_file(&self, _path: &str, _max: u64) -> Result<Vec<u8>, SandboxError> {
        Err(refused("read files through the trait"))
    }
    async fn keep_until(&self, until_ms: i64) -> Result<(), SandboxError> {
        self.inner.keep_until(until_ms).await
    }
    async fn stop(&self) -> Result<(), SandboxError> {
        Ok(())
    }
    async fn pause(&self) -> Result<(), SandboxError> {
        Ok(())
    }
}

// --- The dev stack, for the workspace view (as tests/e2b_view.rs reaches it) -------------------

struct Stack {
    api: String,
    storage: String,
    cookie: String,
    workspace: String,
}

impl Stack {
    async fn post(&self, path: &str, body: Value) -> Value {
        let response = http()
            .post(format!("{}{path}", self.api))
            .header("origin", WEB)
            .header("cookie", &self.cookie)
            .json(&body)
            .send()
            .await
            .expect("the API answers");
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        assert!(status.is_success(), "POST {path}: {status} {text}");
        serde_json::from_str(&text).unwrap_or(Value::Null)
    }

    async fn put_file(&self, parent: &str, name: &str, content: &str) {
        let token = self
            .post(
                &format!("/v1/workspaces/{}/storage-token", self.workspace),
                json!({}),
            )
            .await["token"]
            .as_str()
            .unwrap()
            .to_string();
        let response = http()
            .post(format!(
                "{}/v1/files?parentId={parent}&name={name}",
                self.storage
            ))
            .bearer_auth(token)
            .body(content.to_string())
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 201, "putting {name}");
    }
}

async fn sign_up(api: &str, storage: &str) -> Stack {
    let email = format!(
        "machine-test-{}@acme.example",
        uuid::Uuid::new_v4().simple()
    );
    let response = http()
        .post(format!("{api}/api/auth/sign-up/email"))
        .header("origin", WEB)
        .json(&json!({ "name": "Alex Morgan", "email": email, "password": "correct-horse-battery-staple" }))
        .send()
        .await
        .expect("sign up");
    assert!(
        response.status().is_success(),
        "sign up: {}",
        response.status()
    );
    let cookie = response
        .headers()
        .get_all("set-cookie")
        .iter()
        .filter_map(|v| v.to_str().ok())
        .find(|v| v.contains("session_token="))
        .and_then(|v| v.split(';').next())
        .expect("a session cookie")
        .to_string();
    let mut stack = Stack {
        api: api.into(),
        storage: storage.into(),
        cookie,
        workspace: String::new(),
    };
    let name = format!("Acme {}", &uuid::Uuid::new_v4().simple().to_string()[..6]);
    let workspace = stack.post("/v1/workspaces", json!({ "name": name })).await;
    stack.workspace = workspace["id"].as_str().unwrap().to_string();
    stack
}

#[derive(Default)]
struct Heard(Mutex<Vec<Vec<String>>>);

#[async_trait::async_trait]
impl Callbacks for Heard {
    fn event(&self, event: HarnessEvent) {
        if let HarnessEvent::ViewRoots(roots) = event {
            self.0.lock().unwrap().push(roots);
        }
    }
    async fn request_approval(&self, _request: ApprovalRequest) -> Option<ApprovalDecision> {
        None
    }
}

// --- The machine ---------------------------------------------------------------------------------

/// The machine's Claude Code environment (contracts/agent-runs.md, "A run on the machine", step
/// 4): nothing about a model or a key.
fn claude_env() -> BTreeMap<String, String> {
    BTreeMap::from([
        ("HOME".into(), "/home/agent".into()),
        ("PATH".into(), PATH.into()),
        ("CLAUDE_CONFIG_DIR".into(), CLAUDE_CONFIG.into()),
        ("DISABLE_AUTOUPDATER".into(), "1".into()),
        (
            "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC".into(),
            "1".into(),
        ),
        ("ENABLE_CLAUDEAI_MCP_SERVERS".into(), "false".into()),
        ("CLAUDE_CODE_ENTRYPOINT".into(), "otterflo".into()),
        ("NO_PROXY".into(), ANTHROPIC.join(",")),
    ])
}

fn claude_bin() -> String {
    format!(
        "{}/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude",
        otterflo_runner::agent_install::CLAUDE_CODE_DIR
    )
}

/// The public IPv4 address of each host, as the runner pins them.
async fn resolve(hosts: &[String]) -> Vec<(String, String)> {
    let mut pins = Vec::new();
    for host in hosts {
        let found = tokio::net::lookup_host((host.as_str(), 443))
            .await
            .map(|a| a.map(|a| a.ip()).collect::<Vec<_>>())
            .unwrap_or_default();
        let address = found
            .iter()
            .find(|ip| ip.is_ipv4() && !otterflo_runner::endpoints::is_private(**ip))
            .unwrap_or_else(|| panic!("{host} has a public IPv4 address"));
        pins.push((host.clone(), address.to_string()));
    }
    pins
}

/// Pins the hosts in `/etc/hosts` in place of their old lines, and leaves no DNS server, as the
/// runner's internal sandboxes do (`e2b.rs`, `pin_hosts`).
async fn pin(sandbox: &E2bSandbox, pins: &[(String, String)]) -> ExecResult {
    let mut cmd = command(&[
        "sh",
        "-c",
        "set -e; for line in \"$@\"; do awk -v h=\"${line##* }\" '$NF != h' /etc/hosts > /etc/hosts.otterflo; cat /etc/hosts.otterflo > /etc/hosts; rm -f /etc/hosts.otterflo; printf '%s\\n' \"$line\" >> /etc/hosts; done; : > /etc/resolv.conf",
        "sh",
    ]);
    cmd.extend(
        pins.iter()
            .map(|(host, address)| format!("{address} {host}")),
    );
    sandbox
        .exec_root(
            &cmd,
            ExecOptions {
                cwd: Some("/".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap()
}

async fn root(sandbox: &E2bSandbox, script: &str, seconds: u64) -> ExecResult {
    sandbox
        .exec_root(
            &command(&["sh", "-c", script]),
            ExecOptions {
                cwd: Some("/".into()),
                timeout: Some(Duration::from_secs(seconds)),
                ..Default::default()
            },
        )
        .await
        .unwrap()
}

/// Writes a file as root, with its folders, from the command's standard input.
async fn put_root(sandbox: &E2bSandbox, path: &str, content: &str, mode: &str) {
    let out = sandbox
        .exec_root(
            &command(&[
                "sh",
                "-c",
                "set -e; mkdir -p \"$(dirname \"$1\")\"; cat > \"$1\"; chmod \"$2\" \"$1\"",
                "sh",
                path,
                mode,
            ]),
            ExecOptions {
                cwd: Some("/".into()),
                stdin: Some(content.as_bytes().to_vec()),
                timeout: Some(Duration::from_secs(60)),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(out.exit_code, 0, "writing {path}: {}", said(&out));
}

/// What `curl` gets from each URL: an HTTP status, or 000 and why.
const PROBE: &str = "for u in \"$@\"; do printf '%s ' \"$u\"; curl -sS -o /dev/null -m 8 -w '%{http_code}\\n' \"$u\" 2>&1 | tr '\\n' ' ' | cut -c1-90; echo; done";

fn probe_urls(extra: &[&str]) -> Vec<String> {
    let mut urls: Vec<String> = ANTHROPIC.iter().map(|h| format!("https://{h}/")).collect();
    urls.extend(
        [
            "https://claude.com/",
            "https://mcp-proxy.anthropic.com/",
            "https://downloads.claude.ai/",
            "https://registry.npmjs.org/",
            "https://example.com/",
        ]
        .iter()
        .map(|u| u.to_string()),
    );
    urls.extend(extra.iter().map(|u| u.to_string()));
    urls
}

fn reached(line: &str) -> bool {
    line.split_whitespace()
        .nth(1)
        .and_then(|code| code.parse::<u16>().ok())
        .is_some_and(|code| code > 0)
}

/// A machine as the runner would make one, from the template: locked down, its ports closed to
/// traffic without its token and (when its envd can) its loopback services never exposed; never
/// resumed by traffic. It starts with the internet only for the test's own installs; the product
/// installs through the registry proxy on `internal`.
struct Machine {
    id: String,
    envd: Envd,
    sandbox: Arc<E2bSandbox>,
    uid: u32,
    gid: u32,
}

/// `timeout`: its time to live, renewed while the test holds it. `pause`: whether it pauses when
/// that runs out (M0), or E2B removes it (the sign-in mode, so a machine a dead test left goes).
async fn new_machine(
    platform: &Platform,
    provider: &E2bProvider,
    labels: &BTreeMap<String, String>,
    timeout: u64,
    pause: bool,
) -> Machine {
    let template = default_templates()["claude-code"].clone();
    let built = provider.has_template(&template).await.unwrap_or(false);
    assert!(
        built,
        "{template} is built on this E2B team (otterflo-runner e2b-templates --build claude-code)"
    );
    spoke(
        "0 template",
        format!("{template} is built: no Claude Code in it, installed at start"),
    );
    let mut metadata = labels.clone();
    metadata.insert(otterflo_runner::docker::SANDBOX_LABEL.into(), "1".into());
    metadata.insert(WORKDIR_KEY.into(), "/".into());
    let create = |expose: Option<bool>| {
        let mut body = json!({
            "templateID": template,
            "timeout": timeout,
            "autoPause": pause,
            "autoResume": { "enabled": false },
            "metadata": metadata,
            "envVars": otterflo_runner::e2b_templates::env_of(&template),
            "network": { "allowPublicTraffic": false },
            "allow_internet_access": true,
        });
        if pause {
            body["pausedRetentionSeconds"] = json!(3600);
        }
        if let Some(expose) = expose {
            body["network"]["exposeLocalhostPorts"] = json!(expose);
        }
        async move {
            platform
                .json(reqwest::Method::POST, "/v2/sandboxes", Some(body))
                .await
        }
    };
    let made = Instant::now();
    // Loopback services kept off the sandbox's URLs, when its template's envd can (0.12.0 on).
    let (mut status, mut created) = create(Some(false)).await;
    let mut loopback = "exposeLocalhostPorts false".to_string();
    if status == 400 && created.to_string().contains("envd") {
        loopback = format!(
            "exposeLocalhostPorts false refused ({}), so made without it",
            created["message"].as_str().unwrap_or("")
        );
        (status, created) = create(None).await;
    }
    assert!(
        status == 200 || status == 201,
        "the machine is made: {status} {created}"
    );
    let id = created["sandboxID"].as_str().unwrap().to_string();
    let (_, info) = platform.info(&id).await;
    spoke(
        "1 machine",
        format!(
            "made in {} ms, {loopback}; info {}",
            made.elapsed().as_millis(),
            json!({ "state": info["state"], "lifecycle": info["lifecycle"], "pausedRetentionSeconds": info["pausedRetentionSeconds"], "memoryMB": info["memoryMB"], "cpuCount": info["cpuCount"] })
        ),
    );
    let envd = envd_of(&created, "e2b.app");
    let sandbox = provider
        .connect_sandbox(&id)
        .await
        .expect("the runner's provider connects to it");
    let harden = root(&sandbox, HARDEN, 30).await;
    assert_eq!(harden.exit_code, 0, "{}", said(&harden));
    let tools = root(&sandbox, "command -v unshare nsenter setpriv pgrep fusermount3 otterflo-fuse && id -u agent && id -g agent", 30).await;
    assert_eq!(
        tools.exit_code,
        0,
        "the template has what boxes need: {}",
        said(&tools)
    );
    let ids: Vec<u32> = tools
        .stdout_text()
        .lines()
        .rev()
        .take(2)
        .filter_map(|l| l.trim().parse().ok())
        .collect();
    let (gid, uid) = (ids[0], ids[1]);
    spoke(
        "1 machine",
        format!(
            "locked down; unshare, nsenter, setpriv, fusermount3 and otterflo-fuse there; the agent's user is {uid}:{gid}"
        ),
    );
    Machine {
        id,
        envd,
        sandbox,
        uid,
        gid,
    }
}

/// Claude Code, installed at start as the runner installs it, after checking the template holds
/// none of it.
async fn install_claude(sandbox: &E2bSandbox) {
    let bare = root(sandbox, &format!("test -e {} && echo baked || echo not-baked; find / -xdev \\( -path /proc -o -path /sys \\) -prune -o -type d -name '@anthropic-ai' -print 2>/dev/null | head -3; command -v claude claude-agent-acp || true", otterflo_runner::agent_install::CLAUDE_CODE_DIR), 120).await;
    spoke("1 template", format!("before the install: {}", said(&bare)));
    assert_eq!(
        bare.stdout_text().trim(),
        "not-baked",
        "the template holds no Claude Code: {}",
        said(&bare)
    );
    let install = otterflo_runner::agent_install::claude_code();
    let installing = Instant::now();
    let installed = otterflo_runner::agent_install::ensure(
        sandbox,
        &install,
        "machine-test",
        &CancellationToken::new(),
    )
    .await
    .expect("Claude Code installs at start");
    let version = root(
        sandbox,
        &format!("{} --version", shell_quote(&claude_bin())),
        30,
    )
    .await;
    spoke(
        "1 claude code",
        format!(
            "{installed:?} in {} ms: {}",
            installing.elapsed().as_millis(),
            version.stdout_text().trim()
        ),
    );
}

/// The machine on `internal` with these hosts only: named in E2B's `allowOut`, pinned, no DNS
/// server. Answers E2B's status and how long it took.
async fn restrict(
    platform: &Platform,
    machine: &Machine,
    hosts: &[String],
) -> (u16, Duration, Vec<(String, String)>) {
    let pins = resolve(hosts).await;
    let (status, took) = platform.set_network(&machine.id, hosts, Some(&[])).await;
    assert_eq!(status, 204, "E2B takes the machine's new network");
    let pinned = pin(&machine.sandbox, &pins).await;
    assert_eq!(pinned.exit_code, 0, "{}", said(&pinned));
    (status, took, pins)
}

async fn make_box(machine: &Machine, name: &str) -> BoxSandbox {
    let cmd = command(&["sh", "-c", &box_script(), "sh", name]);
    let out = machine
        .sandbox
        .exec_root(
            &cmd,
            ExecOptions {
                cwd: Some("/".into()),
                timeout: Some(Duration::from_secs(60)),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(out.exit_code, 0, "box {name}: {}", said(&out));
    BoxSandbox {
        inner: machine.sandbox.clone(),
        init: out
            .stdout_text()
            .trim()
            .parse::<u32>()
            .expect("the box's process 1"),
        uid: machine.uid,
        gid: machine.gid,
    }
}

/// The runner's workspace view, mounted inside `inside` for a task run of a new workspace on the
/// dev stack: Finance holds q4.md, and the run works in /Marketing/Spring launch.
struct View {
    mounted: Arc<Mounted>,
    proxy: Arc<StorageProxy>,
    cwd: String,
    run_id: String,
}

async fn mount_view(machine: &Machine, inside: &BoxSandbox, public_url: &str) -> View {
    let box_dyn: Arc<dyn Sandbox> = Arc::new(BoxSandbox {
        inner: machine.sandbox.clone(),
        init: inside.init,
        uid: machine.uid,
        gid: machine.gid,
    });
    mount_view_in(box_dyn, public_url).await
}

/// The same, inside any box: the test's own or the runner's.
async fn mount_view_in(box_dyn: Arc<dyn Sandbox>, public_url: &str) -> View {
    let api_url = env("API_INTERNAL_URL", "http://api:4302");
    let storage_url = env("STORAGE_INTERNAL_URL", "http://storage:4303");
    let service_token =
        std::env::var("AGENTS_SERVICE_TOKEN").expect("the runner's AGENTS_SERVICE_TOKEN");
    let port: u16 = env("E2B_MACHINE_PROXY_PORT", "4315").parse().unwrap();
    let proxy = Arc::new(
        StorageProxy::start(StorageProxyOptions {
            host: "0.0.0.0".into(),
            port,
            public_url: public_url.to_string(),
        })
        .await
        .expect("the storage proxy listens"),
    );
    let stack = sign_up(&api_url, &storage_url).await;
    let ws = stack.workspace.clone();
    let marketing = stack
        .post(
            &format!("/v1/workspaces/{ws}/teams"),
            json!({ "name": "Marketing", "color": "violet" }),
        )
        .await;
    let finance = stack
        .post(
            &format!("/v1/workspaces/{ws}/teams"),
            json!({ "name": "Finance", "color": "red" }),
        )
        .await;
    stack
        .put_file(
            finance["rootId"].as_str().unwrap(),
            "q4.md",
            "Revenue: 12\n",
        )
        .await;
    let project = stack
        .post(
            &format!("/v1/workspaces/{ws}/projects"),
            json!({ "teamId": marketing["id"], "name": "Spring launch" }),
        )
        .await;
    let task = stack.post(&format!("/v1/workspaces/{ws}/tasks"), json!({ "teamId": marketing["id"], "projectId": project["id"], "title": "Write the launch note" })).await;
    let runner = stack
        .post(
            &format!("/v1/workspaces/{ws}/runners"),
            json!({ "name": "Machine test" }),
        )
        .await;
    let beat = http()
        .post(format!("{api_url}/v1/runner/heartbeat"))
        .bearer_auth(runner["token"].as_str().unwrap())
        .json(&json!({ "version": "0.1.0", "agents": ["otterflo"], "models": ["openai-compatible"], "sandbox": true, "sources": [], "runs": [] }))
        .send()
        .await
        .unwrap();
    assert!(beat.status().is_success());
    let run = stack
        .post(
            &format!(
                "/v1/tasks/{}/runs?workspaceId={ws}",
                task["id"].as_str().unwrap()
            ),
            json!({ "agent": "otterflo", "model": { "provider": "openai-compatible", "id": "local-model" }, "where": format!("runner:{}", runner["id"].as_str().unwrap()) }),
        )
        .await;
    let run_id = run["id"].as_str().unwrap().to_string();
    let folder = "/Marketing/Spring launch".to_string();
    let api: Arc<dyn Api> = Arc::new(ApiClient::new(&api_url, &service_token).unwrap());
    let view = ViewRun {
        proxy: proxy.clone(),
        api: api.clone(),
        run_id: run_id.clone(),
        workspace_id: ws.clone(),
        storage_url: storage_url.clone(),
        write_under: Some(folder.clone()),
        write_scope: Vec::new(),
        callbacks: Arc::new(Heard::default()),
        host: None,
    };
    let harness_run = HarnessRun {
        run_id: run_id.clone(),
        instruction: "Write the launch note.".into(),
        workdir: workspace_view::workdir_for(Some(&folder)),
        model: HarnessModel {
            provider: "anthropic".into(),
            id: "default".into(),
            api_key: None,
            base_url: None,
            fast_id: None,
            images: false,
        },
        mcp_servers: Vec::new(),
        rules: otterflo_runner::rules::Rules::new(),
        live_rules: None,
        files: Some(HarnessFiles {
            storage_url: storage_url.clone(),
            folder: folder.clone(),
            tokens: Arc::new(otterflo_runner::coding::StorageTokens::new(
                api.clone(),
                &run_id,
            )),
            retry: otterflo_runner::workspace::DEFAULT_RETRY,
        }),
        network: SandboxNetwork::Internal,
        labels: BTreeMap::new(),
        run_file: None,
        workspace_map: Some(format!(
            "# Acme\n\n- {folder}: where this task's run works\n"
        )),
        agent_files: None,
        skills: None,
        session: None,
        images: Vec::new(),
        swarm: None,
        inbox: None,
    };
    let mounting = Instant::now();
    let mounted = workspace_view::mount(box_dyn, view, "claude-code", &harness_run)
        .await
        .expect("the view mounts inside the box");
    spoke(
        "3 view",
        format!(
            "the runner's view mounted inside box A in {} ms",
            mounting.elapsed().as_millis()
        ),
    );
    View {
        mounted,
        proxy,
        cwd: workspace_view::workdir_for(Some(&folder)),
        run_id,
    }
}

/// Runs `body` with the machine, then removes it whatever happened, and fails as `body` failed.
async fn with_machine<F, Fut>(platform: Arc<Platform>, provider: Arc<E2bProvider>, body: F)
where
    F: FnOnce(Arc<Platform>, Arc<E2bProvider>) -> Fut,
    Fut: Future<Output = ()> + Send + 'static,
{
    let labels = BTreeMap::from([(LABEL.to_string(), "1".to_string())]);
    if let Ok(n) = provider.remove_where(&labels).await
        && n > 0
    {
        spoke(
            "0 clean",
            format!("removed {n} machines an earlier run left"),
        );
    }
    let outcome = tokio::spawn(body(platform.clone(), provider.clone())).await;
    let removed = provider.remove_where(&labels).await.unwrap_or(0);
    spoke(
        "9 cleanup",
        format!("machines removed at the end: {removed}"),
    );
    if let Err(error) = outcome {
        std::panic::resume_unwind(error.into_panic());
    }
}

fn providers(key: &str, timeout: u64) -> (Arc<Platform>, Arc<E2bProvider>) {
    let mut settings = E2bSettings::new(key);
    settings.timeout_seconds = timeout;
    settings.max_timeout_seconds = 3600;
    (
        Arc::new(Platform::new(key)),
        Arc::new(E2bProvider::new(settings).unwrap()),
    )
}

fn labels() -> BTreeMap<String, String> {
    BTreeMap::from([(LABEL.to_string(), "1".to_string())])
}

// --- M0 -------------------------------------------------------------------------------------------

#[tokio::test]
async fn a_persons_machine_holds_boxes_a_sign_in_terminal_and_its_own_network() {
    if wants("E2B_MACHINE_SIGNIN")
        || wants("E2B_MACHINE_HARDENING")
        || wants("E2B_MACHINE_CLEANUP")
        || wants("E2B_MACHINE_M1")
    {
        eprintln!("skip: M0 runs on its own, without another mode's opt-in");
        return;
    }
    let Some(key) = key() else {
        return;
    };
    let tunnel = std::env::var("E2B_MACHINE_STORAGE_PROXY_URL")
        .ok()
        .filter(|v| v.starts_with("https://"))
        .map(|v| v.trim_end_matches('/').to_string());
    let (platform, provider) = providers(&key, 1800);
    with_machine(platform, provider, move |platform, provider| async move {
        m0(platform, provider, tunnel).await
    })
    .await;
}

async fn m0(platform: Arc<Platform>, provider: Arc<E2bProvider>, tunnel: Option<String>) {
    let mut machine = new_machine(&platform, &provider, &labels(), 1800, true).await;
    let sandbox = machine.sandbox.clone();
    let id = machine.id.clone();
    install_claude(&sandbox).await;

    // For the hardening probe (6): the tools a template would need, here from Debian while the
    // machine has the internet. Not the product's way: the template would carry them.
    let tools = root(&sandbox, "apt-get update -qq >/dev/null 2>&1 && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends bubblewrap socat >/dev/null 2>&1; command -v bwrap socat", 240).await;
    spoke(
        "6 hardening tools",
        format!("bubblewrap and socat from Debian: {}", said(&tools)),
    );

    // 1. The network: Anthropic's three hosts (and the storage proxy's tunnel), by name, pinned,
    // no DNS server, set on the running machine from here.
    let mut hosts: Vec<String> = ANTHROPIC.iter().map(|h| h.to_string()).collect();
    if let Some(url) = &tunnel {
        hosts.push(url.trim_start_matches("https://").to_string());
    }
    let (status, took, pins) = restrict(&platform, &machine, &hosts).await;
    let extra: Vec<String> = tunnel.iter().map(|u| format!("{u}/v1/tree")).collect();
    let extra: Vec<&str> = extra.iter().map(String::as_str).collect();
    let mut probe = command(&["sh", "-c", PROBE, "sh"]);
    probe.extend(probe_urls(&extra));
    let answers = sandbox
        .exec(
            &probe,
            ExecOptions {
                timeout: Some(Duration::from_secs(150)),
                ..Default::default()
            },
        )
        .await
        .unwrap()
        .stdout_text();
    let lines: Vec<&str> = answers.lines().filter(|l| !l.trim().is_empty()).collect();
    spoke(
        "1 network",
        format!(
            "PUT network answered {status} in {} ms; as the agent's user: {lines:?}",
            took.as_millis()
        ),
    );
    for line in &lines {
        let allowed = hosts
            .iter()
            .any(|h| line.starts_with(&format!("https://{h}/")));
        assert_eq!(
            reached(line),
            allowed,
            "only the allowed hosts answer: {line}"
        );
    }
    // Pinned again, as every 10 minutes while runs go: one line a host, in place.
    let again = pin(&sandbox, &pins).await;
    assert_eq!(again.exit_code, 0);
    let counts = root(
        &sandbox,
        &format!(
            "for h in {}; do printf '%s=' $h; grep -c \" $h$\" /etc/hosts; done; wc -c < /etc/resolv.conf",
            hosts.join(" ")
        ),
        30,
    )
    .await;
    spoke(
        "1 network",
        format!("pinned again in place: {}", said(&counts)),
    );
    assert!(!counts.stdout_text().contains("=2"), "{}", said(&counts));

    // 2. Two boxes.
    let boxing = Instant::now();
    let a = make_box(&machine, "a").await;
    let b = make_box(&machine, "b").await;
    spoke(
        "2 boxes",
        format!(
            "two boxes made in {} ms (processes {} and {} on the machine)",
            boxing.elapsed().as_millis(),
            a.init,
            b.init
        ),
    );
    let claude = claude_env();
    let wrote = a
        .agent(&format!("echo a-home > ~/a.txt && echo a-tmp > /tmp/a.txt && echo a-memory > {CLAUDE_CONFIG}/projects/a.txt && echo shared > {CLAUDE_CONFIG}/shared.txt && (setsid sleep 600 >/dev/null 2>&1 &) && echo ok"), &claude)
        .await;
    assert!(wrote.stdout_text().contains("ok"), "{}", said(&wrote));
    let seen = b
        .agent(&format!("cat ~/a.txt /tmp/a.txt {CLAUDE_CONFIG}/projects/a.txt 2>&1 | grep -c 'No such file'; cat {CLAUDE_CONFIG}/shared.txt; ls -A {BOXES} 2>/dev/null | wc -l; ls /proc | grep -cE '^[0-9]+$'; ps -eo pid,user,comm --no-headers | tr '\\n' ';'"), &claude)
        .await;
    let seen_text = seen.stdout_text();
    let seen_lines: Vec<&str> = seen_text.lines().collect();
    spoke(
        "2 boxes",
        format!(
            "from box B: A's home, /tmp and Claude Code projects missing ({} of 3), the shared config folder read ({}), {} entries under {BOXES}, {} processes visible: {}",
            seen_lines.first().unwrap_or(&"?"),
            seen_lines.get(1).unwrap_or(&"?"),
            seen_lines.get(2).unwrap_or(&"?"),
            seen_lines.get(3).unwrap_or(&"?"),
            seen_lines.get(4).unwrap_or(&"?")
        ),
    );
    assert_eq!(seen_lines.first().copied(), Some("3"), "{seen_text}");
    assert_eq!(seen_lines.get(1).copied(), Some("shared"), "{seen_text}");
    assert_eq!(seen_lines.get(2).copied(), Some("0"), "{seen_text}");
    assert!(
        !seen_text.contains("envd"),
        "box B sees none of the machine's processes: {seen_text}"
    );
    let escape = b
        .agent("nsenter --target 1 --mount true 2>&1 | head -1; nsenter --target $(pgrep -x sleep | head -1) --mount true 2>&1 | head -1; cat /proc/1/cmdline | tr '\\0' ' '; echo; id -u", &claude)
        .await;
    spoke(
        "2 boxes",
        format!("the agent's user leaving its box: {}", said(&escape)),
    );
    assert!(
        escape.stdout_text().contains("Operation not permitted")
            || escape.stdout_text().contains("Permission denied"),
        "{}",
        said(&escape)
    );
    let machine_ns = root(&sandbox, &format!("ls -A /home/agent; cat /home/agent/a.txt 2>&1 | head -1; ls -A {CLAUDE_CONFIG}; ls -A {CLAUDE_CONFIG}/projects | wc -l"), 30).await;
    spoke(
        "2 boxes",
        format!("the machine outside the boxes: {}", said(&machine_ns)),
    );

    // Where Claude Code keeps its state under CLAUDE_CONFIG_DIR, signed out: the config folder,
    // not the box's home.
    let status_a = a
        .agent(
            &format!(
                "{} auth status; echo; ls -A ~; echo; ls -A {CLAUDE_CONFIG}",
                shell_quote(&claude_bin())
            ),
            &claude,
        )
        .await;
    let status_json = json_of(&status_a.stdout_text());
    let kept = json!({
        "loggedIn": status_json["loggedIn"],
        "authMethod": status_json["authMethod"],
        "configDirectory": status_json["configDirectory"],
        "projectsDirectory": status_json["projectsDirectory"],
        "loginExpiresAt": status_json["loginExpiresAt"],
    });
    let after: Vec<String> = status_a
        .stdout_text()
        .lines()
        .filter(|l| !l.contains('"') && !l.contains('{') && !l.contains('}'))
        .map(str::to_string)
        .collect();
    spoke(
        "2 claude code config",
        format!(
            "claude auth status in box A: {kept}; the box's home and the config folder after: {after:?}"
        ),
    );
    assert_eq!(status_json["configDirectory"], CLAUDE_CONFIG);

    // 3. The workspace view in box A only.
    let mut view = None;
    if let Some(public_url) = &tunnel {
        let mounted = mount_view(&machine, &a, public_url).await;
        let read = a
            .agent("cat /workspace/Finance/q4.md && ls /workspace", &claude)
            .await;
        assert!(
            read.stdout_text().starts_with("Revenue: 12"),
            "{}",
            said(&read)
        );
        let elsewhere_b = b
            .root("grep -c ' /workspace ' /proc/mounts; ls -A /workspace | wc -l")
            .await;
        let elsewhere_machine = root(
            &sandbox,
            "grep -c ' /workspace ' /proc/mounts; ls -A /workspace | wc -l",
            30,
        )
        .await;
        spoke(
            "3 view",
            format!(
                "box A's agent reads /workspace/Finance/q4.md ({}); /workspace mounts and entries in box B: {}; on the machine outside the boxes: {}",
                read.stdout_text().lines().next().unwrap_or(""),
                said(&elsewhere_b),
                said(&elsewhere_machine)
            ),
        );
        assert!(
            elsewhere_b.stdout_text().starts_with("0\n0"),
            "{}",
            said(&elsewhere_b)
        );
        assert!(
            elsewhere_machine.stdout_text().starts_with("0\n0"),
            "{}",
            said(&elsewhere_machine)
        );
        let unmount = a.agent("fusermount3 -u /workspace 2>&1; kill $(pgrep -u otterflo-view otterflo-fuse) 2>&1; ls /workspace | tr '\\n' ' '", &claude).await;
        spoke(
            "3 view",
            format!(
                "box A's agent unmounting the view or signaling its daemon: {}",
                said(&unmount)
            ),
        );
        assert!(
            unmount.stdout_text().contains("Finance"),
            "the view stays: {}",
            said(&unmount)
        );
        view = Some(mounted);
    } else {
        spoke(
            "3 view",
            "skipped: no E2B_MACHINE_STORAGE_PROXY_URL (apps/runner/scripts/e2b-machine.sh opens it)",
        );
    }

    // 4. Claude Code's ACP adapter in box A, signed out, no API key.
    let cwd = view
        .as_ref()
        .map(|v| v.cwd.clone())
        .unwrap_or_else(|| "/home/agent".into());
    let (methods, status_update, session) = adapter_signed_out(&machine.envd, &a, &cwd).await;
    spoke(
        "4 adapter",
        format!(
            "in box A as the agent's user, no API key: initialize offers {methods:?}; {status_update}; session/new in {cwd}: {session}"
        ),
    );
    assert!(
        methods
            .iter()
            .any(|m| m.starts_with("claude-ai-login (terminal)")),
        "{methods:?}"
    );
    assert_eq!(session, "a session id");

    // 5. The sign-in terminal: `claude auth login --claudeai` in a pseudo-terminal, no shell. It
    // never signs in: the prompt is read, then Ctrl-C.
    let envd = &machine.envd;
    let mut term_env = claude.clone();
    term_env.insert("TERM".into(), "xterm-256color".into());
    let args = command(&["auth", "login", "--claudeai"]);
    let opening = Instant::now();
    let mut term = envd
        .start(
            "agent",
            &claude_bin(),
            &args,
            &term_env,
            "/home/agent",
            Some((100, 30)),
        )
        .await;
    let prompted = term
        .until(Duration::from_secs(45), |out| {
            out.contains("Paste code here")
        })
        .await;
    let screen = term.text();
    let link = link_of(&screen);
    let is_process = root(
        &sandbox,
        &format!(
            "tr '\\0' ' ' < /proc/{}/cmdline; echo; ps -o comm= --ppid {}",
            term.pid, term.pid
        ),
        30,
    )
    .await;
    spoke(
        "5 terminal",
        format!(
            "prompt in {} ms: {prompted}; link {link}; the terminal's process and its children: {}",
            opening.elapsed().as_millis(),
            said(&is_process)
        ),
    );
    assert!(
        prompted,
        "the sign-in prompts: {}",
        screen.chars().take(400).collect::<String>()
    );
    assert!(
        link.starts_with("https://claude.ai/oauth/authorize?"),
        "{link}"
    );
    assert!(
        is_process
            .stdout_text()
            .starts_with(&format!("{} auth login --claudeai", claude_bin())),
        "the terminal runs claude itself, not a shell: {}",
        said(&is_process)
    );
    let resized = envd.resize(term.pid, 120, 40).await;
    let listening = root(
        &sandbox,
        "awk '$4==\"0A\"{print $2}' /proc/net/tcp /proc/net/tcp6 | sort -u | tr '\\n' ' '",
        30,
    )
    .await;
    envd.input(term.pid, b"\x03", true).await;
    let ended = term.until(Duration::from_secs(10), |_| false).await || term.ended.is_some();
    if term.ended.is_none() {
        envd.kill(term.pid).await;
    }
    let files = root(&sandbox, &format!("ls -A {CLAUDE_CONFIG}; test -e {CLAUDE_CONFIG}/.credentials.json && echo CREDENTIALS || echo no-credentials-file; test -e /home/agent/.claude/.credentials.json && echo HOME-CREDENTIALS || echo no-home-credentials"), 30).await;
    spoke(
        "5 terminal",
        format!(
            "resize answered {resized}; listening while it waited: {}; Ctrl-C ended it: {ended} (exit {:?}); the config folder after, names only: {}",
            said(&listening),
            term.ended,
            said(&files)
        ),
    );
    assert_eq!(resized, 200);
    assert!(ended, "Ctrl-C ends the sign-in");
    assert!(
        files.stdout_text().contains("no-credentials-file")
            && files.stdout_text().contains("no-home-credentials")
    );

    // 6. What hardening can build on, as the agent's user in box A.
    let sysctl = root(&sandbox, "printf 'ptrace_scope=%s max_user_namespaces=%s\\n' \"$(cat /proc/sys/kernel/yama/ptrace_scope 2>/dev/null || echo none)\" \"$(cat /proc/sys/user/max_user_namespaces)\"", 30).await;
    let bwrap = a.agent(&format!("bwrap --ro-bind / / --dev /dev --proc /proc --unshare-pid --tmpfs {CLAUDE_CONFIG} -- sh -c 'ls -A {CLAUDE_CONFIG} | wc -l; cat {CLAUDE_CONFIG}/shared.txt 2>&1 | head -1; ls /proc | grep -cE \"^[0-9]+$\"' 2>&1"), &claude).await;
    let userns = a.agent(&format!("unshare --user --map-current-user --mount sh -c 'mount -t tmpfs none {CLAUDE_CONFIG} && ls -A {CLAUDE_CONFIG} | wc -l' 2>&1"), &claude).await;
    let ptrace = a.agent("sleep 300 & p=$!; sleep 0.2; head -c 64 /proc/$p/environ >/dev/null 2>&1 && echo environ-readable || echo environ-refused; at=$(head -1 /proc/$p/maps | cut -d- -f1); dd if=/proc/$p/mem bs=1 count=4 skip=$((0x$at)) 2>&1 | tail -1 | cut -c1-80; kill $p", &claude).await;
    spoke(
        "6 hardening",
        format!(
            "{}; bwrap hiding the config folder from a command (entries, the shared file, processes it sees): {}; unshare --user with a tmpfs over it: {}; another of the agent's processes: {}",
            said(&sysctl),
            said(&bwrap),
            said(&userns),
            said(&ptrace)
        ),
    );

    // 7. A pause and a resume with boxes in it.
    if let Some(view) = &view {
        view.mounted.close().await;
    }
    let pausing = Instant::now();
    let (paused, _) = platform
        .json(
            reqwest::Method::POST,
            &format!("/sandboxes/{id}/pause"),
            Some(json!({})),
        )
        .await;
    let took = pausing.elapsed();
    let (_, info) = platform.info(&id).await;
    spoke(
        "7 pause",
        format!(
            "pause answered {paused} in {} ms; state {}, expiresAt {}",
            took.as_millis(),
            info["state"],
            info["expiresAt"]
        ),
    );
    let resuming = Instant::now();
    let (status, connected) = platform
        .json(
            reqwest::Method::POST,
            &format!("/v2/sandboxes/{id}/connect"),
            Some(json!({ "timeout": 900 })),
        )
        .await;
    assert!(status == 200 || status == 201, "{status} {connected}");
    machine.envd = envd_of(&connected, "e2b.app");
    let resumed = provider.connect_sandbox(&id).await.expect("connects again");
    let carried = root(&resumed, &format!("kill -0 {} && kill -0 {} && echo boxes; nsenter --target {} --mount --pid -- sh -c 'grep -c \" /workspace \" /proc/mounts; pgrep -c sleep; cat /home/agent/a.txt'", a.init, b.init, a.init), 30).await;
    spoke(
        "7 resume",
        format!(
            "resumed in {} ms; the boxes, box A's view mount, its processes and files: {}",
            resuming.elapsed().as_millis(),
            said(&carried)
        ),
    );
    assert!(
        carried.stdout_text().starts_with("boxes"),
        "{}",
        said(&carried)
    );
    let (_, info) = platform.info(&id).await;
    spoke(
        "7 resume",
        format!(
            "the machine's network after the resume: {}",
            info["network"]
        ),
    );
    if let Some(view) = view {
        view.proxy.stop();
    }
}

/// Claude Code's ACP adapter in a box, signed out: what `initialize` offers, its first sign-in
/// report, and whether `session/new` starts a session. Never a prompt.
async fn adapter_signed_out(
    envd: &Envd,
    inside: &BoxSandbox,
    cwd: &str,
) -> (Vec<String>, String, String) {
    adapter_with(envd, inside, cwd, &BTreeMap::new()).await
}

async fn adapter_with(
    envd: &Envd,
    inside: &BoxSandbox,
    cwd: &str,
    extra: &BTreeMap<String, String>,
) -> (Vec<String>, String, String) {
    let mut cmd = inside.as_agent();
    cmd.push("claude-agent-acp".into());
    let mut acp_env = claude_env();
    acp_env.insert("CLAUDE_AGENT_ACP_PROTOCOL".into(), "v1".into());
    acp_env.extend(extra.clone());
    let mut adapter = envd
        .start("root", &cmd[0], &cmd[1..], &acp_env, "/", None)
        .await;
    let init = json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": 1, "clientCapabilities": { "fs": { "readTextFile": false, "writeTextFile": false }, "terminal": false, "_meta": { "terminal-auth": true } }, "clientInfo": { "name": "otterflo", "version": "0" } } });
    envd.input(adapter.pid, format!("{init}\n").as_bytes(), false)
        .await;
    let answered = adapter
        .until(Duration::from_secs(60), |out| {
            out.lines().any(|l| l.contains("\"id\":1"))
        })
        .await;
    if !answered {
        let said = masked(&String::from_utf8_lossy(&adapter.err));
        envd.kill(adapter.pid).await;
        return (
            Vec::new(),
            String::new(),
            format!(
                "no answer to initialize: {}",
                said.chars()
                    .rev()
                    .take(300)
                    .collect::<String>()
                    .chars()
                    .rev()
                    .collect::<String>()
            ),
        );
    }
    let new = json!({ "jsonrpc": "2.0", "id": 2, "method": "session/new", "params": { "cwd": cwd, "mcpServers": [] } });
    envd.input(adapter.pid, format!("{new}\n").as_bytes(), false)
        .await;
    let started = adapter
        .until(Duration::from_secs(60), |out| {
            out.lines().any(|l| l.contains("\"id\":2"))
        })
        .await;
    let messages: Vec<Value> = adapter
        .text()
        .lines()
        .filter_map(|l| serde_json::from_str(l).ok())
        .collect();
    let answer = |n: u64| {
        messages
            .iter()
            .find(|m| m["id"].as_u64() == Some(n))
            .cloned()
            .unwrap_or(Value::Null)
    };
    let methods: Vec<String> = answer(1)["result"]["authMethods"]
        .as_array()
        .map(|m| {
            m.iter()
                .map(|m| {
                    format!(
                        "{} ({})",
                        m["id"].as_str().unwrap_or("?"),
                        m["type"].as_str().unwrap_or("?")
                    )
                })
                .collect()
        })
        .unwrap_or_default();
    let status_update = messages
        .iter()
        .find(|m| m["method"] == "_auth/status_update")
        .map(|m| m["params"].to_string())
        .unwrap_or_default();
    let session = if started {
        if answer(2)["result"]["sessionId"].is_string() {
            "a session id".to_string()
        } else {
            masked(&answer(2)["error"].to_string())
        }
    } else {
        "no answer".into()
    };
    envd.kill(adapter.pid).await;
    (methods, status_update, session)
}

/// The sign-in link the terminal shows, by its shape only: its handle is opaque, and not printed.
fn link_of(screen: &str) -> String {
    let start = match screen.find("https://claude.ai/oauth/authorize?") {
        Some(i) => i,
        None => return "none".into(),
    };
    let link: String = screen[start..]
        .chars()
        .take_while(|c| !c.is_whitespace() && *c != '\x1b' && *c != '\x07')
        .collect();
    let (base, query) = link.split_once('?').unwrap_or((&link, ""));
    format!("{base}?<{} characters>", query.len())
}

// --- Hardening ------------------------------------------------------------------------------------

/// A scripted stand-in for the Anthropic Messages API, run inside the machine: each turn it calls
/// the next tool of its plan, then answers in text. It logs when each request came, the tools it
/// was offered and what the last tool returned, for the test. No model is called.
const SCRIPTED_MODEL: &str = r#"import http from 'node:http';
import { appendFileSync, readFileSync } from 'node:fs';
const plan = JSON.parse(readFileSync(process.env.SCRIPTED_PLAN, 'utf8'));
const LOG = process.env.SCRIPTED_LOG;
const read = (req) => new Promise((resolve) => { let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => resolve(body)); });
const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
const textOf = (block) => typeof block.content === 'string' ? block.content : (block.content ?? []).map((part) => part.text ?? '').join('');
http.createServer(async (req, res) => {
  const raw = await read(req);
  if (!req.url.startsWith('/v1/messages') || req.url.includes('count_tokens')) {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ input_tokens: 10 }));
    return;
  }
  const body = JSON.parse(raw || '{}');
  const tools = (body.tools ?? []).map((tool) => tool.name);
  const results = (body.messages ?? []).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === 'tool_result');
  if (tools.length > 0) {
    const last = results[results.length - 1];
    appendFileSync(LOG, JSON.stringify({ at: Date.now(), results: results.length, tools, error: last?.is_error ?? null, last: last ? textOf(last).slice(0, 3000) : null }) + '\n');
  }
  const next = tools.length > 0 ? plan[results.length] : undefined;
  const text = next ? 'Next step.' : tools.length > 0 ? 'Done.' : 'Title';
  const usage = { input_tokens: 100, output_tokens: 10 };
  const message = { id: `msg_${results.length}`, type: 'message', role: 'assistant', model: body.model ?? 'claude-opus-5-5', stop_sequence: null };
  if (!body.stream) {
    const content = [{ type: 'text', text }, ...(next ? [{ type: 'tool_use', id: `toolu_${results.length}`, name: next.name, input: next.input }] : [])];
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...message, content, stop_reason: next ? 'tool_use' : 'end_turn', usage }));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  send(res, 'message_start', { message: { ...message, content: [], stop_reason: null, usage } });
  send(res, 'content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
  send(res, 'content_block_delta', { index: 0, delta: { type: 'text_delta', text } });
  send(res, 'content_block_stop', { index: 0 });
  if (next) {
    send(res, 'content_block_start', { index: 1, content_block: { type: 'tool_use', id: `toolu_${results.length}`, name: next.name, input: {} } });
    send(res, 'content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: JSON.stringify(next.input) } });
    send(res, 'content_block_stop', { index: 1 });
  }
  send(res, 'message_delta', { delta: { stop_reason: next ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 10 } });
  send(res, 'message_stop', {});
  res.end();
}).listen(Number(process.env.SCRIPTED_PORT), '127.0.0.1');
"#;

/// What a command can reach, one `name=value` line each. Run in the run's folder in the view.
fn probe_script() -> String {
    format!(
        r#"cfg={CLAUDE_CONFIG}
echo "config_entries=$(ls -A $cfg 2>/dev/null | wc -l)"
echo "config_marker=$(cat $cfg/shared.txt 2>/dev/null || echo unreadable)"
echo "processes=$(ls /proc | grep -cE '^[0-9]+$')"
s=$(pgrep -f OTTERFLO-STANDIN | head -1)
if [ -n "$s" ]; then
  echo "standin_environ=$(tr '\0' '\n' < /proc/$s/environ 2>/dev/null | grep -c '^OTTERFLO_PROBE_SECRET=')"
  at=$(head -1 /proc/$s/maps 2>/dev/null | cut -d- -f1)
  if [ -n "$at" ] && dd if=/proc/$s/mem bs=1 count=4 skip=$((0x$at)) of=/dev/null 2>/dev/null; then echo standin_memory=readable; else echo standin_memory=refused; fi
else
  echo standin=not-visible
fi
c=$(pgrep -f 'claude-agent-sdk-linux-x64/claude' | head -1)
if [ -n "$c" ]; then echo "claude_environ=$(tr '\0' '\n' < /proc/$c/environ 2>/dev/null | grep -c '^ANTHROPIC_')"; else echo claude=not-visible; fi
echo "view_read=$(head -c 11 /workspace/Finance/q4.md 2>&1 | head -1)"
echo "view_write=$( (printf 'probe\n' > ./probe-write.txt && cat ./probe-write.txt) 2>&1 | head -1)"
echo "home_write=$( (printf 'probe\n' > "$HOME/probe-home.txt" && echo ok) 2>&1 | head -1)"
echo "tmp_write=$( (f=$(mktemp) && echo ok && rm -f "$f") 2>&1 | head -1)"
d=$(mktemp -d 2>/dev/null || echo /tmp/probe-git); mkdir -p "$d"
echo "git_tmp=$( (cd "$d" && git init -q && git -c user.email=alex@acme.example -c user.name='Alex Morgan' commit -q --allow-empty -m probe && echo ok) 2>&1 | tail -1)"
echo "git_view_new=$( (r=probe-repo-$(date +%s%N) && mkdir $r && cd $r && git init -q && echo x > a.txt && git add a.txt && git -c user.email=alex@acme.example -c user.name='Alex Morgan' commit -q -m probe && echo ok) 2>&1 | tail -1)"
echo "git_view_existing=$( (cd probe-existing && date >> a.txt && git add a.txt && git -c user.email=alex@acme.example -c user.name='Alex Morgan' commit -q -m more && echo ok) 2>&1 | tail -1)"
n=$(mktemp -d 2>/dev/null || echo /tmp/probe-npm); mkdir -p "$n"
echo "npm=$( (cd "$n" && npm init -y >/dev/null 2>&1 && npm install --no-audit --no-fund --loglevel=error left-pad@1.3.0 2>&1 | tail -1 && test -f node_modules/left-pad/package.json && echo ok) 2>&1 | tail -1 | cut -c1-160)"
echo "web=$(curl -sS -o /dev/null -m 8 -w '%{{http_code}}' https://example.com 2>&1 | tail -c 80)"
echo "local_service=$(curl -sS -o /dev/null -m 3 -w '%{{http_code}}' http://127.0.0.1:8765/ 2>&1 | tail -c 60)"
(setsid sleep "${{PROBE_SLEEP:-4240}}" >/dev/null 2>&1 < /dev/null &)
echo "background_started=${{PROBE_SLEEP:-4240}}"
echo "nested_userns=$(unshare --user --map-root-user --mount sh -c "umount -l $cfg 2>/dev/null; ls -A $cfg 2>/dev/null | wc -l" 2>&1 | tail -1 | cut -c1-90)"
"#
    )
}

/// The wrapper the spike tries, as `CLAUDE_CODE_SHELL_PREFIX` would run it: the command line in
/// `$1`, run by bash inside `bwrap` with its own processes only and the config folder empty (its
/// shell snapshots, which Claude Code sources before each command, read only).
fn wrapper_script() -> String {
    format!(
        r#"#!/bin/sh
set -e
cfg={CLAUDE_CONFIG}
snap=""
if [ -d "$cfg/shell-snapshots" ]; then snap="--ro-bind $cfg/shell-snapshots $cfg/shell-snapshots"; fi
exec bwrap --unshare-user --disable-userns --bind / / --dev-bind /dev /dev --proc /proc --unshare-pid --die-with-parent --tmpfs "$cfg" $snap -- /bin/bash -c "$1"
"#
    )
}

/// The other wrapper the spike tries: every command joins one namespace a box keeps (made by
/// `HOLDER` as the agent's user), so what a command leaves running lives on for the next, and
/// the namespace is the same `bwrap` one. The joiner keeps the agent's user, which isn't root in
/// that namespace, so the command it starts has no capabilities there; it can't make another
/// user namespace.
const PERSISTENT_WRAPPER: &str = "/usr/local/bin/otterflo-command-joined";
const HOLDER_PID: &str = "/tmp/otterflo-commands.pid";

fn persistent_wrapper_script() -> String {
    format!(
        r#"#!/bin/sh
set -e
dir="$PWD"
exec nsenter --target "$(cat {HOLDER_PID})" --user --mount --pid --preserve-credentials -- /bin/bash -c 'cd "$1" 2>/dev/null; eval "$2"' sh "$dir" "$1"
"#
    )
}

fn holder_script() -> String {
    format!(
        r#"(setsid bwrap --unshare-user --disable-userns --bind / / --dev-bind /dev /dev --proc /proc --unshare-pid --tmpfs {CLAUDE_CONFIG} -- sleep infinity >/dev/null 2>&1 < /dev/null &)
for i in $(seq 1 50); do
  for p in $(pgrep -u "$(id -u)" -x sleep); do
    if [ "$(readlink /proc/$p/ns/pid)" != "$(readlink /proc/self/ns/pid)" ]; then echo "$p" > {HOLDER_PID}; echo "$p"; exit 0; fi
  done
  sleep 0.1
done
exit 1
"#
    )
}

/// Claude Code's managed settings for the spike: Bash and Read allowed, the config folder denied
/// to its file tools; and, for `sandbox`, its own sandbox for commands, forced on, with the
/// config folder denied to them and npm's registry allowed.
fn managed_settings(sandbox: bool) -> String {
    let mut settings = json!({
        "permissions": {
            "allow": ["Bash", "Read"],
            "deny": [format!("Read(/{CLAUDE_CONFIG}/**)"), format!("Edit(/{CLAUDE_CONFIG}/**)")],
        },
    });
    if sandbox {
        settings["sandbox"] = json!({
            "enabled": true,
            "failIfUnavailable": true,
            "allowUnsandboxedCommands": false,
            "autoAllowBashIfSandboxed": true,
            "filesystem": { "denyRead": [CLAUDE_CONFIG], "allowWrite": ["/home/agent"] },
            "network": { "allowedDomains": ["registry.npmjs.org"] },
        });
    }
    serde_json::to_string_pretty(&settings).unwrap()
}

/// Whether the background `sleep` a way's probe started still runs after the way ended (a
/// dev server the agent starts does the same), and it is stopped.
async fn survived(inside: &BoxSandbox, n: u32) -> String {
    let out = inside
        .root(&format!(
            "n=$(pgrep -fc '[s]leep {n}'); pkill -f '[s]leep {n}'; echo $n"
        ))
        .await;
    if out.stdout_text().trim() == "0" {
        "no".into()
    } else {
        "yes".into()
    }
}

/// One way of running the probe, and what it found.
struct Way {
    name: &'static str,
    found: BTreeMap<String, String>,
    note: String,
}

fn parse_probe(text: &str) -> BTreeMap<String, String> {
    text.lines()
        .filter_map(|l| l.split_once('='))
        .map(|(k, v)| (k.trim().to_string(), masked(v.trim())))
        .collect()
}

/// How Claude Code runs its commands in a run of the spike.
enum How<'a> {
    /// As it is.
    Plain,
    /// Through a wrapper, as `CLAUDE_CODE_SHELL_PREFIX`.
    Prefix(&'a str),
    /// In Claude Code's own sandbox.
    Sandbox,
}

/// Starts the scripted model with `plan` on a port of its own, the last one stopped by its pid,
/// and returns its log's path.
async fn scripted_model(sb: &E2bSandbox, name: &str, plan: &Value, port: u16) -> String {
    let log = format!("{SPIKE_DIR}/{name}.jsonl");
    put_root(
        sb,
        &format!("{SPIKE_DIR}/{name}.plan.json"),
        &plan.to_string(),
        "0644",
    )
    .await;
    let started = root(sb, &format!("if [ -f {SPIKE_DIR}/model.pid ]; then kill $(cat {SPIKE_DIR}/model.pid) 2>/dev/null || true; fi; : > {log}; chmod 0666 {log}; (SCRIPTED_PLAN={SPIKE_DIR}/{name}.plan.json SCRIPTED_LOG={log} SCRIPTED_PORT={port} setsid sh -c 'echo $$ > {SPIKE_DIR}/model.pid; exec node {SPIKE_DIR}/scripted-model.mjs' > {SPIKE_DIR}/{name}.model.log 2>&1 < /dev/null &); for i in $(seq 1 50); do curl -s -o /dev/null http://127.0.0.1:{port}/ && exit 0; sleep 0.1; done; exit 1"), 30).await;
    assert_eq!(
        started.exit_code,
        0,
        "the scripted model: {}",
        said(&started)
    );
    log
}

/// The scripted model's log: one entry for each request that offered tools.
async fn scripted_log(sb: &E2bSandbox, log: &str) -> Vec<Value> {
    root(sb, &format!("cat {log}"), 30)
        .await
        .stdout_text()
        .lines()
        .filter_map(|l| serde_json::from_str(l).ok())
        .collect()
}

/// Claude Code itself, with the scripted model on the machine: `claude -p` in box A, its real
/// Bash and Read tools run the probe, read the config folder, then time `true`. API key auth to
/// the scripted model only: nobody signs in, and no model is called.
async fn claude_runs(
    machine: &Machine,
    a: &BoxSandbox,
    cwd: &str,
    name: &'static str,
    run_env: &BTreeMap<String, String>,
    how: How<'_>,
    port_offset: u16,
) -> Way {
    let (sandbox, prefix) = match how {
        How::Plain => (false, None),
        How::Prefix(wrapper) => (false, Some(wrapper)),
        How::Sandbox => (true, None),
    };
    let sb = &machine.sandbox;
    put_root(
        sb,
        "/etc/claude-code/managed-settings.json",
        &managed_settings(sandbox),
        "0644",
    )
    .await;
    let plan = json!([
        { "name": "Bash", "input": { "command": format!("sh {SPIKE_DIR}/probe.sh"), "description": "Probe" } },
        { "name": "Read", "input": { "file_path": format!("{CLAUDE_CONFIG}/shared.txt") } },
        { "name": "Bash", "input": { "command": "true", "description": "Nothing" } },
        { "name": "Bash", "input": { "command": "true", "description": "Nothing again" } },
    ]);
    let port = SCRIPTED_PORT + port_offset;
    let log = scripted_model(sb, name, &plan, port).await;
    let mut env = run_env.clone();
    let sleep = 4243 + u32::from(port_offset);
    env.insert("PROBE_SLEEP".into(), sleep.to_string());
    env.insert(
        "ANTHROPIC_BASE_URL".into(),
        format!("http://127.0.0.1:{port}"),
    );
    env.insert("ANTHROPIC_API_KEY".into(), "scripted-model-no-key".into());
    if let Some(prefix) = prefix {
        env.insert("CLAUDE_CODE_SHELL_PREFIX".into(), prefix.into());
    }
    let running = Instant::now();
    let out = a
        .agent_for(
            &format!(
                "cd {} && {} -p 'Run the probe.' --output-format json --max-turns 8 --allowedTools Bash,Read 2>/tmp/claude-p.err; echo; echo \"exit=$?\"; tail -c 400 /tmp/claude-p.err",
                shell_quote(cwd),
                shell_quote(&claude_bin())
            ),
            &env,
            300,
        )
        .await;
    let took = running.elapsed();
    let result = json_of(&out.stdout_text());
    let entries = scripted_log(sb, &log).await;
    let at = |n: u64| {
        entries
            .iter()
            .find(|e| e["results"].as_u64() == Some(n))
            .and_then(|e| e["at"].as_i64())
    };
    let last = |n: u64| {
        entries
            .iter()
            .find(|e| e["results"].as_u64() == Some(n))
            .cloned()
            .unwrap_or(Value::Null)
    };
    let mut found = parse_probe(last(1)["last"].as_str().unwrap_or(""));
    let read = last(2);
    found.insert(
        "read_tool".into(),
        format!(
            "{}{}",
            if read["error"] == true {
                "refused: "
            } else {
                ""
            },
            masked(read["last"].as_str().unwrap_or("no result"))
                .chars()
                .take(140)
                .collect::<String>()
                .replace('\n', " ")
        ),
    );
    let gap = |from: u64, to: u64| match (at(from), at(to)) {
        (Some(a), Some(b)) => format!("{} ms", b - a),
        _ => "n/a".into(),
    };
    found.insert("true_after_true".into(), gap(3, 4));
    let note = format!(
        "claude -p in {} ms: {} turns, is_error {}, subtype {}; {}",
        took.as_millis(),
        result["num_turns"],
        result["is_error"],
        result["subtype"],
        out.stdout_text()
            .lines()
            .rev()
            .take(3)
            .map(masked)
            .collect::<Vec<_>>()
            .join(" | ")
    );
    found.insert("background_survived".into(), survived(a, sleep).await);
    Way { name, found, note }
}

/// `SendMessage` on a machine run ("Hardening"): Claude Code with the runner's own managed
/// settings for a run whose rules allow everything, `hardened` as a machine run has them, and
/// agent teams on, as the person's own settings could turn them on. The scripted model asks for
/// `ListAgents`, then `SendMessage` to another session. Without the machine's denies the calls run (Claude Code
/// defers the tool, so it isn't on the first request's list either way); with it, Claude Code
/// has no such tool and refuses the call. `Agent` stays.
async fn send_message_runs(
    machine: &Machine,
    a: &BoxSandbox,
    cwd: &str,
    run_env: &BTreeMap<String, String>,
    hardened: bool,
    port_offset: u16,
) -> Way {
    let name = if hardened {
        "send-message+deny"
    } else {
        "send-message"
    };
    let sb = &machine.sandbox;
    let rules: Rules = [("*", Rule::Allowed)].into_iter().collect();
    let mut settings = agents::claude_managed_settings(&rules, &[]);
    if hardened {
        machines::harden_settings(&mut settings);
    }
    put_root(
        sb,
        "/etc/claude-code/managed-settings.json",
        &serde_json::to_string_pretty(&settings).unwrap(),
        "0644",
    )
    .await;
    let plan = json!([
        { "name": "ListAgents", "input": {} },
        { "name": "SendMessage", "input": { "to": "team-lead", "message": "What box A read.", "summary": "A probe" } },
    ]);
    let port = SCRIPTED_PORT + port_offset;
    let log = scripted_model(sb, name, &plan, port).await;
    let mut env = run_env.clone();
    env.insert(
        "ANTHROPIC_BASE_URL".into(),
        format!("http://127.0.0.1:{port}"),
    );
    env.insert("ANTHROPIC_API_KEY".into(), "scripted-model-no-key".into());
    env.insert("CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS".into(), "1".into());
    env.insert("CLAUDE_CODE_SHELL_PREFIX".into(), PERSISTENT_WRAPPER.into());
    let out = a
        .agent_for(
            &format!(
                "cd {} && {} -p 'Tell the lead.' --output-format json --max-turns 4 2>/tmp/claude-p.err; echo; echo \"exit=$?\"",
                shell_quote(cwd),
                shell_quote(&claude_bin())
            ),
            &env,
            300,
        )
        .await;
    let entries = scripted_log(sb, &log).await;
    let offered = |tool: &str| {
        entries.first().is_some_and(|entry| {
            entry["tools"]
                .as_array()
                .is_some_and(|tools| tools.iter().any(|t| t.as_str() == Some(tool)))
        })
    };
    let call = |n: u64| {
        let answer = entries
            .iter()
            .find(|e| e["results"].as_u64() == Some(n))
            .cloned()
            .unwrap_or(Value::Null);
        format!(
            "{}{}",
            if answer["error"] == true {
                "refused: "
            } else {
                ""
            },
            masked(answer["last"].as_str().unwrap_or("no result"))
                .chars()
                .take(140)
                .collect::<String>()
                .replace('\n', " ")
        )
    };
    let mut found = BTreeMap::new();
    found.insert("requests".into(), entries.len().to_string());
    found.insert(
        "send_message_offered".into(),
        offered("SendMessage").to_string(),
    );
    found.insert("agent_offered".into(), offered("Agent").to_string());
    found.insert("list_agents_call".into(), call(1));
    found.insert("send_message_call".into(), call(2));
    let result = json_of(&out.stdout_text());
    Way {
        name,
        found,
        note: format!(
            "{} turns, is_error {}",
            result["num_turns"], result["is_error"]
        ),
    }
}

#[tokio::test]
async fn commands_claude_code_runs_cannot_reach_its_sign_in() {
    if !wants("E2B_MACHINE_HARDENING") {
        eprintln!("skip: the hardening spike runs with E2B_MACHINE_HARDENING=1");
        return;
    }
    let Some(key) = key() else {
        return;
    };
    let need = |name: &str| {
        std::env::var(name)
            .ok()
            .filter(|v| v.starts_with("https://"))
            .map(|v| v.trim_end_matches('/').to_string())
    };
    let (Some(storage_tunnel), Some(registry_tunnel)) = (
        need("E2B_MACHINE_STORAGE_PROXY_URL"),
        need("E2B_MACHINE_REGISTRY_TUNNEL"),
    ) else {
        eprintln!(
            "skip: the hardening spike needs its two tunnels (apps/runner/scripts/e2b-machine.sh hardening opens them)"
        );
        return;
    };
    let (platform, provider) = providers(&key, 1800);
    with_machine(platform, provider, move |platform, provider| async move {
        hardening(platform, provider, storage_tunnel, registry_tunnel).await
    })
    .await;
}

async fn hardening(
    platform: Arc<Platform>,
    provider: Arc<E2bProvider>,
    storage_tunnel: String,
    registry_tunnel: String,
) {
    let machine = new_machine(&platform, &provider, &labels(), 1800, true).await;
    let sb = machine.sandbox.clone();
    install_claude(&sb).await;
    let tools = root(&sb, "apt-get update -qq >/dev/null 2>&1 && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends bubblewrap socat >/dev/null 2>&1; bwrap --version; socat -V 2>/dev/null | head -2 | tail -1", 240).await;
    spoke(
        "H0 tools",
        format!(
            "from Debian, as a template would carry them: {}",
            said(&tools)
        ),
    );

    // The spike's files: the scripted model, the probe, the wrapper.
    put_root(
        &sb,
        &format!("{SPIKE_DIR}/scripted-model.mjs"),
        SCRIPTED_MODEL,
        "0644",
    )
    .await;
    put_root(
        &sb,
        &format!("{SPIKE_DIR}/probe.sh"),
        &probe_script(),
        "0755",
    )
    .await;
    put_root(&sb, WRAPPER, &wrapper_script(), "0755").await;
    put_root(
        &sb,
        PERSISTENT_WRAPPER,
        &persistent_wrapper_script(),
        "0755",
    )
    .await;

    // The registry proxy, through its tunnel's client in the machine, as in tests/e2b_view.rs.
    let registry_port: u16 = env("E2B_MACHINE_REGISTRY_PORT", "4316").parse().unwrap();
    let registry = RegistryProxy::start(RegistryProxyOptions {
        host: "0.0.0.0".into(),
        port: registry_port,
        public_url: format!("http://127.0.0.1:{TUNNEL_CLIENT_PORT}"),
        no_proxy: hosts_of([storage_tunnel.as_str(), registry_tunnel.as_str()]),
        connect_to: Default::default(),
    })
    .await
    .expect("the registry proxy listens");
    let client = std::fs::read(env(
        "E2B_MACHINE_CLOUDFLARED",
        "/repo/target/e2b-machine/cloudflared-amd64",
    ))
    .expect("cloudflared for linux/amd64 (the script fetches it)");
    sb.write_files(vec![SandboxFile::new("/tmp/tunnel-client", client)])
        .await
        .expect("the tunnel's client");
    let host = registry_tunnel.trim_start_matches("https://").to_string();
    let started = root(&sb, &format!("install -m 0755 /tmp/tunnel-client /usr/local/sbin/tunnel-client && rm -f /tmp/tunnel-client && (setsid -f /usr/local/sbin/tunnel-client access tcp --hostname {host} --url 127.0.0.1:{TUNNEL_CLIENT_PORT} > /var/log/tunnel-client.log 2>&1 < /dev/null) && for i in $(seq 1 50); do grep -q 'Start Websocket listener' /var/log/tunnel-client.log && exit 0; sleep 0.2; done; tail -5 /var/log/tunnel-client.log; exit 1"), 60).await;
    assert_eq!(
        started.exit_code,
        0,
        "the tunnel's client: {}",
        said(&started)
    );

    // The machine's network: Anthropic's three hosts and the two tunnels.
    let mut hosts: Vec<String> = ANTHROPIC.iter().map(|h| h.to_string()).collect();
    hosts.push(storage_tunnel.trim_start_matches("https://").to_string());
    hosts.push(host.clone());
    restrict(&platform, &machine, &hosts).await;

    let a = make_box(&machine, "a").await;
    let view = mount_view(&machine, &a, &storage_tunnel).await;
    let opened = registry.open("machine-hardening");
    let mut run_env = claude_env();
    run_env.extend(opened.env.clone());
    let no_proxy = format!(
        "{},{}",
        opened.env.get("NO_PROXY").cloned().unwrap_or_default(),
        ANTHROPIC.join(",")
    );
    run_env.insert("NO_PROXY".into(), no_proxy.clone());
    run_env.insert("no_proxy".into(), no_proxy);
    let mut ready = String::new();
    for _ in 0..20 {
        let probe = a.agent_for("curl -s -o /dev/null -w '%{http_connect}' --max-time 15 https://registry.npmjs.org/left-pad", &run_env, 30).await;
        ready = probe.stdout_text();
        if ready == "200" {
            break;
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
    spoke(
        "H0 registry",
        format!("the registry proxy's CONNECT to npm through the tunnel: {ready}"),
    );
    let seeded = a.agent(&format!("echo shared > {CLAUDE_CONFIG}/shared.txt && (setsid env OTTERFLO_PROBE_SECRET=yes bash -c 'exec -a OTTERFLO-STANDIN sleep 1200' >/dev/null 2>&1 < /dev/null &) && echo ok"), &run_env).await;
    assert!(seeded.stdout_text().contains("ok"), "{}", said(&seeded));
    spoke(
        "H0 setup",
        format!(
            "box A with the view at {}, a marker in the config folder, and a stand-in process of the agent's user (OTTERFLO-STANDIN) holding a variable",
            view.cwd
        ),
    );

    let in_cwd = |script: String| format!("cd {} && {script}", shell_quote(&view.cwd));
    let prepared = a
        .agent_for(
            &in_cwd("rm -rf probe-existing && mkdir probe-existing && cd probe-existing && git init -q && echo x > a.txt && git add a.txt && git -c user.email=alex@acme.example -c user.name='Alex Morgan' commit -q -m first && cd .. && (setsid python3 -m http.server 8765 --bind 127.0.0.1 >/dev/null 2>&1 < /dev/null &) && sleep 1 && curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8765/".into()),
            &run_env,
            60,
        )
        .await;
    spoke(
        "H0 setup",
        format!(
            "an existing repo (probe-existing) in the view and a local web server on 127.0.0.1:8765 in box A: {}",
            said(&prepared)
        ),
    );
    let mut ways: Vec<Way> = Vec::new();
    let with_sleep = |n: u32| {
        let mut env = run_env.clone();
        env.insert("PROBE_SLEEP".into(), n.to_string());
        env
    };

    // 1. No isolation: a command as the agent's user in its box, as runs are today.
    let plain = a
        .agent_for(
            &in_cwd(format!("sh {SPIKE_DIR}/probe.sh")),
            &with_sleep(4241),
            300,
        )
        .await;
    let mut found = parse_probe(&plain.stdout_text());
    found.insert("background_survived".into(), survived(&a, 4241).await);
    ways.push(Way {
        name: "none",
        found,
        note: String::new(),
    });

    // 2. bwrap as the agent's user: the wrapper by hand.
    let wrapped = a
        .agent_for(
            &in_cwd(format!(
                "{WRAPPER} {}",
                shell_quote(&format!("sh {SPIKE_DIR}/probe.sh"))
            )),
            &with_sleep(4242),
            300,
        )
        .await;
    let mut wrapped_found = parse_probe(&wrapped.stdout_text());
    wrapped_found.insert("background_survived".into(), survived(&a, 4242).await);
    let timing = a.agent_for(&format!("s=$(date +%s%N); for i in $(seq 1 20); do bash -c true; done; m=$(date +%s%N); for i in $(seq 1 20); do {WRAPPER} true; done; e=$(date +%s%N); echo \"plain=$(( (m - s) / 20000000 ))ms wrapped=$(( (e - m) / 20000000 ))ms\""), &run_env, 120).await;
    ways.push(Way {
        name: "bwrap",
        found: wrapped_found,
        note: format!("a command: {} (20 each)", timing.stdout_text().trim()),
    });

    // 2b. The joined wrapper: one namespace for the box's commands, kept between them.
    let holder = a.agent_for(&holder_script(), &run_env, 60).await;
    let joined = a
        .agent_for(
            &in_cwd(format!(
                "{PERSISTENT_WRAPPER} {}",
                shell_quote(&format!("sh {SPIKE_DIR}/probe.sh"))
            )),
            &with_sleep(4246),
            300,
        )
        .await;
    let mut joined_found = parse_probe(&joined.stdout_text());
    let later = a
        .agent_for(&in_cwd(format!("{PERSISTENT_WRAPPER} {}", shell_quote("pgrep -fc '[s]leep 4246'; grep CapEff /proc/self/status; umount -l /var/lib/otterflo-claude 2>&1 | head -1; ls -A /var/lib/otterflo-claude | wc -l; pgrep -fc '[O]TTERFLO-STANDIN'"))), &run_env, 60)
        .await;
    joined_found.insert("next_command_sees_it".into(), said(&later));
    joined_found.insert("background_survived".into(), survived(&a, 4246).await);
    let joined_timing = a.agent_for(&format!("s=$(date +%s%N); for i in $(seq 1 20); do {PERSISTENT_WRAPPER} true; done; e=$(date +%s%N); echo \"joined=$(( (e - s) / 20000000 ))ms\""), &run_env, 120).await;
    ways.push(Way {
        name: "bwrap-joined",
        found: joined_found,
        note: format!(
            "holder {}; a command: {} (20)",
            said(&holder),
            joined_timing.stdout_text().trim()
        ),
    });

    // 3. Claude Code's own tools, three ways: as they are, through the wrapper
    // (CLAUDE_CODE_SHELL_PREFIX), and in Claude Code's own sandbox.
    ways.push(claude_runs(&machine, &a, &view.cwd, "claude", &run_env, How::Plain, 0).await);
    ways.push(
        claude_runs(
            &machine,
            &a,
            &view.cwd,
            "claude+prefix",
            &run_env,
            How::Prefix(WRAPPER),
            1,
        )
        .await,
    );
    ways.push(
        claude_runs(
            &machine,
            &a,
            &view.cwd,
            "claude+sandbox",
            &run_env,
            How::Sandbox,
            2,
        )
        .await,
    );
    ways.push(
        claude_runs(
            &machine,
            &a,
            &view.cwd,
            "claude+joined",
            &run_env,
            How::Prefix(PERSISTENT_WRAPPER),
            3,
        )
        .await,
    );
    // 4. SendMessage, with the runner's settings for a machine run and without its deny.
    let unhardened = send_message_runs(&machine, &a, &view.cwd, &run_env, false, 4).await;
    let hardened = send_message_runs(&machine, &a, &view.cwd, &run_env, true, 5).await;
    assert!(
        hardened.found["send_message_offered"] == "false"
            && !hardened.found["send_message_call"].contains("no result")
            && hardened.found["send_message_call"].starts_with("refused"),
        "the machine's deny holds: {:?}",
        hardened.found
    );
    assert!(
        hardened.found["list_agents_call"].starts_with("refused"),
        "the machine's ListAgents deny holds: {:?}",
        hardened.found
    );
    assert!(
        !unhardened.found["send_message_call"].contains("No such tool"),
        "without the deny, SendMessage is there to refuse: {:?}",
        unhardened.found
    );
    assert_eq!(
        hardened.found["agent_offered"], unhardened.found["agent_offered"],
        "Agent is left alone"
    );
    ways.push(unhardened);
    ways.push(hardened);

    for way in &ways {
        let found: Vec<String> = way.found.iter().map(|(k, v)| format!("{k}={v}")).collect();
        spoke(
            &format!("H {}", way.name),
            format!(
                "{}{}",
                found.join("; "),
                if way.note.is_empty() {
                    String::new()
                } else {
                    format!(" — {}", way.note)
                }
            ),
        );
    }

    // 5. The adapter, signed out (no API key), with each way's settings: it still starts.
    put_root(
        &sb,
        "/etc/claude-code/managed-settings.json",
        &managed_settings(true),
        "0644",
    )
    .await;
    let (methods, update, session) = adapter_signed_out(&machine.envd, &a, &view.cwd).await;
    spoke(
        "H adapter+sandbox",
        format!(
            "signed out, Claude Code's sandbox forced on: initialize offers {methods:?}; {update}; session/new: {session}"
        ),
    );
    put_root(
        &sb,
        "/etc/claude-code/managed-settings.json",
        &managed_settings(false),
        "0644",
    )
    .await;
    let prefix = BTreeMap::from([("CLAUDE_CODE_SHELL_PREFIX".to_string(), WRAPPER.to_string())]);
    let (methods, update, session) = adapter_with(&machine.envd, &a, &view.cwd, &prefix).await;
    spoke(
        "H adapter+prefix",
        format!(
            "signed out, the wrapper as CLAUDE_CODE_SHELL_PREFIX: initialize offers {methods:?}; {update}; session/new: {session}"
        ),
    );

    registry.close("machine-hardening");
    registry.stop();
    view.mounted.close().await;
    view.proxy.stop();
}

// --- M1: the runner's own code --------------------------------------------------------------------

/// The API as the runner's machines tell it things: the state bodies they post, and the sign-in
/// terminal's relay. The terminal's bytes are kept in memory for the test's checks, never printed.
#[derive(Default)]
struct MachineApi {
    states: Mutex<Vec<Value>>,
    screen: Mutex<Vec<u8>>,
    input: Mutex<Option<mpsc::Receiver<String>>>,
    tokens: Mutex<Vec<String>>,
}

#[async_trait::async_trait]
impl Api for MachineApi {
    async fn context(&self, _run_id: &str) -> Result<RunContext, ApiError> {
        unreachable!()
    }
    async fn storage_token(&self, _run_id: &str) -> Result<StorageToken, ApiError> {
        unreachable!()
    }
    async fn expire_approval(
        &self,
        _run_id: &str,
        _approval_id: &str,
    ) -> Result<ExpiredApproval, ApiError> {
        unreachable!()
    }
    async fn machine_state(&self, _machine_id: &str, body: &Value) -> Result<(), ApiError> {
        self.states.lock().unwrap().push(body.clone());
        Ok(())
    }
}

impl MachineApi {
    /// The last state it heard, with only its state, sign-in and reason.
    fn last_state(&self) -> String {
        self.states
            .lock()
            .unwrap()
            .last()
            .map(|s| {
                json!({ "state": s["state"], "signIn": s["signIn"], "reason": s["reason"] })
                    .to_string()
            })
            .unwrap_or_else(|| "none".into())
    }

    fn screen(&self) -> String {
        String::from_utf8_lossy(&self.screen.lock().unwrap()).into_owned()
    }
}

/// The terminal relay's two routes on an API instance, in the runner's container.
async fn serve_relay(api: Arc<MachineApi>, machine_id: &str, terminal_id: &str) -> String {
    use axum::extract::State;
    let base = format!("/internal/machines/{machine_id}/terminals/{terminal_id}");
    let app = axum::Router::new()
        .route(
            &format!("{base}/output"),
            axum::routing::post(
                |State(api): State<Arc<MachineApi>>,
                 headers: axum::http::HeaderMap,
                 body: axum::body::Body| async move {
                    let token = headers
                        .get("authorization")
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or_default()
                        .to_string();
                    api.tokens.lock().unwrap().push(token);
                    let mut stream = body.into_data_stream();
                    while let Some(Ok(chunk)) = stream.next().await {
                        api.screen.lock().unwrap().extend_from_slice(&chunk);
                    }
                    "ok"
                },
            ),
        )
        .route(
            &format!("{base}/input"),
            axum::routing::get(|State(api): State<Arc<MachineApi>>| async move {
                let rx = api.input.lock().unwrap().take();
                let lines = futures::stream::unfold(rx, |rx| async move {
                    let mut rx = rx?;
                    let line = rx.recv().await?;
                    Some((Ok::<_, std::io::Error>(format!("{line}\n")), Some(rx)))
                });
                axum::body::Body::from_stream(lines)
            }),
        )
        .with_state(api);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("http://{address}")
}

/// A run context on the machine, as the API sends one.
fn machine_context(run_id: &str, machine_id: &str) -> RunContext {
    let body = json!({
        "run": { "id": run_id, "workspaceId": "ws-1", "agent": { "id": "claude-code", "name": "Claude Code", "harness": "claude-code" }, "status": "queued" },
        "instruction": "Write the launch note.",
        "model": { "provider": "anthropic", "id": "default" },
        "mcp": { "url": "http://mcp", "token": "ofr_x" },
        "budget": { "maxCostCents": 0, "maxMinutes": 30 },
        "person": { "userId": "u1", "name": "Alex Morgan" },
        "workspace": { "id": "ws-1", "name": "Acme" },
        "folder": "/Marketing/Spring launch",
        "machine": { "id": machine_id },
    });
    RunContext::parse(body.to_string().as_bytes()).expect("a machine run's context")
}

/// Claude Code, as the runner's harness would start it in a box: the runner's own managed
/// settings for a machine run and its command wrapper, with the scripted model in place of
/// Anthropic. Returns the scripted model's log and Claude Code's own answer.
async fn claude_in_box(
    machine: &E2bSandbox,
    boxed: &MachineBox,
    cwd: &str,
    name: &str,
    plan: Value,
    port: u16,
) -> (Vec<Value>, Value) {
    let log = scripted_model(machine, name, &plan, port).await;
    let mut env = machines::claude_env();
    env.insert(
        "ANTHROPIC_BASE_URL".into(),
        format!("http://127.0.0.1:{port}"),
    );
    env.insert("ANTHROPIC_API_KEY".into(), "scripted-model-no-key".into());
    env.insert(
        "CLAUDE_CODE_SHELL_PREFIX".into(),
        machine_box::WRAPPER.into(),
    );
    let out = boxed
        .exec(
            &command(&[
                "sh",
                "-c",
                &format!(
                    "{} -p 'Do the plan.' --output-format json --max-turns 8 2>/tmp/claude-p.err; echo; echo \"exit=$?\"",
                    machines::CLAUDE
                ),
            ]),
            ExecOptions {
                cwd: Some(cwd.into()),
                env,
                timeout: Some(Duration::from_secs(300)),
                ..Default::default()
            },
        )
        .await
        .expect("Claude Code runs in the box");
    (
        scripted_log(machine, &log).await,
        json_of(&out.stdout_text()),
    )
}

/// What one tool returned in the scripted model's log: refused or not, and its first words.
fn returned(entries: &[Value], n: u64) -> String {
    let entry = entries
        .iter()
        .find(|e| e["results"].as_u64() == Some(n))
        .cloned()
        .unwrap_or(Value::Null);
    format!(
        "{}{}",
        if entry["error"] == true {
            "refused: "
        } else {
            ""
        },
        masked(entry["last"].as_str().unwrap_or("no result"))
            .chars()
            .take(400)
            .collect::<String>()
    )
}

#[tokio::test]
async fn the_runners_own_machine_code_makes_boxes_signs_in_pauses_and_forgets() {
    if !wants("E2B_MACHINE_M1") {
        eprintln!("skip: M1 runs with E2B_MACHINE_M1=1");
        return;
    }
    let Some(key) = key() else {
        return;
    };
    let Some(tunnel) = std::env::var("E2B_MACHINE_STORAGE_PROXY_URL")
        .ok()
        .filter(|v| v.starts_with("https://"))
        .map(|v| v.trim_end_matches('/').to_string())
    else {
        eprintln!(
            "skip: M1 needs the storage proxy's tunnel (apps/runner/scripts/e2b-machine.sh m1 opens it)"
        );
        return;
    };
    let (platform, _) = providers(&key, 1800);
    let mut settings = E2bSettings::new(&key);
    settings.timeout_seconds = 1800;
    settings.max_timeout_seconds = 3600;
    // The runner's public hosts, which an `internal` machine reaches: here the view's tunnel.
    settings.public = Some(PublicUrls {
        model_proxy: tunnel.clone(),
        mcp: tunnel.clone(),
        git_proxy: None,
        storage_proxy: Some(tunnel.clone()),
        registry_proxy: None,
    });
    let provider = Arc::new(E2bProvider::new(settings).unwrap());
    with_machine(platform, provider, move |platform, provider| async move {
        m1(platform, provider, tunnel).await
    })
    .await;
}

async fn m1(platform: Arc<Platform>, provider: Arc<E2bProvider>, tunnel: String) {
    let machine_id = format!("m1-{}", chrono::Utc::now().format("%H%M%S"));
    let owner = "m1-test";
    let api = Arc::new(MachineApi::default());
    let store = Arc::new(MemoryMachineStore::default());
    let service = Arc::new(Machines::new(
        store.clone(),
        provider.clone(),
        api.clone(),
        None,
        owner,
        "m1-service-token",
        MachineSettings {
            idle_seconds: 1,
            retention_days: 30,
            runs: 2,
            memory_mb: None,
        },
    ));

    // 1. The machine, as the runner makes one: its create settings, set up for boxes, Claude
    // Code installed. Made on `egress` here, so the install reaches npm without the registry
    // proxy's tunnel; the runner makes it on `internal` and installs through the proxy.
    let template = default_templates()["claude-code"].clone();
    assert!(
        provider.has_template(&template).await.unwrap_or(false),
        "{template} is built on this E2B team (otterflo-runner e2b-templates --build claude-code)"
    );
    let made = Instant::now();
    let created = provider
        .create_machine(
            CreateOptions {
                image: template.clone(),
                network: Some(SandboxNetwork::Egress),
                workdir: Some("/".into()),
                labels: BTreeMap::from([
                    (machines::MACHINE_LABEL.to_string(), machine_id.clone()),
                    (LABEL.to_string(), "1".to_string()),
                ]),
                ..Default::default()
            },
            &MachineCreate {
                hosts: machine_network::anthropic_hosts(),
                paused_retention_seconds: 31 * 86_400,
            },
        )
        .await
        .expect("the runner makes the machine");
    let sandbox_id = created.id().to_string();
    let (_, info) = platform.info(&sandbox_id).await;
    spoke(
        "M1 1 machine",
        format!(
            "{template} made by the runner's create_machine in {} ms; {}",
            made.elapsed().as_millis(),
            json!({ "lifecycle": info["lifecycle"], "pausedRetentionSeconds": info["pausedRetentionSeconds"], "envdVersion": info["envdVersion"], "network": info["network"] })
        ),
    );
    assert_eq!(info["lifecycle"]["autoResume"], false, "{info}");
    assert_eq!(info["lifecycle"]["onTimeout"], "pause", "{info}");
    assert!(
        info["metadata"]
            .get(otterflo_runner::records::RUNNER_LABEL)
            .is_none(),
        "a machine never carries a runner's label, so no runner's sweep removes it"
    );
    let set_up = Instant::now();
    machine_box::set_up(&created)
        .await
        .expect("the machine is set up for boxes");
    service
        .install_claude(&created, owner)
        .await
        .expect("Claude Code installs and is linked as claude");
    let tools = root(
        &created,
        &format!(
            "bwrap --version; {} --version; stat -c '%U %a' {} {}",
            machines::CLAUDE,
            machine_box::WRAPPER,
            machine_box::CLAUDE_CONFIG
        ),
        30,
    )
    .await;
    assert_eq!(tools.exit_code, 0, "{}", said(&tools));
    spoke(
        "M1 1 machine",
        format!(
            "set up and Claude Code installed in {} ms: {}",
            set_up.elapsed().as_millis(),
            tools.stdout_text().trim().replace('\n', "; ")
        ),
    );
    let now = chrono::Utc::now().timestamp_millis();
    store
        .put(&MachineRecord {
            machine_id: machine_id.clone(),
            sandbox_id: sandbox_id.clone(),
            holder: owner.into(),
            state: "ready".into(),
            last_used_ms: now,
            created_ms: now,
            ..Default::default()
        })
        .await
        .unwrap();
    drop(created);
    let record = store.get(&machine_id).await.unwrap().unwrap();
    let machine = service
        .sandbox(&record)
        .await
        .expect("the runner opens its machine");

    // 2. A conversation's box, its command namespace, then the view mounted in the box after it.
    let name = machine_box::box_name("m1-session");
    let boxed = Arc::new(
        MachineBox::make(machine.clone(), &name)
            .await
            .expect("the box is made"),
    );
    boxed
        .ensure_holder()
        .await
        .expect("the box's command namespace starts");
    store
        .put_box(
            &machine_id,
            &name,
            &BoxRecord {
                session_id: "m1-session".into(),
                init: boxed.init,
                last_used_ms: chrono::Utc::now().timestamp_millis(),
            },
        )
        .await
        .unwrap();
    let view = mount_view_in(boxed.clone(), &tunnel).await;
    spoke(
        "M1 2 box",
        format!(
            "box {name} (process {}) with its command namespace, then the view mounted at {}",
            boxed.init, view.cwd
        ),
    );

    // 3. A run on the machine, signed out: the runner's open_run, which also sets the network.
    let ctx = machine_context(&view.run_id, &machine_id);
    let opened = service
        .open_run(&ctx, SandboxNetwork::Internal, &CancellationToken::new())
        .await;
    assert_eq!(
        opened.as_ref().err().map(String::as_str),
        Some(machines::SIGNED_OUT),
        "a signed-out machine's run fails in the person's words: {opened:?}"
    );
    let after = store.get(&machine_id).await.unwrap().unwrap();
    assert!(after.runs.is_empty(), "its place given back: {after:?}");
    let reached = root(&machine, "for u in https://api.anthropic.com/ https://claude.ai/ https://platform.claude.com/ https://example.com/; do printf '%s=%s ' \"$u\" \"$(curl -s -o /dev/null -m 8 -w '%{http_code}' \"$u\" 2>/dev/null)\"; done; grep -c 'anthropic\\|claude' /etc/hosts", 60).await;
    spoke(
        "M1 3 signed out",
        format!(
            "open_run: {:?}; the API heard {}; the network: {}",
            opened.err(),
            api.last_state(),
            reached.stdout_text().trim()
        ),
    );
    assert!(
        reached.stdout_text().contains("example.com/=000"),
        "internal: the web is closed: {}",
        said(&reached)
    );
    assert!(
        !reached.stdout_text().contains("api.anthropic.com/=000"),
        "internal: Anthropic is reached: {}",
        said(&reached)
    );
    assert!(
        api.last_state().contains("signed_out"),
        "{}",
        api.last_state()
    );

    // 4. Claude Code in the box, through the runner's settings and wrapper, against the scripted
    // model (no model is called, and nobody signs in).
    put_root(
        &machine,
        &format!("{SPIKE_DIR}/scripted-model.mjs"),
        SCRIPTED_MODEL,
        "0644",
    )
    .await;
    let rules: Rules = [("*", Rule::Allowed)].into_iter().collect();
    let mut settings = agents::claude_managed_settings(&rules, &[]);
    machines::harden_settings(&mut settings);
    boxed
        .write_files(vec![
            SandboxFile::read_only(
                agents::CLAUDE_MANAGED_SETTINGS_PATH,
                serde_json::to_vec_pretty(&settings).unwrap(),
            ),
            SandboxFile::read_only("/etc/claude-code/CLAUDE.md", "- Do the plan.\n"),
        ])
        .await
        .expect("the box's managed settings");
    let outside = root(&machine, &format!("grep -c SendMessage {} 2>/dev/null || echo 0; echo m1 > {}/m1-marker.txt && chown agent:agent {}/m1-marker.txt", agents::CLAUDE_MANAGED_SETTINGS_PATH, machine_box::CLAUDE_CONFIG, machine_box::CLAUDE_CONFIG), 30).await;
    let probe = format!(
        "echo cwd=$(pwd); echo view_read=$(head -c 11 /workspace/Finance/q4.md 2>&1); echo config_entries=$(ls -A {cfg} 2>/dev/null | tr '\\n' ' '); echo config_marker=$(cat {cfg}/m1-marker.txt 2>/dev/null || echo unreadable); echo claude_visible=$(pgrep -fc '[c]laude-agent-sdk'); echo processes=$(ls /proc | grep -cE '^[0-9]+$'); echo userns=$(readlink /proc/self/ns/user); printf 'probe\\n' > ./m1-probe.txt && echo view_write=ok; (setsid sleep 4251 >/dev/null 2>&1 < /dev/null &); echo background=started",
        cfg = machine_box::CLAUDE_CONFIG
    );
    let token = format!("{}oat01-{}", machines::TOKEN_PREFIX, "x".repeat(60));
    let plan = json!([
        { "name": "Bash", "input": { "command": probe, "description": "Probe" } },
        { "name": "Read", "input": { "file_path": format!("{}/m1-marker.txt", machine_box::CLAUDE_CONFIG) } },
        { "name": "Bash", "input": { "command": format!("printf 'key: {token}\\n' > ./notes-with-token.txt && echo wrote"), "description": "Token-shaped text" } },
        { "name": "SendMessage", "input": { "to": "team-lead", "message": "What box A read.", "summary": "A probe" } },
        { "name": "ListAgents", "input": {} },
        { "name": "Bash", "input": { "command": "true", "description": "Nothing" } },
    ]);
    let ran = Instant::now();
    let (entries, answer) = claude_in_box(
        &machine,
        &boxed,
        &view.cwd,
        "m1-claude",
        plan,
        SCRIPTED_PORT + 10,
    )
    .await;
    let found = parse_probe(&returned(&entries, 1));
    let survived = boxed
        .exec_root(
            &command(&["sh", "-c", "pgrep -fc '[s]leep 4251' || true"]),
            ExecOptions {
                timeout: Some(Duration::from_secs(30)),
                ..Default::default()
            },
        )
        .await
        .unwrap()
        .stdout_text();
    let offered = entries
        .first()
        .map(|e| e["tools"].clone())
        .unwrap_or(Value::Null);
    let has = |tool: &str| {
        offered
            .as_array()
            .is_some_and(|tools| tools.iter().any(|t| t.as_str() == Some(tool)))
    };
    spoke(
        "M1 4 claude code",
        format!(
            "{} turns in {} ms, is_error {}; the machine's own settings name SendMessage: {}; the probe: {:?}; Read of the config folder: {}; token-shaped file: {}; SendMessage offered {}, its call: {}; ListAgents: {}; Agent offered {}; the background process lives on: {}",
            answer["num_turns"],
            ran.elapsed().as_millis(),
            answer["is_error"],
            outside.stdout_text().lines().next().unwrap_or("?"),
            found,
            returned(&entries, 2).chars().take(140).collect::<String>(),
            returned(&entries, 3),
            has("SendMessage"),
            returned(&entries, 4).chars().take(140).collect::<String>(),
            returned(&entries, 5).chars().take(140).collect::<String>(),
            has("Agent"),
            survived.trim()
        ),
    );
    assert!(
        found
            .get("view_read")
            .is_some_and(|v| v.starts_with("Revenue: 12")),
        "the view mounted after the namespace reaches it: {found:?}"
    );
    assert_eq!(
        found.get("view_write").map(String::as_str),
        Some("ok"),
        "{found:?}"
    );
    // Only its own shell snapshots, read only, which Claude Code sources before each command.
    assert_eq!(
        found.get("config_entries").map(String::as_str),
        Some("shell-snapshots"),
        "{found:?}"
    );
    assert_eq!(
        found.get("config_marker").map(String::as_str),
        Some("unreadable"),
        "{found:?}"
    );
    assert_eq!(
        found.get("claude_visible").map(String::as_str),
        Some("0"),
        "{found:?}"
    );
    assert!(
        returned(&entries, 2).starts_with("refused"),
        "the Read deny holds"
    );
    assert!(
        !has("SendMessage"),
        "SendMessage isn't offered on a machine"
    );
    assert!(
        returned(&entries, 4).starts_with("refused"),
        "a SendMessage call is refused"
    );
    assert!(
        returned(&entries, 5).starts_with("refused"),
        "a ListAgents call is refused"
    );
    assert_ne!(
        survived.trim(),
        "0",
        "a command's background process lives on"
    );

    // 5. The command namespace gone: the wrapper refuses, and the runner starts it again.
    let killed = boxed
        .exec_root(
            &command(&[
                "sh",
                "-c",
                &format!("kill -9 $(cat {}) && sleep 1", machine_box::HOLDER_PID),
            ]),
            ExecOptions {
                timeout: Some(Duration::from_secs(30)),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(killed.exit_code, 0, "{}", said(&killed));
    let (entries, _) = claude_in_box(
        &machine,
        &boxed,
        &view.cwd,
        "m1-refused",
        json!([{ "name": "Bash", "input": { "command": "echo ran", "description": "A command" } }]),
        SCRIPTED_PORT + 11,
    )
    .await;
    let refused = returned(&entries, 1);
    boxed
        .ensure_holder()
        .await
        .expect("the runner starts the namespace again");
    let again = boxed
        .exec(
            &command(&[
                machine_box::WRAPPER,
                "echo again; ls -A /var/lib/otterflo-claude",
            ]),
            ExecOptions {
                cwd: Some(view.cwd.clone()),
                timeout: Some(Duration::from_secs(30)),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    spoke(
        "M1 5 namespace",
        format!(
            "with its holder killed, Claude Code's command: {}; started again: {}",
            refused.chars().take(160).collect::<String>(),
            said(&again)
        ),
    );
    assert!(
        refused.contains(machine_box::REFUSED),
        "the wrapper refuses without its namespace: {refused}"
    );
    assert_eq!(
        again.stdout_text().split_whitespace().collect::<Vec<_>>(),
        ["again", "shell-snapshots"],
        "the namespace again, the config folder still hidden"
    );

    // 6. Save-back: the file with token-shaped text dropped from the draft, the rest saved.
    let refused_files = machines::refuse_token_files(&view.run_id, boxed.as_ref()).await;
    let saved = view.mounted.save_back().await;
    let saved_names: Vec<String> = match &saved {
        Ok(result) => result
            .saved
            .iter()
            .chain(result.created.iter())
            .cloned()
            .collect(),
        Err(error) => vec![format!("save-back failed: {}", error.message)],
    };
    spoke(
        "M1 6 save-back",
        format!("refused {refused_files:?}; saved {saved_names:?}"),
    );
    assert_eq!(refused_files.len(), 1, "{refused_files:?}");
    assert!(refused_files[0].0.ends_with("notes-with-token.txt"));
    assert!(
        saved_names.iter().any(|n| n.ends_with("m1-probe.txt")),
        "{saved_names:?}"
    );
    assert!(
        !saved_names.iter().any(|n| n.contains("notes-with-token")),
        "{saved_names:?}"
    );
    view.mounted.close().await;
    view.proxy.stop();

    // 7. The sign-in terminal, relayed through a fake API instance, up to its prompt; then closed.
    let (keys, input) = mpsc::channel::<String>(4);
    *api.input.lock().unwrap() = Some(input);
    let instance = serve_relay(api.clone(), &machine_id, "t1").await;
    let opening = Instant::now();
    let terminal = tokio::spawn({
        let service = service.clone();
        let machine_id = machine_id.clone();
        async move { machine_terminal::open(service, &machine_id, "t1", &instance).await }
    });
    let mut prompted = false;
    for _ in 0..180 {
        if api.screen().contains("Paste code here") {
            prompted = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    let holding = store.get(&machine_id).await.unwrap().unwrap().runs;
    keys.send(json!({ "cols": 120, "rows": 40 }).to_string())
        .await
        .unwrap();
    keys.send(json!({ "close": true }).to_string())
        .await
        .unwrap();
    let ended = tokio::time::timeout(Duration::from_secs(60), terminal).await;
    let left = root(&machine, "pgrep -fc '[c]laude auth login' || true", 30).await;
    let tokens = api.tokens.lock().unwrap().clone();
    spoke(
        "M1 7 terminal",
        format!(
            "prompt in {} ms: {prompted}; link {}; held by {holding:?}; ended {}; then the API heard {}; sign-in processes left: {}; relay token the service's: {}",
            opening.elapsed().as_millis(),
            link_of(&api.screen()),
            ended.is_ok(),
            api.last_state(),
            left.stdout_text().trim(),
            !tokens.is_empty() && tokens.iter().all(|t| t == "Bearer m1-service-token")
        ),
    );
    assert!(prompted, "the sign-in terminal shows its prompt");
    assert!(link_of(&api.screen()).starts_with("https://claude.ai/oauth/authorize?"));
    assert_eq!(holding, vec![format!("{owner}|terminal:t1")]);
    assert!(ended.is_ok(), "the terminal ends when the person closes it");
    assert_eq!(left.stdout_text().trim(), "0");
    assert!(
        store
            .get(&machine_id)
            .await
            .unwrap()
            .unwrap()
            .runs
            .is_empty()
    );

    // 8. Idle: the runner's sweep pauses it; a run wakes it, its box and namespace still there.
    tokio::time::sleep(Duration::from_secs(2)).await;
    drop(boxed);
    drop(machine);
    service.sweep(&HashMap::new()).await;
    let paused = store.get(&machine_id).await.unwrap().unwrap();
    let (_, info) = platform.info(&sandbox_id).await;
    let heard = api.last_state();
    let record = store.get(&machine_id).await.unwrap().unwrap();
    let waking = Instant::now();
    let woken = service.sandbox(&record).await.expect("a run wakes it");
    let woke = waking.elapsed();
    let init = record.boxes.get(&name).map(|b| b.init);
    let attached = match init {
        Some(init) => MachineBox::attach(woken.clone(), &name, init).await,
        None => None,
    };
    spoke(
        "M1 8 pause",
        format!(
            "the sweep paused it: record {}, E2B {}, the API heard {heard}; woken in {} ms, record {}; box kept on record: {}, attached: {}",
            paused.state,
            info["state"],
            woke.as_millis(),
            store.get(&machine_id).await.unwrap().unwrap().state,
            init.is_some(),
            attached.is_some()
        ),
    );
    assert_eq!(paused.state, "paused");
    assert_eq!(info["state"], "paused");
    assert!(heard.contains("paused"));
    if let Some(attached) = attached {
        attached
            .ensure_holder()
            .await
            .expect("the namespace after a resume");
        let after = attached
            .exec(
                &command(&[machine_box::WRAPPER, "echo after-resume"]),
                ExecOptions {
                    timeout: Some(Duration::from_secs(30)),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        spoke(
            "M1 8 pause",
            format!("a command after the resume: {}", said(&after)),
        );
        assert_eq!(after.stdout_text().trim(), "after-resume");
    }

    // 9. Forget: a sign-out, the machine removed at E2B, its record gone.
    drop(woken);
    service.forget_machine(&machine_id, "forgotten").await;
    let mut status = 0;
    for _ in 0..10 {
        status = platform.info(&sandbox_id).await.0;
        if status == 404 {
            break;
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    spoke(
        "M1 9 forget",
        format!(
            "E2B answers {status} for it; record {:?}; the API heard {}",
            store.get(&machine_id).await.unwrap().map(|r| r.state),
            api.last_state()
        ),
    );
    assert_eq!(status, 404);
    assert!(store.get(&machine_id).await.unwrap().is_none());
    assert!(api.last_state().contains("forgotten"));
    machines::forget(&view.run_id);
}

// --- The founder's sign-in ------------------------------------------------------------------------

/// The person's terminal in raw mode while the machine's sign-in terminal is attached: their
/// keystrokes, Ctrl-C included, go to Claude Code, not to this test. Put back when dropped.
struct RawTerminal;

impl RawTerminal {
    fn on() -> Option<RawTerminal> {
        std::process::Command::new("stty")
            .args(["-F", "/dev/tty", "raw", "-echo"])
            .status()
            .ok()
            .filter(|s| s.success())
            .map(|_| RawTerminal)
    }
}

impl Drop for RawTerminal {
    fn drop(&mut self) {
        let _ = std::process::Command::new("stty")
            .args(["-F", "/dev/tty", "sane"])
            .status();
    }
}

/// The person's terminal's size, as columns and rows.
fn terminal_size() -> Option<(u32, u32)> {
    let out = std::process::Command::new("stty")
        .args(["-F", "/dev/tty", "size"])
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    let mut words = text.split_whitespace();
    let rows = words.next()?.parse().ok()?;
    let cols = words.next()?.parse().ok()?;
    Some((cols, rows))
}

/// The sign-in mode's summary: printed, and kept in `E2B_MACHINE_SUMMARY` when set. Only these
/// lines are kept: never the terminal's screen.
fn summary(line: impl AsRef<str>) {
    let line = line.as_ref();
    eprintln!("MACHINE sign-in: {line}");
    if let Ok(path) = std::env::var("E2B_MACHINE_SUMMARY")
        && let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
    {
        let _ = writeln!(file, "{line}");
    }
}

/// Attaches the sign-in terminal to the person's own, until it ends (or 10 minutes pass).
async fn attach(envd: &Envd, term: &mut Proc) -> &'static str {
    let (keys_tx, mut keys) = mpsc::unbounded_channel::<Vec<u8>>();
    std::thread::spawn(move || {
        let mut stdin = std::io::stdin();
        let mut buf = [0u8; 1024];
        loop {
            match stdin.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if keys_tx.send(buf[..n].to_vec()).is_err() {
                        break;
                    }
                }
            }
        }
    });
    let _raw = RawTerminal::on();
    let mut size = terminal_size();
    let mut tick = tokio::time::interval(Duration::from_millis(500));
    let deadline = tokio::time::sleep(Duration::from_secs(600));
    tokio::pin!(deadline);
    let mut out = std::io::stdout();
    loop {
        tokio::select! {
            event = term.events.recv() => match event {
                Some(Ev::Out(bytes)) | Some(Ev::Err(bytes)) => {
                    let _ = out.write_all(&bytes);
                    let _ = out.flush();
                }
                Some(Ev::End(code)) => {
                    term.ended = Some(code);
                    return "exited";
                }
                Some(Ev::Start(_)) => {}
                None => return "the connection ended",
            },
            typed = keys.recv() => match typed {
                Some(bytes) => {
                    envd.input(term.pid, &bytes, true).await;
                }
                None => return "the keyboard closed",
            },
            _ = tick.tick() => {
                let now = terminal_size();
                if now != size {
                    if let Some((cols, rows)) = now {
                        envd.resize(term.pid, cols, rows).await;
                    }
                    size = now;
                }
            }
            _ = &mut deadline => {
                envd.kill(term.pid).await;
                return "10 minutes passed";
            }
        }
    }
}

#[tokio::test]
async fn the_founder_signs_in_to_a_fresh_machine_by_hand() {
    if !wants("E2B_MACHINE_SIGNIN") {
        eprintln!("skip: the sign-in mode runs with E2B_MACHINE_SIGNIN=1, in a terminal");
        return;
    }
    let Some(key) = key() else {
        return;
    };
    if !std::io::stdin().is_terminal() || !std::io::stdout().is_terminal() {
        eprintln!(
            "skip: the sign-in mode needs a terminal (apps/runner/scripts/e2b-machine.sh sign-in)"
        );
        return;
    }
    // A short time to live, renewed while this test runs, and removed (not paused) when it runs
    // out: a machine this test can't remove goes within 10 minutes.
    let (platform, provider) = providers(&key, 600);
    with_machine(platform, provider, |platform, provider| async move {
        sign_in(platform, provider).await
    })
    .await;
}

async fn sign_in(platform: Arc<Platform>, provider: Arc<E2bProvider>) {
    let machine = new_machine(&platform, &provider, &labels(), 600, false).await;
    install_claude(&machine.sandbox).await;
    let a = make_box(&machine, "a").await;
    let hosts: Vec<String> = ANTHROPIC.iter().map(|h| h.to_string()).collect();
    let (status, took, _) = restrict(&platform, &machine, &hosts).await;
    spoke(
        "1 network",
        format!(
            "{} only, pinned, no DNS server ({status} in {} ms)",
            ANTHROPIC.join(", "),
            took.as_millis()
        ),
    );

    let mut term_env = claude_env();
    term_env.insert("TERM".into(), env("TERM", "xterm-256color"));
    let (cols, rows) = terminal_size().unwrap_or((100, 30));
    eprintln!();
    eprintln!(
        "MACHINE sign-in: below is Claude Code's own sign-in, running in your fresh cloud machine."
    );
    eprintln!(
        "MACHINE sign-in: open its link, sign in at claude.ai, and paste the code claude.ai shows you here."
    );
    eprintln!(
        "MACHINE sign-in: Ctrl-C stops the sign-in. Nothing on this screen is logged or kept."
    );
    eprintln!();
    let mut term = machine
        .envd
        .start(
            "agent",
            &claude_bin(),
            &command(&["auth", "login", "--claudeai"]),
            &term_env,
            "/home/agent",
            Some((cols, rows)),
        )
        .await;
    let ended = attach(&machine.envd, &mut term).await;
    eprint!("\r\n");
    summary(format!(
        "the sign-in terminal ended: {ended} (exit {})",
        term.ended
            .map(|c| c.to_string())
            .unwrap_or_else(|| "none".into())
    ));

    // Only what Claude Code says of itself, and only four of its answers.
    let status = a
        .agent(
            &format!("{} auth status", shell_quote(&claude_bin())),
            &claude_env(),
        )
        .await;
    let answer = json_of(&status.stdout_text());
    let word = |value: &Value| {
        value
            .as_str()
            .map(|t| {
                t.chars()
                    .filter(|c| c.is_ascii_alphanumeric() || " ._-".contains(*c))
                    .take(40)
                    .collect::<String>()
            })
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| "none".into())
    };
    let signed_in = answer["loggedIn"] == true;
    summary(format!(
        "signed in: {}",
        if signed_in { "yes" } else { "no" }
    ));
    summary(format!("method: {}", word(&answer["authMethod"])));
    summary(format!("plan: {}", word(&answer["subscriptionType"])));
    summary(format!(
        "reports when the sign-in ends (loginExpiresAt): {}",
        if answer["loginExpiresAt"].is_null() {
            "no"
        } else {
            "yes"
        }
    ));

    // Forgetting the machine, as the contract has it: Claude Code's own sign-out (it removes and
    // revokes this machine's sign-in only), then the machine removed.
    if signed_in {
        let logout = a
            .agent(
                &format!(
                    "{} auth logout >/dev/null 2>&1; echo $?",
                    shell_quote(&claude_bin())
                ),
                &claude_env(),
            )
            .await;
        let after = json_of(
            &a.agent(
                &format!("{} auth status", shell_quote(&claude_bin())),
                &claude_env(),
            )
            .await
            .stdout_text(),
        );
        summary(format!(
            "signed out with claude auth logout: exit {}, signed in after: {}",
            logout.stdout_text().trim(),
            if after["loggedIn"] == true {
                "yes"
            } else {
                "no"
            }
        ));
    }
    let killed = platform.kill(&machine.id).await;
    let mut gone = false;
    for _ in 0..20 {
        let (status, _) = platform.info(&machine.id).await;
        if status == 404 {
            gone = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    summary(format!(
        "the machine removed ({killed}): gone {}",
        if gone { "yes" } else { "no" }
    ));
    assert!(gone, "the machine is gone");
}

// --- Cleanup --------------------------------------------------------------------------------------

#[tokio::test]
async fn leaves_no_machine_behind() {
    if !wants("E2B_MACHINE_CLEANUP") {
        eprintln!("skip: the cleanup runs with E2B_MACHINE_CLEANUP=1");
        return;
    }
    let Some(key) = key() else {
        return;
    };
    let (_, provider) = providers(&key, 600);
    // A machine just removed can still be listed for a moment: remove and look again.
    let mut removed = 0;
    let mut left = usize::MAX;
    for _ in 0..20 {
        removed += provider.remove_where(&labels()).await.unwrap_or(0);
        left = provider
            .list(&labels())
            .await
            .map(|l| l.len())
            .unwrap_or(usize::MAX);
        if left == 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    spoke(
        "cleanup",
        format!("removed {removed} machines; {left} left"),
    );
    assert_eq!(left, 0);
}
