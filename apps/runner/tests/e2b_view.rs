//! The workspace view on E2B, live (contracts/workspace-view.md, "Runs"). Opt in, with the dev
//! stack up (`make up`) and `E2B_API_KEY` in apps/runner/.env:
//!
//! ```sh
//! apps/runner/scripts/e2b-view.sh
//! ```
//!
//! It opens a temporary tunnel to this test's storage proxy (E2B sandboxes reach the runner over
//! HTTPS on 443 only) and runs this file in the runner's container, which reaches the stack's API,
//! storage, Redis and Postgres:
//!
//! ```sh
//! OTTERFLO_RUNNER_E2B=1 E2B_VIEW_STORAGE_PROXY_URL=https://… cargo test -p otterflo-runner --test e2b_view -- --nocapture
//! ```
//!
//! FUSE in the product's sandboxes waits for the founder's decision, so the product's templates
//! have none of it. As root, this test gives its own sandbox what such a template would have
//! (`fuse3`'s setuid `fusermount3`, `user_allow_other`, and `otterflo-fuse` built from this
//! repository), then takes the runner's `WORKSPACE_VIEW=fuse` path on it: a task run's view reads
//! a file outside its task's folder, writes one inside it, saves back, and the read shows up in
//! `run_roots`. Its sandbox carries `dev.otterflo.view-test=1` and is removed when it ends (and
//! when the next one starts). It never prints the key, the tokens, or the tunnel's traffic.
//!
//! Each step prints a `VIEW <point>: …` line.

use otterflo_runner::api::{Api, ApiClient};
use otterflo_runner::e2b::{E2bProvider, E2bSandbox, E2bSettings, default_templates};
use otterflo_runner::events::{EventWriter, RedisEventWriter};
use otterflo_runner::harness::{
    ApprovalDecision, ApprovalRequest, Callbacks, HarnessEvent, HarnessFiles, HarnessModel,
    HarnessRun,
};
use otterflo_runner::sandbox::{
    CreateOptions, ExecOptions, ExecResult, Sandbox, SandboxFile, SandboxNetwork, command,
};
use otterflo_runner::storage_proxy::{StorageProxy, StorageProxyOptions};
use otterflo_runner::workspace_view::{self, ViewRun};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const LABEL: &str = "dev.otterflo.view-test";
const WEB: &str = "http://app.otterflo.localhost:4300";
const LOCAL_MODEL: &str = "local-model";

fn spoke(point: &str, line: impl AsRef<str>) {
    eprintln!("VIEW {point}: {}", line.as_ref());
}

fn env(name: &str, fallback: &str) -> String {
    std::env::var(name)
        .ok()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| fallback.to_string())
}

/// The key, when the test is asked for, the key is there and the tunnel is open. Never printed.
fn setup() -> Option<(String, String)> {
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
    let _ = dotenvy::from_path(concat!(env!("CARGO_MANIFEST_DIR"), "/.env"));
    match std::env::var("E2B_API_KEY") {
        Ok(key) if !key.trim().is_empty() => {
            Some((key.trim().to_string(), public.trim_end_matches('/').into()))
        }
        _ => {
            eprintln!("VIEW blocked: E2B_API_KEY is not set (apps/runner/.env)");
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
    sandbox
        .exec(&command(&["sh", "-c", script]), long(60))
        .await
        .unwrap()
}

/// The three crates `otterflo-fuse` needs, and a workspace of just them, as sandbox files.
fn sources(repo: &Path, into: &str) -> Vec<SandboxFile> {
    let mut files = Vec::new();
    let manifest = std::fs::read_to_string(repo.join("Cargo.toml")).unwrap();
    let members = manifest
        .lines()
        .find(|line| line.starts_with("members = "))
        .expect("the workspace's members");
    let manifest = manifest.replace(
        members,
        r#"members = ["crates/otterflo-chunk", "crates/otterflo-sync", "crates/otterflo-fuse"]"#,
    );
    files.push(SandboxFile::new(format!("{into}/Cargo.toml"), manifest));
    files.push(SandboxFile::new(
        format!("{into}/Cargo.lock"),
        std::fs::read(repo.join("Cargo.lock")).unwrap(),
    ));
    for krate in ["otterflo-chunk", "otterflo-sync", "otterflo-fuse"] {
        let root = repo.join("crates").join(krate);
        for name in ["Cargo.toml", "uniffi.toml", "build.rs"] {
            if let Ok(bytes) = std::fs::read(root.join(name)) {
                files.push(SandboxFile::new(
                    format!("{into}/crates/{krate}/{name}"),
                    bytes,
                ));
            }
        }
        let mut stack = vec![root.join("src")];
        while let Some(dir) = stack.pop() {
            for entry in std::fs::read_dir(&dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    stack.push(path);
                } else {
                    let relative = path
                        .strip_prefix(repo)
                        .unwrap()
                        .to_string_lossy()
                        .into_owned();
                    files.push(SandboxFile::new(
                        format!("{into}/{relative}"),
                        std::fs::read(&path).unwrap(),
                    ));
                }
            }
        }
    }
    files
}

#[tokio::test]
async fn a_task_run_reads_outside_its_folder_writes_inside_saves_back_and_reports_the_read() {
    let Some((key, public_url)) = setup() else {
        return;
    };
    let api_url = env("API_INTERNAL_URL", "http://api:4302");
    let storage_url = env("STORAGE_INTERNAL_URL", "http://storage:4303");
    let service_token =
        std::env::var("AGENTS_SERVICE_TOKEN").expect("the runner's AGENTS_SERVICE_TOKEN");
    let port: u16 = env("E2B_VIEW_PROXY_PORT", "4312").parse().unwrap();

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

    // A sandbox from the OpenCode template, given what a FUSE template would have.
    let mut settings = E2bSettings::new(&key);
    settings.timeout_seconds = 1800;
    settings.max_timeout_seconds = 3600;
    let provider = E2bProvider::new(settings).unwrap();
    let labels = BTreeMap::from([(LABEL.to_string(), "1".to_string())]);
    let _ = provider.remove_where(&labels).await;
    let template = default_templates()["opencode"].clone();
    let made = Instant::now();
    let sandbox = provider
        .create_sandbox(CreateOptions {
            image: template.clone(),
            network: Some(SandboxNetwork::Egress),
            workdir: Some(workspace_view::MOUNTPOINT.into()),
            labels: labels.clone(),
            ..Default::default()
        })
        .await
        .expect("an E2B sandbox");
    let sandbox_dyn: Arc<dyn Sandbox> = sandbox.clone();
    spoke(
        "3 sandbox",
        format!("{template} in {} ms", made.elapsed().as_millis()),
    );

    let result = async {
        let built = Instant::now();
        let install = as_root(&sandbox, "export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get install -y -qq --no-install-recommends fuse3 rustup build-essential ca-certificates pkg-config >/dev/null && HOME=/root rustup toolchain install 1.100.0 --profile minimal >/dev/null 2>&1 && HOME=/root rustup default 1.100.0 >/dev/null && (grep -q '^user_allow_other' /etc/fuse.conf || echo user_allow_other >> /etc/fuse.conf) && stat -c '%a %U' \"$(command -v fusermount3)\"", 900).await;
        assert_eq!(install.exit_code, 0, "fuse3 and Rust: {}", said(&install));
        spoke("4 template stand-in", format!("fuse3 (fusermount3 {}), user_allow_other, Rust 1.100.0", install.stdout_text().trim()));
        let repo = otterflo_runner::e2b_templates::default_repo();
        sandbox.write_files(sources(&repo, "/tmp/view-src")).await.expect("the sources");
        let build = as_root(
            &sandbox,
            "cd /tmp/view-src && HOME=/root CARGO_TARGET_DIR=/root/view-target rustup run 1.100.0 cargo build --release -q -p otterflo-fuse --bin otterflo-fuse 2>&1 | tail -20 && install -m 0755 /root/view-target/release/otterflo-fuse /usr/local/bin/otterflo-fuse && otterflo-fuse --help | head -2",
            2400,
        )
        .await;
        assert_eq!(build.exit_code, 0, "otterflo-fuse: {}", said(&build));
        spoke("4 template stand-in", format!("otterflo-fuse built and installed in {} s", built.elapsed().as_secs()));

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
            callbacks: heard.clone(),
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
            },
            mcp_servers: Vec::new(),
            rules: otterflo_runner::rules::Rules::new(),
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
            session: None,
        };
        let mounting = Instant::now();
        let mounted = workspace_view::mount(sandbox_dyn.clone(), view, "opencode", &harness_run)
            .await
            .expect("the view mounts");
        spoke("5 mount", format!("mounted at /workspace as otterflo-view in {} ms", mounting.elapsed().as_millis()));

        // The agent's user: reads a file outside its folder, writes inside it, can't write outside.
        let reading = Instant::now();
        let read = as_agent(&sandbox, "cat /workspace/Finance/q4.md").await;
        assert_eq!(read.stdout_text(), "Revenue: 12\n", "{}", said(&read));
        spoke("6 read", format!("/Finance/q4.md read by the agent's user in {} ms", reading.elapsed().as_millis()));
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
        for batch in heard.0.lock().unwrap().clone() {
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
        Ok::<(), String>(())
    }
    .await;

    let _ = sandbox.stop().await;
    proxy.stop();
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
    spoke("9 clean", "sandbox removed, run stopped, runner revoked");
}
