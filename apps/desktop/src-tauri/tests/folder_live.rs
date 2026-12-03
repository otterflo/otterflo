//! A workspace folder in the app (contracts/desktop.md, "Workspace folder"), against the dev
//! stack (`make up`): a new person signs in the way the app does (a desktop session), and the
//! app's own folder code keeps a temporary folder in step with their workspace. Without the
//! stack, it says so and passes.
//!
//! The dev stack has no GitHub App, so it has no repo mounts: the repo rules are covered by the
//! engine's own test (`crates/otterflo-sync/tests/folder.rs`). This one checks the app's part:
//! the session's storage tokens, documents both ways, a local git checkout never uploaded, the
//! generated workspace map, D18b's rows and stopping.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use base64::Engine as _;
use otterflo_desktop::accounts::keychain::{MemoryStore, SecretStore};
use otterflo_desktop::api::Api;
use otterflo_desktop::drive_host::SyncState;
use otterflo_desktop::agent_files::{AgentFiles, generated, lock};
use otterflo_desktop::folders::{FolderRecord, Folders};
use serde_json::{Value, json};
use sha2::Digest;

const API: &str = "http://api.otterflo.localhost:4300";
const WEB: &str = "http://app.otterflo.localhost:4300";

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
        let email = format!("folder-test-{}@example.com", unique());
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
        let workspace = person.post("/v1/workspaces", json!({ "name": "Acme" })).await;
        person.workspace_id = workspace["id"].as_str().unwrap().to_string();
        let ws = person.workspace_id.clone();
        let marketing = person.post(&format!("/v1/workspaces/{ws}/teams"), json!({ "name": "Marketing", "color": "indigo" })).await;
        person.marketing = marketing["rootId"].as_str().unwrap().to_string();
        person.post(&format!("/v1/workspaces/{ws}/teams"), json!({ "name": "Development", "color": "orange" })).await;
        let me: Value = person.http.get(format!("{}/v1/me", person.api)).header("cookie", &person.cookie).send().await.unwrap().json().await.unwrap();
        person.user_id = me["user"]["id"].as_str().unwrap().to_string();
        Some(person)
    }

    /// The app's clients for the person in their workspace, as the app reads them.
    async fn agent_clients(&self, token: &str) -> Vec<Value> {
        let address = format!("{}/v1/workspaces/{}/agent-clients", self.api, self.workspace_id);
        let response = self.http.get(address).bearer_auth(token).send().await.unwrap();
        assert!(response.status().is_success(), "GET agent-clients: {}", response.status());
        response.json().await.unwrap()
    }

    async fn post(&self, path: &str, body: Value) -> Value {
        let response =
            self.http.post(format!("{}{path}", self.api)).header("origin", &self.web).header("cookie", &self.cookie).json(&body).send().await.unwrap();
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        assert!(status.is_success(), "POST {path}: {status} {text}");
        serde_json::from_str(&text).unwrap_or(Value::Null)
    }

    /// A desktop session, as the app gets one (contracts/desktop.md, "Signing in").
    async fn desktop_token(&self) -> String {
        let verifier = format!("{}{}", unique(), "-otterflo-folder-test-verifier-0123456789");
        let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(sha2::Sha256::digest(verifier.as_bytes()));
        let grant = self.post("/v1/desktop/grants", json!({ "challenge": challenge, "device": "Alex’s Mac" })).await;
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

    /// The storage service as the web app reaches it.
    async fn storage(&self) -> (String, String) {
        let answer = self.post(&format!("/v1/workspaces/{}/storage-token", self.workspace_id), json!({})).await;
        (answer["storageUrl"].as_str().unwrap().to_string(), answer["token"].as_str().unwrap().to_string())
    }

    /// Whether something is at `path` in Otterflo.
    async fn exists(&self, path: &str) -> bool {
        let (url, token) = self.storage().await;
        let mut address = url::Url::parse(&format!("{url}/v1/resolve")).unwrap();
        address.query_pairs_mut().append_pair("path", path);
        let response = self.http.get(address).bearer_auth(token).send().await.unwrap();
        response.status().as_u16() == 200
    }

    async fn upload(&self, parent: &str, name: &str, data: &[u8]) {
        let (url, token) = self.storage().await;
        let mut address = url::Url::parse(&format!("{url}/v1/files")).unwrap();
        address.query_pairs_mut().append_pair("parentId", parent).append_pair("name", name);
        let response = self.http.post(address).bearer_auth(token).header("content-type", "application/octet-stream").body(data.to_vec()).send().await.unwrap();
        assert_eq!(response.status().as_u16(), 201, "upload {name}");
    }
}

async fn eventually<F, Fut>(seconds: u64, mut check: F) -> bool
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = bool>,
{
    let deadline = tokio::time::Instant::now() + Duration::from_secs(seconds);
    while tokio::time::Instant::now() < deadline {
        if check().await {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    false
}

fn put(root: &Path, path: &str, data: &[u8]) {
    let path = root.join(path);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, data).unwrap();
}

fn git(dir: &Path, args: &[&str]) -> bool {
    std::process::Command::new("git")
        .args(args)
        .current_dir(dir)
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_AUTHOR_NAME", "Alex Morgan")
        .env("GIT_AUTHOR_EMAIL", "alex@acme.example")
        .env("GIT_COMMITTER_NAME", "Alex Morgan")
        .env("GIT_COMMITTER_EMAIL", "alex@acme.example")
        .output()
        .is_ok_and(|output| output.status.success())
}

#[tokio::test(flavor = "current_thread")]
async fn a_workspace_folder_in_the_app_syncs_with_the_dev_stack() {
    let Some(person) = Person::sign_up().await else { return };
    let token = person.desktop_token().await;
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().to_path_buf();
    let root: PathBuf = home.join("Code/acme");
    let secrets = Arc::new(MemoryStore::default());
    secrets.set(&person.user_id, "test", &token).unwrap();
    let api_url = url::Url::parse(&person.api).unwrap();
    let agent_files = AgentFiles::new(&api_url, "Otterflo/0.0.1 (macOS; tests)", "Alex’s Mac", &home, &home.join("data"), secrets.clone()).unwrap();
    let folders = Folders::new(
        &home.join("data"),
        &home,
        Api::new(api_url, "Otterflo/0.0.1 (macOS; tests)").unwrap(),
        &person.api,
        "Alex’s Mac",
        secrets,
        agent_files.clone(),
    );
    let id = format!("{}.{}", person.user_id, person.workspace_id);
    // Made when the person picks it (`setFolder`); a folder that isn't there never starts.
    assert!(
        folders
            .add(
                FolderRecord {
                    id: id.clone(),
                    user_id: person.user_id.clone(),
                    workspace_id: person.workspace_id.clone(),
                    path: root.clone(),
                    left_out: vec![],
                    leaving: vec![],
                    repos: vec![],
                    added_at: String::new(),
                },
                "Acme",
            )
            .is_err()
    );
    std::fs::create_dir_all(&root).unwrap();
    folders
        .add(
            FolderRecord {
                id: id.clone(),
                user_id: person.user_id.clone(),
                workspace_id: person.workspace_id.clone(),
                path: root.clone(),
                left_out: vec![],
                leaving: vec![],
                repos: vec![],
                added_at: String::new(),
            },
            "Acme",
        )
        .unwrap();

    // The team folders come down, and the generated files are written at the root for agents,
    // read only (contracts/agents-anywhere.md, "The generated files").
    assert!(eventually(30, || async { root.join("Marketing").is_dir() && root.join("Development").is_dir() }).await, "the team folders came down");
    assert!(
        eventually(30, || async { std::fs::read_to_string(root.join("AGENTS.md")).is_ok_and(|text| text.contains("## Your access")) }).await,
        "the generated AGENTS.md"
    );
    let agents = std::fs::read_to_string(root.join("AGENTS.md")).unwrap();
    assert!(agents.starts_with(generated::MARKER));
    assert!(lock::is_locked(&root.join("AGENTS.md")) && lock::is_locked(&root.join("CLAUDE.md")), "read only");
    assert!(std::fs::write(root.join("AGENTS.md"), b"changed").is_err());
    // Deleted anyway (the flag cleared first): put back within a few seconds.
    lock::unlock(&root.join("AGENTS.md")).unwrap();
    std::fs::remove_file(root.join("AGENTS.md")).unwrap();
    assert!(eventually(30, || async { lock::is_locked(&root.join("AGENTS.md")) }).await, "restored");

    // Connect, per agent: an app-made client and its pointer file, read only. Claude Code and
    // VS Code share `.mcp.json`, and one client; off removes the file when no reader is left, and
    // the client with it.
    let (user, ws) = (person.user_id.as_str(), person.workspace_id.as_str());
    agent_files.set_agent(user, ws, "acme", "codex", true).await.unwrap();
    let codex = std::fs::read_to_string(root.join(".codex/config.toml")).unwrap();
    // The entry starts the app's helper over stdio (contracts/agents-anywhere.md, "Through the Otterflo app on this Mac").
    assert!(codex.contains("[mcp_servers.otterflo]") && codex.contains("command = ") && codex.contains(ws), "{codex}");
    assert!(lock::is_locked(&root.join(".codex/config.toml")));
    agent_files.set_agent(user, ws, "acme", "claude-code", true).await.unwrap();
    agent_files.set_agent(user, ws, "acme", "github-copilot", true).await.unwrap();
    let mcp: Value = serde_json::from_str(&std::fs::read_to_string(root.join(".mcp.json")).unwrap()).unwrap();
    let entry = &mcp["mcpServers"]["otterflo"];
    assert_eq!(entry["type"], json!("stdio"), "{mcp}");
    assert!(entry["args"].as_array().unwrap().iter().any(|arg| arg == &json!(ws)), "{mcp}");
    // The app still makes one client per pointer file: the helper's tokens are for it.
    let clients = person.agent_clients(&token).await;
    assert_eq!(clients.len(), 2, "one client per pointer file: {clients:?}");
    let view = serde_json::to_value(agent_files.agents(user, ws).await).unwrap();
    let row = |id: &str| view["agents"].as_array().unwrap().iter().find(|row| row["id"] == json!(id)).cloned().unwrap();
    assert_eq!((row("codex")["on"].clone(), row("codex")["state"].clone()), (json!(true), json!("waiting")));
    agent_files.set_agent(user, ws, "acme", "claude-code", false).await.unwrap();
    assert!(root.join(".mcp.json").is_file(), "VS Code still reads it");
    agent_files.set_agent(user, ws, "acme", "github-copilot", false).await.unwrap();
    agent_files.set_agent(user, ws, "acme", "codex", false).await.unwrap();
    assert!(!root.join(".mcp.json").exists() && !root.join(".codex/config.toml").exists());
    let clients = person.agent_clients(&token).await;
    assert!(clients.is_empty(), "{clients:?}");
    assert!(agents.contains("This folder is the Acme workspace in Otterflo"));
    assert!(std::fs::read_to_string(root.join("CLAUDE.md")).unwrap().contains("@AGENTS.md"));
    assert!(root.join(".otterflo-sync/folder.json").is_file(), "it says whose folder it is");

    // A document written here goes up; one made in Otterflo comes down.
    put(&root, "Marketing/plan.md", b"# Plan");
    assert!(eventually(30, || async { person.exists("/Marketing/plan.md").await }).await, "uploaded");
    person.upload(&person.marketing, "from-the-web.md", b"made in the browser").await;
    assert!(eventually(30, || async { std::fs::read(root.join("Marketing/from-the-web.md")).is_ok() }).await, "downloaded");

    // A git checkout of the person's own, and what tools make, never go up.
    let tool = root.join("Development/tool");
    std::fs::create_dir_all(&tool).unwrap();
    let has_git = git(&tool, &["init", "-q", "-b", "main"]);
    put(&tool, "README.md", b"# tool");
    if has_git {
        assert!(git(&tool, &["add", "-A"]) && git(&tool, &["commit", "-q", "-m", "First"]));
    }
    put(&root, "Development/site/package.json", b"{}");
    put(&root, "Development/site/node_modules/react/index.js", b"react");
    put(&root, "Development/site/dist/app.js", b"built");
    assert!(eventually(30, || async { person.exists("/Development/site/package.json").await }).await);
    tokio::time::sleep(Duration::from_secs(2)).await;
    for path in ["/Development/site/node_modules", "/Development/site/dist", "/AGENTS.md", "/CLAUDE.md"] {
        assert!(!person.exists(path).await, "{path} stays here");
    }
    if has_git {
        assert!(!person.exists("/Development/tool").await, "a git checkout stays git's");
    }

    // D18b: the team folders, up to date once the passes are done.
    assert!(eventually(30, || async { folders.sync_state(&id).0 == SyncState::Synced }).await, "{:?}", folders.sync_state(&id));
    let rows = folders.rows(&id);
    let names: Vec<&str> = rows.iter().map(|row| row.name.as_str()).collect();
    assert!(names.contains(&"Marketing") && names.contains(&"Development"), "{names:?}");
    assert!(rows.iter().all(|row| row.state == "upToDate"), "{rows:?}");

    // Leaving Marketing out (D27): a change made here uploads first, then it is left out.
    put(&root, "Marketing/last-minute.md", b"written just before leaving it out");
    folders.set_left_out(&id, "/Marketing", true, false).unwrap();
    let marketing = |folders: &Folders| folders.rows(&id).into_iter().find(|row| row.name == "Marketing").unwrap();
    assert!(matches!(marketing(&folders).state.as_str(), "leaving" | "leftOut"), "{:?}", marketing(&folders));
    assert!(eventually(30, || async { marketing(&folders).state == "leftOut" }).await, "{:?}", marketing(&folders));
    assert!(person.exists("/Marketing/last-minute.md").await, "the change uploaded before Marketing was left out");
    assert!(folders.record(&id).unwrap().leaving.is_empty() && folders.record(&id).unwrap().left_out == ["/Marketing"]);
    // Left out: its files here stay, and what is made here stays here.
    assert!(root.join("Marketing/plan.md").is_file());
    put(&root, "Marketing/after.md", b"made while left out");
    tokio::time::sleep(Duration::from_secs(2)).await;
    assert!(!person.exists("/Marketing/after.md").await);
    // Undo (D28): it syncs again, and what was made here meanwhile goes up.
    folders.set_left_out(&id, "/Marketing", false, false).unwrap();
    assert!(eventually(30, || async { person.exists("/Marketing/after.md").await }).await, "added back");

    // Stopping keeps every file and removes only the generated ones.
    folders.remove(&id).unwrap();
    assert!(!root.join("AGENTS.md").exists() && !root.join("CLAUDE.md").exists());
    assert!(root.join("Marketing/plan.md").is_file());
    assert!(root.join("Development/tool/README.md").is_file());
}
