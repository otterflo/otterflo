//! The workspace view and the registry proxy on E2B, live (contracts/workspace-view.md, "Runs";
//! contracts/agent-runs.md, "Registry proxy"). Opt in, with the dev stack up (`make up`), the
//! OpenCode template built (`otterflo-runner e2b-templates --build opencode`) and `E2B_API_KEY` in
//! the root .env:
//!
//! ```sh
//! apps/runner/scripts/e2b-view.sh
//! ```
//!
//! It opens two temporary tunnels (E2B sandboxes reach the runner over TLS on 443 only): one to
//! this test's storage proxy, and a TCP one to this test's registry proxy. It runs this file in the
//! runner's container, which reaches the stack's API, storage, Redis and Postgres:
//!
//! ```sh
//! OTTERFLO_RUNNER_E2B=1 E2B_VIEW_STORAGE_PROXY_URL=https://… E2B_VIEW_REGISTRY_TUNNEL=https://… \
//!   cargo test -p otterflo-runner --test e2b_view -- --nocapture
//! ```
//!
//! The sandbox is the product's OpenCode template, which has FUSE (decided 2026-11-28), on the
//! `internal` network: it reaches the two tunnels' hosts and nothing else. The runner's
//! `WORKSPACE_VIEW=fuse` path mounts the view; a task run's view lists and reads only what is
//! looked at, reads a file outside its task's folder, writes one inside it, saves back, and the
//! read shows up in `run_roots`; the agent's user can neither unmount the view nor signal its
//! daemon. Then npm, pip and Cargo install through the registry proxy while `curl
//! https://example.com` fails. In production TLS in front of the registry proxy passes the
//! connection on as it is; here the tunnel's client, `cloudflared access tcp`, run in the sandbox
//! as root, stands in for that TLS, and the package managers reach the proxy through it.
//!
//! Its sandbox carries `dev.otterflo.view-test=1` and is removed when it ends (and when the next
//! one starts). It never prints the key, the tokens, or the tunnels' traffic. Each step prints a
//! `VIEW <point>: …` line.

use otterflo_runner::api::{Api, ApiClient};
use otterflo_runner::e2b::{E2bProvider, E2bSandbox, E2bSettings, PublicUrls, default_templates};
use otterflo_runner::events::{EventWriter, RedisEventWriter};
use otterflo_runner::harness::{
    ApprovalDecision, ApprovalRequest, Callbacks, HarnessEvent, HarnessFiles, HarnessModel,
    HarnessRun,
};
use otterflo_runner::registry_proxy::{RegistryProxy, RegistryProxyOptions, hosts_of};
use otterflo_runner::sandbox::{
    CreateOptions, ExecOptions, ExecResult, Sandbox, SandboxFile, SandboxNetwork, command,
};
use otterflo_runner::storage_proxy::{StorageProxy, StorageProxyOptions};
use otterflo_runner::workspace_view::{self, ViewRun};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const LABEL: &str = "dev.otterflo.view-test";
const WEB: &str = "http://app.otterflo.localhost:4300";
const LOCAL_MODEL: &str = "local-model";
/// Where the tunnel's client listens in the sandbox: the registry proxy, as its tools reach it.
const TUNNEL_CLIENT_PORT: u16 = 14313;

fn spoke(point: &str, line: impl AsRef<str>) {
    eprintln!("VIEW {point}: {}", line.as_ref());
}

fn env(name: &str, fallback: &str) -> String {
    std::env::var(name)
        .ok()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| fallback.to_string())
}

/// The key, when the test is asked for, the key is there and the tunnels are open. Never printed.
fn setup() -> Option<(String, String, String)> {
    if std::env::var("OTTERFLO_RUNNER_E2B").as_deref() != Ok("1") {
        eprintln!("skip: the E2B view test runs with OTTERFLO_RUNNER_E2B=1");
        return None;
    }
    let Some(public) = std::env::var("E2B_VIEW_STORAGE_PROXY_URL")
        .ok()
        .filter(|v| v.starts_with("https://"))
    else {
        eprintln!(
            "skip: E2B_VIEW_STORAGE_PROXY_URL is not set (apps/runner/scripts/e2b-view.sh opens it)"
        );
        return None;
    };
    let Some(registry) = std::env::var("E2B_VIEW_REGISTRY_TUNNEL")
        .ok()
        .filter(|v| v.starts_with("https://"))
    else {
        eprintln!(
            "skip: E2B_VIEW_REGISTRY_TUNNEL is not set (apps/runner/scripts/e2b-view.sh opens it)"
        );
        return None;
    };
    otterflo_runner::env_files::load();
    match std::env::var("E2B_API_KEY") {
        Ok(key) if !key.trim().is_empty() => Some((
            key.trim().to_string(),
            public.trim_end_matches('/').into(),
            registry.trim_end_matches('/').into(),
        )),
        _ => {
            eprintln!("VIEW blocked: E2B_API_KEY is not set (the root .env)");
            None
        }
    }
}

fn http() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .unwrap()
}

/// The dev stack, as the runner's container reaches it.
struct Stack {
    api: String,
    storage: String,
    cookie: String,
    workspace: String,
}

impl Stack {
    async fn call(&self, method: reqwest::Method, path: &str, body: Option<Value>) -> Value {
        let mut request = http()
            .request(method.clone(), format!("{}{path}", self.api))
            .header("origin", WEB)
            .header("cookie", &self.cookie);
        if let Some(body) = body {
            request = request.json(&body);
        }
        let response = request.send().await.expect("the API answers");
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        assert!(status.is_success(), "{method} {path}: {status} {text}");
        serde_json::from_str(&text).unwrap_or(Value::Null)
    }

    async fn post(&self, path: &str, body: Value) -> Value {
        self.call(reqwest::Method::POST, path, Some(body)).await
    }

    /// The person's own storage token, to seed and check files.
    async fn storage_token(&self) -> String {
        let answer = self
            .post(
                &format!("/v1/workspaces/{}/storage-token", self.workspace),
                json!({}),
            )
            .await;
        answer["token"].as_str().unwrap().to_string()
    }

    async fn put_file(&self, parent: &str, name: &str, content: &str) {
        let token = self.storage_token().await;
        let response = http()
            .post(format!(
                "{}/v1/files?parentId={parent}&name={}",
                self.storage,
                urlencode(name)
            ))
            .bearer_auth(token)
            .body(content.to_string())
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 201, "putting {name}");
    }

    async fn resolve(&self, path: &str) -> Option<Value> {
        let token = self.storage_token().await;
        let response = http()
            .get(format!(
                "{}/v1/resolve?path={}",
                self.storage,
                urlencode(path)
            ))
            .bearer_auth(token)
            .send()
            .await
            .unwrap();
        response.status().is_success().then_some(())?;
        let body: Value = response.json().await.ok()?;
        Some(body.get("node").cloned().unwrap_or(body))
    }
}

fn urlencode(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

async fn sign_up(api: &str, storage: &str) -> Stack {
    let email = format!("view-test-{}@acme.example", uuid::Uuid::new_v4().simple());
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

/// Collects `view.roots` as a run's segment would send them.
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

fn long(seconds: u64) -> ExecOptions {
    ExecOptions {
        cwd: Some("/".into()),
        timeout: Some(Duration::from_secs(seconds)),
        ..Default::default()
    }
}

fn said(result: &ExecResult) -> String {
    let text = format!("{}{}", result.stdout_text(), result.stderr);
    let text: String = text
        .trim()
        .chars()
        .rev()
        .take(500)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    text.replace('\n', " | ")
}

async fn as_root(sandbox: &E2bSandbox, script: &str, seconds: u64) -> ExecResult {
    sandbox
        .exec_root(&command(&["sh", "-c", script]), long(seconds))
        .await
        .unwrap()
}

async fn as_agent(sandbox: &E2bSandbox, script: &str) -> ExecResult {
    as_agent_with(sandbox, script, BTreeMap::new(), 60).await
}

async fn as_agent_with(
    sandbox: &E2bSandbox,
    script: &str,
    env: BTreeMap<String, String>,
    seconds: u64,
) -> ExecResult {
    sandbox
        .exec(
            &command(&["sh", "-c", script]),
            ExecOptions {
                env,
                ..long(seconds)
            },
        )
        .await
        .unwrap()
}

/// The daemon's counters (`otterflo-fuse status`), as root.
async fn status(sandbox: &E2bSandbox) -> Value {
    let out = as_root(
        sandbox,
        &format!("otterflo-fuse status --control {}", workspace_view::CONTROL),
        30,
    )
    .await;
    out.stdout_text()
        .lines()
        .rev()
        .find_map(|line| serde_json::from_str(line.trim()).ok())
        .unwrap_or(Value::Null)
}

#[tokio::test]
async fn a_task_run_reads_outside_its_folder_writes_inside_saves_back_and_reports_the_read() {
    let Some((key, public_url, registry_tunnel)) = setup() else {
        return;
    };
    let api_url = env("API_INTERNAL_URL", "http://api:4302");
    let storage_url = env("STORAGE_INTERNAL_URL", "http://storage:4303");
    let service_token =
        std::env::var("AGENTS_SERVICE_TOKEN").expect("the runner's AGENTS_SERVICE_TOKEN");
    let port: u16 = env("E2B_VIEW_PROXY_PORT", "4312").parse().unwrap();
    let registry_port: u16 = env("E2B_VIEW_REGISTRY_PORT", "4314").parse().unwrap();
    // The registry proxy, which the TCP tunnel exposes. The sandbox's tools reach it through the
    // tunnel's client in the sandbox, at this address.
    let registry = RegistryProxy::start(RegistryProxyOptions {
        host: "0.0.0.0".into(),
        port: registry_port,
        public_url: format!("http://127.0.0.1:{TUNNEL_CLIENT_PORT}"),
        no_proxy: hosts_of([public_url.as_str(), registry_tunnel.as_str()]),
        connect_to: Default::default(),
    })
    .await
    .expect("the registry proxy listens");

    // The runner's storage proxy, which the tunnel exposes at the public URL.
    let proxy = Arc::new(
        StorageProxy::start(StorageProxyOptions {
            host: "0.0.0.0".into(),
            port,
            public_url: public_url.clone(),
        })
        .await
        .expect("the storage proxy listens"),
    );
    let mut reached = None;
    for _ in 0..60 {
        let status = http()
            .get(format!("{public_url}/v1/tree"))
            .send()
            .await
            .map(|r| r.status().as_u16())
            .unwrap_or(0);
        if status == 401 {
            reached = Some(status);
            break;
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
    assert_eq!(
        reached,
        Some(401),
        "the tunnel reaches the storage proxy, which wants a run's token"
    );
    spoke(
        "1 proxy",
        "the public URL answers 401 without a run's view token",
    );

    // A workspace: Marketing with the task's project, and Finance, outside the task's folder.
    let stack = sign_up(&api_url, &storage_url).await;
    let ws = stack.workspace.clone();
    let team = |name: &'static str, color: &'static str| {
        let stack = &stack;
        let ws = ws.clone();
        async move {
            stack
                .post(
                    &format!("/v1/workspaces/{ws}/teams"),
                    json!({ "name": name, "color": color }),
                )
                .await
        }
    };
    let marketing = team("Marketing", "violet").await;
    let finance = team("Finance", "red").await;
    let project = stack
        .post(
            &format!("/v1/workspaces/{ws}/projects"),
            json!({ "teamId": marketing["id"], "name": "Spring launch" }),
        )
        .await;
    let finance_root = finance["rootId"].as_str().unwrap().to_string();
    stack
        .put_file(&finance_root, "q4.md", "Revenue: 12\n")
        .await;
    // A bigger file beside it, which a lazy view never fetches unless it is read.
    stack
        .put_file(
            &finance_root,
            "ledger.csv",
            &"2026-11-28,Acme,12\n".repeat(60_000),
        )
        .await;
    let task = stack
        .post(
            &format!("/v1/workspaces/{ws}/tasks"),
            json!({ "teamId": marketing["id"], "projectId": project["id"], "title": "Write the launch note" }),
        )
        .await;
    let task_id = task["id"].as_str().unwrap().to_string();
    // The run goes to a remote runner of its own, so no server runner of the dev stack takes it;
    // the runner's internal routes treat it as any run.
    let runner = stack
        .post(
            &format!("/v1/workspaces/{ws}/runners"),
            json!({ "name": "View test" }),
        )
        .await;
    let runner_token = runner["token"].as_str().unwrap().to_string();
    let beat = http()
        .post(format!("{api_url}/v1/runner/heartbeat"))
        .bearer_auth(&runner_token)
        .json(&json!({ "version": "0.1.0", "agents": ["otterflo"], "models": ["openai-compatible"], "sandbox": true, "sources": [], "runs": [] }))
        .send()
        .await
        .unwrap();
    assert!(beat.status().is_success(), "heartbeat: {}", beat.status());
    let run = stack
        .post(
            &format!("/v1/tasks/{task_id}/runs?workspaceId={ws}"),
            json!({ "agent": "otterflo", "model": { "provider": "openai-compatible", "id": LOCAL_MODEL }, "where": format!("runner:{}", runner["id"].as_str().unwrap()) }),
        )
        .await;
    let run_id = run["id"].as_str().unwrap().to_string();
    let folder = "/Marketing/Spring launch".to_string();
    spoke(
        "2 run",
        format!("a task run in {folder}, with Finance outside it"),
    );

    // A sandbox from the product's OpenCode template, which has FUSE, on the internal network:
    // it reaches the tunnels' hosts by name over TLS, and nothing else.
    let mut settings = E2bSettings::new(&key);
    settings.timeout_seconds = 1800;
    settings.max_timeout_seconds = 3600;
    settings.public = Some(PublicUrls {
        model_proxy: public_url.clone(),
        mcp: public_url.clone(),
        git_proxy: None,
        storage_proxy: Some(public_url.clone()),
        registry_proxy: Some(registry_tunnel.clone()),
    });
    // A new tunnel's name takes a few seconds to resolve; the sandbox's hosts are pinned to it.
    for url in [&public_url, &registry_tunnel] {
        let host = url.trim_start_matches("https://").to_string();
        for _ in 0..60 {
            if tokio::net::lookup_host((host.as_str(), 443))
                .await
                .is_ok_and(|mut found| found.next().is_some())
            {
                break;
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    }
    let provider = E2bProvider::new(settings).unwrap();
    let labels = BTreeMap::from([(LABEL.to_string(), "1".to_string())]);
    let _ = provider.remove_where(&labels).await;
    let template = default_templates()["opencode"].clone();
    let made = Instant::now();
    let sandbox = provider
        .create_sandbox(CreateOptions {
            image: template.clone(),
            network: Some(SandboxNetwork::Internal),
            workdir: Some(workspace_view::MOUNTPOINT.into()),
            labels: labels.clone(),
            ..Default::default()
        })
        .await
        .expect("an E2B sandbox");
    let sandbox_dyn: Arc<dyn Sandbox> = sandbox.clone();
    spoke(
        "3 sandbox",
        format!(
            "{template} on internal in {} ms",
            made.elapsed().as_millis()
        ),
    );

    let result = async {
        // What the template has for the view: no install, no build.
        let fuse = as_root(&sandbox, "stat -c '%a %U' \"$(command -v fusermount3)\" && grep -c '^user_allow_other' /etc/fuse.conf && id -u otterflo-view >/dev/null && echo user && otterflo-fuse --help | head -1", 60).await;
        let text = fuse.stdout_text();
        assert!(text.starts_with("4755 root") && text.contains("\nuser\n"), "fusermount3 is setuid root, and otterflo-view is there: {}", said(&fuse));
        // The agent's user gets the template's environment: its package managers.
        let tools = as_agent(&sandbox, "echo \"PATH=$PATH RUSTUP_HOME=${RUSTUP_HOME:-}\"; cargo --version && uv --version && node --version && corepack --version").await;
        assert_eq!(tools.exit_code, 0, "the package managers, as the agent's user: {}", said(&tools));
        spoke("4 template", format!("fusermount3 4755 root, user_allow_other, otterflo-view, otterflo-fuse; as the agent's user: {}", tools.stdout_text().lines().skip(1).collect::<Vec<_>>().join("; ")));

        // The runner's WORKSPACE_VIEW=fuse path.
        let heard = Arc::new(Heard::default());
        let api: Arc<dyn Api> = Arc::new(ApiClient::new(&api_url, &service_token).unwrap());
        let view = ViewRun {
            proxy: proxy.clone(),
            api,
            run_id: run_id.clone(),
            workspace_id: ws.clone(),
            storage_url: storage_url.clone(),
            write_under: Some(folder.clone()),
            write_scope: Vec::new(),
            callbacks: heard.clone(),
            host: None,
        };
        let harness_run = HarnessRun {
            run_id: run_id.clone(),
            instruction: "Write the launch note.".into(),
            workdir: workspace_view::workdir_for(Some(&folder)),
            model: HarnessModel {
                provider: "openai-compatible".into(),
                id: LOCAL_MODEL.into(),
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
                tokens: Arc::new(otterflo_runner::coding::StorageTokens::new(view.api.clone(), &run_id)),
                retry: otterflo_runner::workspace::DEFAULT_RETRY,
            }),
            network: SandboxNetwork::Egress,
            labels: BTreeMap::new(),
            run_file: None,
            workspace_map: Some(format!("# Acme\n\n- {folder}: where this task's run works\n")),
            agent_files: None,
            skills: None,
            session: None,
            images: Vec::new(),
            swarm: None,
            inbox: None,
        };
        let mounting = Instant::now();
        let mounted = workspace_view::mount(sandbox_dyn.clone(), view, "opencode", &harness_run)
            .await
            .expect("the view mounts");
        spoke("5 mount", format!("mounted at /workspace as otterflo-view in {} ms", mounting.elapsed().as_millis()));

        // The agent's user: reads a file outside its folder, writes inside it, can't write outside.
        // Lazily: mounted, nothing is read; one file read fetches that file only.
        let before = status(&sandbox).await;
        let reading = Instant::now();
        let read = as_agent(&sandbox, "ls /workspace/Finance && cat /workspace/Finance/q4.md").await;
        assert!(read.stdout_text().ends_with("Revenue: 12\n"), "{}", said(&read));
        assert!(read.stdout_text().contains("ledger.csv"), "{}", said(&read));
        let after = status(&sandbox).await;
        let count = |v: &Value, k: &str| v[k].as_u64().unwrap_or(0);
        assert_eq!(count(&before, "manifests"), 0, "nothing read at mount: {before}");
        assert_eq!(count(&before, "chunkDownloads"), 0, "{before}");
        assert_eq!(count(&after, "manifests"), 1, "one file's manifest: {after}");
        assert!(count(&after, "bytesDownloaded") < 64 * 1024, "the ledger isn't fetched: {after}");
        spoke("6 read", format!("/Finance/q4.md read by the agent's user in {} ms, lazily: before {} listings and {} manifests, after {} listings, {} manifest, {} chunk downloads, {} bytes; the 1.1 MB ledger beside it listed, not fetched", reading.elapsed().as_millis(), count(&before, "listings"), count(&before, "manifests"), count(&after, "listings"), count(&after, "manifests"), count(&after, "chunkDownloads"), count(&after, "bytesDownloaded")));
        let wrote = as_agent(&sandbox, "cd '/workspace/Marketing/Spring launch' && printf 'Launch on Monday.\\n' > launch.md && cat launch.md && cat /workspace/AGENTS.md | head -3").await;
        assert_eq!(wrote.exit_code, 0, "{}", said(&wrote));
        let outside = as_agent(&sandbox, "(printf x > /workspace/Finance/new.md) 2>&1; echo exit $?; (printf x > /workspace/Marketing/other.md) 2>&1; echo exit $?").await;
        let text = outside.stdout_text();
        assert!(text.matches("exit ").count() == 2 && !text.contains("exit 0"), "writes outside the folder are refused: {}", said(&outside));
        let walls = as_agent(&sandbox, "cat /run/otterflo-view/token.json >/dev/null 2>&1; echo token exit $?; ls /var/lib/otterflo-view >/dev/null 2>&1; echo state exit $?").await;
        let text = walls.stdout_text();
        assert!(text.contains("token exit ") && !text.contains("token exit 0") && !text.contains("state exit 0"), "{}", said(&walls));
        let daemon = as_root(&sandbox, "pgrep -u otterflo-view -x otterflo-fuse >/dev/null && echo daemon as otterflo-view", 30).await;
        assert!(daemon.stdout_text().contains("daemon as otterflo-view"), "{}", said(&daemon));
        spoke("6 write", "launch.md written in the task's folder; Finance and the rest of Marketing refuse writes; the token, cache and draft are out of the agent's reach; the daemon runs as otterflo-view");

        // The agent's user can't take the view away: no unmount, no signal to its daemon.
        let away = as_agent(&sandbox, "fusermount3 -u /workspace 2>&1; echo \"fusermount exit $?\"; umount /workspace 2>&1; echo \"umount exit $?\"; umount -l /workspace 2>&1; echo \"lazy exit $?\"; pid=$(pgrep -u otterflo-view -x otterflo-fuse); kill -TERM \"$pid\" 2>&1; echo \"term exit $?\"; kill -KILL \"$pid\" 2>&1; echo \" kill exit $?\"; pkill -x otterflo-fuse 2>&1; echo \"pkill exit $?\"").await;
        let text = away.stdout_text();
        for word in ["fusermount", "umount", "lazy", "term", " kill"] {
            assert!(text.contains(&format!("{word} exit ")) && !text.contains(&format!("{word} exit 0")), "{word}: {}", said(&away));
        }
        let still = as_agent(&sandbox, "grep -c ' /workspace fuse' /proc/mounts; cat /workspace/Finance/q4.md").await;
        assert!(still.stdout_text().ends_with("Revenue: 12\n"), "the view is still there: {}", said(&still));
        let daemon = as_root(&sandbox, "pgrep -u otterflo-view -x otterflo-fuse >/dev/null && echo alive", 30).await;
        assert!(daemon.stdout_text().contains("alive"), "{}", said(&daemon));
        spoke("6 walls", format!("as the agent's user: fusermount3 -u, umount, umount -l, kill -TERM, kill -KILL and pkill all refused ({}); the view still reads and its daemon is alive", text.lines().filter(|l| l.contains(" exit ")).map(|l| l.trim()).collect::<Vec<_>>().join(", ")));

        mounted.report().await.expect("the daemon answers");
        let saved = mounted.save_back().await.expect("save-back");
        mounted.close().await;
        assert_eq!(saved.created, [format!("{folder}/launch.md")], "{saved:?}");
        assert!(stack.resolve(&format!("{folder}/launch.md")).await.is_some(), "launch.md is in storage");
        spoke("7 save-back", format!("created {:?}, saved {:?}, skipped {:?}", saved.created, saved.saved, saved.skipped));

        // The reads, as the run's segment sends them, reach run_roots through the API.
        let roots: Vec<String> = heard.0.lock().unwrap().iter().flatten().cloned().collect();
        assert!(roots.contains(&finance_root), "the read of Finance is reported: {roots:?}");
        let client = redis::Client::open(env("REDIS_URL", "redis://redis:6379")).unwrap();
        let manager = redis::aio::ConnectionManager::new(client).await.unwrap();
        let writer = RedisEventWriter::new(manager);
        let batches = heard.0.lock().unwrap().clone();
        for batch in batches {
            writer.write(&run_id, "view.roots", &json!({ "roots": batch })).await.unwrap();
        }
        let db = sqlx::postgres::PgPool::connect(&env("E2B_VIEW_DATABASE_URL", "postgres://otterflo:otterflo@postgres:5432/otterflo"))
            .await
            .expect("the dev stack's Postgres");
        let mut recorded: Vec<String> = Vec::new();
        for _ in 0..40 {
            let rows: Vec<(Vec<uuid::Uuid>,)> = sqlx::query_as(
                "SELECT roots FROM run_roots WHERE run_id = $1::uuid AND ref = 'workspace-view'",
            )
            .bind(run_id.as_str())
            .fetch_all(&db)
            .await
            .unwrap();
            recorded = rows.into_iter().flat_map(|(r,)| r).map(|u| u.to_string()).collect();
            if recorded.contains(&finance_root) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
        assert!(recorded.contains(&finance_root), "run_roots has the read: {recorded:?}");
        spoke("8 run_roots", format!("the run's workspace-view step holds {} root(s), Finance among them", recorded.len()));

        // The registry proxy. The tunnel's client stands in for the TLS in front of it.
        let client = std::fs::read(env("E2B_VIEW_CLOUDFLARED", "/repo/target/e2b-view/cloudflared-amd64"))
            .expect("cloudflared for linux/amd64 (apps/runner/scripts/e2b-view.sh fetches it)");
        sandbox
            .write_files(vec![SandboxFile::new("/tmp/tunnel-client", client)])
            .await
            .expect("the tunnel's client");
        let host = registry_tunnel.trim_start_matches("https://").to_string();
        let started = as_root(&sandbox, &format!("install -m 0755 /tmp/tunnel-client /usr/local/sbin/tunnel-client && rm -f /tmp/tunnel-client && (setsid -f /usr/local/sbin/tunnel-client access tcp --hostname {host} --url 127.0.0.1:{TUNNEL_CLIENT_PORT} > /var/log/tunnel-client.log 2>&1 < /dev/null) && for i in $(seq 1 50); do grep -q 'Start Websocket listener' /var/log/tunnel-client.log && exit 0; sleep 0.2; done; tail -5 /var/log/tunnel-client.log; exit 1"), 60).await;
        assert_eq!(started.exit_code, 0, "the tunnel's client: {}", said(&started));
        let opened = registry.open(&run_id);
        let env = opened.env.clone();
        let mut proxied = String::new();
        for _ in 0..20 {
            let probe = as_agent_with(&sandbox, "curl -s -o /dev/null -w '%{http_connect}' --max-time 15 https://registry.npmjs.org/left-pad", env.clone(), 30).await;
            proxied = probe.stdout_text();
            if proxied == "200" {
                break;
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
        assert_eq!(proxied, "200", "the proxy opens a tunnel to npm's registry");
        spoke("9 registry", format!("the sandbox reaches the registry proxy through the tunnel ({host}); its CONNECT to registry.npmjs.org answers 200"));

        let npm = Instant::now();
        let out = as_agent_with(&sandbox, "mkdir -p /tmp/probe-npm && cd /tmp/probe-npm && npm init -y >/dev/null && npm install --no-audit --no-fund left-pad@1.3.0 2>&1 | tail -3 && test -f node_modules/left-pad/package.json && echo npm-ok", env.clone(), 300).await;
        assert!(out.stdout_text().contains("npm-ok"), "npm install: {}", said(&out));
        spoke("10 npm", format!("npm install left-pad@1.3.0 in {} ms", npm.elapsed().as_millis()));
        let pip = Instant::now();
        let out = as_agent_with(&sandbox, "python3 -m venv /tmp/probe-venv && /tmp/probe-venv/bin/pip install --disable-pip-version-check six==1.17.0 2>&1 | tail -2 && /tmp/probe-venv/bin/python -c 'import six; print(\"pip-ok\", six.__version__)'", env.clone(), 300).await;
        assert!(out.stdout_text().contains("pip-ok 1.17.0"), "pip install: {}", said(&out));
        spoke("11 pip", format!("pip install six==1.17.0 into a venv in {} ms", pip.elapsed().as_millis()));
        let uv = Instant::now();
        let out = as_agent_with(&sandbox, "cd /tmp && uv pip install --python /tmp/probe-venv/bin/python idna==3.10 2>&1 | tail -2 && /tmp/probe-venv/bin/python -c 'import idna; print(\"uv-ok\")'", env.clone(), 300).await;
        assert!(out.stdout_text().contains("uv-ok"), "uv pip install: {}", said(&out));
        spoke("12 uv", format!("uv pip install idna==3.10 in {} ms", uv.elapsed().as_millis()));
        let cargo = Instant::now();
        let out = as_agent_with(&sandbox, "mkdir -p /tmp/probe-crate/src && cd /tmp/probe-crate && printf '[package]\\nname = \"probe\"\\nversion = \"0.1.0\"\\nedition = \"2021\"\\n\\n[dependencies]\\nitoa = \"=1.0.15\"\\n' > Cargo.toml && echo 'fn main() { println!(\"{}\", itoa::Buffer::new().format(42)); }' > src/main.rs && cargo fetch 2>&1 | tail -3 && cargo run -q --offline 2>&1 | tail -1 && echo cargo-ok", env.clone(), 600).await;
        let text = out.stdout_text();
        assert!(text.contains("cargo-ok") && text.contains("42"), "cargo fetch: {}", said(&out));
        spoke("13 cargo", format!("cargo fetch (itoa 1.0.15 from crates.io), then an offline build and run, in {} ms", cargo.elapsed().as_millis()));
        let pnpm = as_agent_with(&sandbox, "cd /tmp/probe-npm && pnpm --version 2>&1 | tail -1", env.clone(), 300).await;
        spoke("14 corepack", format!("pnpm through Corepack, fetched through the proxy: {}", pnpm.stdout_text().trim()));

        // Nothing else: not through the proxy, and not around it.
        let web = as_agent_with(&sandbox, "curl -sS -o /dev/null --max-time 15 https://example.com 2>&1; echo \"through exit $?\"; env -u HTTPS_PROXY -u https_proxy curl -sS -o /dev/null --max-time 15 https://example.com 2>&1; echo \"around exit $?\"; curl -sS -o /dev/null --max-time 15 https://github.com 2>&1; echo \"github exit $?\"", env.clone(), 120).await;
        let text = web.stdout_text();
        for word in ["through", "around", "github"] {
            assert!(text.contains(&format!("{word} exit ")) && !text.contains(&format!("{word} exit 0\n")), "{word}: {}", said(&web));
        }
        assert!(text.contains("403"), "the proxy's refusal shows: {}", said(&web));
        let refused = registry.refused(&run_id);
        assert!(refused.contains(&"example.com".to_string()) && refused.contains(&"github.com".to_string()), "{refused:?}");
        spoke("15 closed", format!("curl https://example.com fails through the proxy (403) and around it (no DNS, no route); github.com is refused too. Refused for the run: {refused:?}. {}", text.lines().filter(|l| l.contains("curl:")).map(str::trim).collect::<Vec<_>>().join(" | ")));
        registry.close(&run_id);
        let closed = as_agent_with(&sandbox, "curl -s -o /dev/null -w '%{http_connect}' --max-time 15 https://registry.npmjs.org/left-pad", env.clone(), 30).await;
        assert_eq!(closed.stdout_text(), "407", "the run's token stops when it ends");
        spoke("16 end", "the run's token closed: the proxy answers 407");
        Ok::<(), String>(())
    }
    .await;

    let _ = sandbox.stop().await;
    proxy.stop();
    registry.stop();
    let _ = http()
        .post(format!("{api_url}/v1/runs/{run_id}/stop"))
        .header("origin", WEB)
        .header("cookie", &stack.cookie)
        .send()
        .await;
    let _ = http()
        .delete(format!(
            "{api_url}/v1/runners/{}",
            runner["id"].as_str().unwrap()
        ))
        .header("origin", WEB)
        .header("cookie", &stack.cookie)
        .send()
        .await;
    result.unwrap();
    spoke("17 clean", "sandbox removed, run stopped, runner revoked");
}
