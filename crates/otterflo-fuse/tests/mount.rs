//! Real FUSE mounts of the `otterflo-fuse` binary against the dev stack's storage service.
//! Opt-in: `OTTERFLO_FUSE_TESTS=1`, on Linux, with `/dev/fuse` and the right to mount, which only
//! a throwaway test container should have. The README has the command:
//!
//! ```sh
//! docker run --rm --device /dev/fuse --cap-add SYS_ADMIN --network otterflo_default ...
//! ```
//!
//! `OTTERFLO_FUSE_BENCH=1` adds the benchmark: a synthetic workspace of 100,000+ files and
//! several GB (made once, then reused), mounted and measured.
//!
//! `OTTERFLO_API_URL` (default `http://api:4302`) and `OTTERFLO_STORAGE_URL` (default
//! `http://storage:4303`) are the stack as the dev network names it.

#![cfg(target_os = "linux")]

use std::io::{BufRead, BufReader, Read};
use std::os::unix::fs::FileExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};

use base64::Engine as _;
use futures::StreamExt;
use otterflo_chunk::Hash;
use otterflo_sync::{ApiCredentials, Credentials, Engine, EngineConfig, ItemKind};
use serde_json::{Value, json};

const WEB: &str = "http://app.otterflo.localhost:4300";

fn enabled(test: &str) -> bool {
    if std::env::var("OTTERFLO_FUSE_TESTS").as_deref() != Ok("1") {
        eprintln!("skipping {test}: set OTTERFLO_FUSE_TESTS=1 in a test container with /dev/fuse");
        return false;
    }
    true
}

fn api_url() -> String {
    std::env::var("OTTERFLO_API_URL").unwrap_or_else(|_| "http://api:4302".into())
}

fn storage_url() -> String {
    std::env::var("OTTERFLO_STORAGE_URL").unwrap_or_else(|_| "http://storage:4303".into())
}

fn http() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .unwrap()
}

fn scratch(name: &str) -> PathBuf {
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!(
        "fuse-{name}-{}",
        &uuid::Uuid::new_v4().simple().to_string()[..8]
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// A person's workspace with two team folders, and a workspace API key.
#[derive(Clone, serde::Serialize, serde::Deserialize)]
struct Account {
    workspace: String,
    key: String,
    teams: Vec<(String, String)>,
}

async fn api_post(cookie: &str, path: &str, body: Value) -> Value {
    let response = http()
        .post(format!("{}{path}", api_url()))
        .header("origin", WEB)
        .header("cookie", cookie)
        .json(&body)
        .send()
        .await
        .expect("the API answers");
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    assert!(status.is_success(), "POST {path}: {status} {text}");
    serde_json::from_str(&text).unwrap_or(Value::Null)
}

async fn account(teams: &[&str]) -> Account {
    let email = format!("fuse-test-{}@acme.example", uuid::Uuid::new_v4().simple());
    let response = http()
        .post(format!("{}/api/auth/sign-up/email", api_url()))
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
    // Workspace names make slugs, so each test's is its own.
    let name = format!("Acme {}", &uuid::Uuid::new_v4().simple().to_string()[..6]);
    let workspace = api_post(&cookie, "/v1/workspaces", json!({ "name": name })).await;
    let workspace = workspace["id"].as_str().unwrap().to_string();
    let mut made = Vec::new();
    for (i, name) in teams.iter().enumerate() {
        let colors = ["indigo", "saffron", "violet", "orange"];
        let team = api_post(
            &cookie,
            &format!("/v1/workspaces/{workspace}/teams"),
            json!({ "name": name, "color": colors[i % colors.len()] }),
        )
        .await;
        made.push((
            name.to_string(),
            team["rootId"].as_str().unwrap().to_string(),
        ));
    }
    let key = api_post(
        &cookie,
        &format!("/v1/workspaces/{workspace}/api-keys"),
        json!({ "name": "FUSE tests" }),
    )
    .await;
    Account {
        workspace,
        key: key["key"].as_str().unwrap().to_string(),
        teams: made,
    }
}

impl Account {
    async fn token(&self) -> String {
        let answer: Value = http()
            .post(format!(
                "{}/v1/workspaces/{}/storage-token",
                api_url(),
                self.workspace
            ))
            .bearer_auth(&self.key)
            .json(&json!({}))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        answer["token"]
            .as_str()
            .expect("a storage token")
            .to_string()
    }

    fn root(&self, team: &str) -> String {
        self.teams
            .iter()
            .find(|(n, _)| n == team)
            .unwrap()
            .1
            .clone()
    }

    fn engine(&self, dir: &Path) -> Arc<Engine> {
        let credentials: Arc<dyn Credentials> =
            Arc::new(otterflo_fuse::credentials::WithStorageUrl {
                inner: Arc::new(ApiCredentials::new(&api_url(), &self.workspace, &self.key)),
                storage_url: storage_url(),
            });
        Engine::open(
            EngineConfig {
                workspace_id: self.workspace.clone(),
                state_dir: dir.to_string_lossy().into_owned(),
                temp_dir: None,
                device_name: None,
                cache_max_bytes: None,
                display_name: None,
            },
            credentials,
        )
        .unwrap()
    }
}

/// Puts files in storage the way any client would.
struct Seeder {
    token: String,
    http: reqwest::Client,
}

impl Seeder {
    async fn new(account: &Account) -> Self {
        Self {
            token: account.token().await,
            http: http(),
        }
    }

    async fn send(&self, path: &str, body: Value) -> Value {
        for attempt in 0..5 {
            let response = self
                .http
                .post(format!("{}{path}", storage_url()))
                .bearer_auth(&self.token)
                .json(&body)
                .send()
                .await;
            match response {
                Ok(r) if r.status().is_success() => return r.json().await.unwrap(),
                Ok(r) if r.status().as_u16() == 503 || r.status().as_u16() == 429 => {}
                Ok(r) => panic!(
                    "POST {path}: {} {}",
                    r.status(),
                    r.text().await.unwrap_or_default()
                ),
                Err(_) if attempt < 4 => {}
                Err(err) => panic!("POST {path}: {err}"),
            }
            tokio::time::sleep(Duration::from_millis(200 * (attempt + 1))).await;
        }
        panic!("POST {path}: storage kept refusing");
    }

    async fn folder(&self, parent: &str, name: &str) -> String {
        let node = self
            .send(
                "/v1/nodes",
                json!({ "parentId": parent, "name": name, "kind": "folder" }),
            )
            .await;
        node["id"].as_str().unwrap().to_string()
    }

    /// A small file (64 KiB or less), inline.
    async fn file(&self, parent: &str, name: &str, bytes: &[u8], media: &str) -> String {
        let body = json!({
            "parentId": parent, "name": name, "baseVersion": null,
            "size": bytes.len(), "contentHash": Hash::of(bytes).to_hex(), "mediaType": media,
            "inline": base64::engine::general_purpose::STANDARD.encode(bytes),
        });
        let answer = self.send("/v1/commit", body).await;
        answer["node"]["id"].as_str().unwrap().to_string()
    }

    async fn exists(&self, path: &str) -> bool {
        self.http
            .get(format!(
                "{}/v1/resolve?path={}",
                storage_url(),
                encode(path)
            ))
            .bearer_auth(&self.token)
            .send()
            .await
            .is_ok_and(|r| r.status().is_success())
    }

    async fn content(&self, path: &str) -> Option<Vec<u8>> {
        let node: Value = self
            .http
            .get(format!(
                "{}/v1/resolve?path={}",
                storage_url(),
                encode(path)
            ))
            .bearer_auth(&self.token)
            .send()
            .await
            .ok()
            .filter(|r| r.status().is_success())?
            .json()
            .await
            .ok()?;
        let bytes = self
            .http
            .get(format!(
                "{}/v1/nodes/{}/content",
                storage_url(),
                node["id"].as_str()?
            ))
            .bearer_auth(&self.token)
            .send()
            .await
            .ok()?
            .bytes()
            .await
            .ok()?;
        Some(bytes.to_vec())
    }
}

/// A big file, through the sync engine (chunked and uploaded).
async fn big_file(engine: &Engine, parent: &str, name: &str, bytes: &[u8], dir: &Path) {
    let local = dir.join(format!("upload-{}", uuid::Uuid::new_v4().simple()));
    std::fs::write(&local, bytes).unwrap();
    engine
        .create_item(parent, name, ItemKind::File, Some(&local), None, None)
        .await
        .unwrap();
    std::fs::remove_file(local).unwrap();
}

fn encode(value: &str) -> String {
    value
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn noise(n: usize, seed: u64) -> Vec<u8> {
    let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    let mut out = Vec::with_capacity(n);
    while out.len() < n {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        out.extend_from_slice(&state.to_le_bytes());
    }
    out.truncate(n);
    out
}

/// The daemon, mounted.
struct Daemon {
    child: Child,
    mountpoint: PathBuf,
    control: PathBuf,
    mounted_ms: f64,
    spawned: Instant,
}

impl Daemon {
    fn start(args: &[String], env: &[(&str, &str)], mountpoint: &Path, control: &Path) -> Self {
        std::fs::create_dir_all(mountpoint).unwrap();
        let spawned = Instant::now();
        let mut command = Command::new(env!("CARGO_BIN_EXE_otterflo-fuse"));
        command
            .arg("mount")
            .args(args)
            .arg("--control")
            .arg(control)
            .arg(mountpoint)
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit());
        for (name, value) in env {
            command.env(name, value);
        }
        let mut child = command.spawn().expect("the daemon starts");
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap())
            .read_line(&mut line)
            .unwrap();
        let mounted: Value = serde_json::from_str(&line)
            .unwrap_or_else(|_| panic!("the daemon didn't mount: {line:?}"));
        Self {
            child,
            mountpoint: mountpoint.to_path_buf(),
            control: control.to_path_buf(),
            mounted_ms: mounted["ms"].as_f64().unwrap(),
            spawned,
        }
    }

    async fn call(&self, op: Value) -> Value {
        otterflo_fuse::control::call(&self.control, &op)
            .await
            .unwrap()
    }

    fn path(&self, path: &str) -> PathBuf {
        self.mountpoint.join(path.trim_start_matches('/'))
    }

    /// The daemon's memory: (resident now, peak), in MiB.
    fn memory(&self) -> (f64, f64) {
        let status = std::fs::read_to_string(format!("/proc/{}/status", self.child.id())).unwrap();
        let field = |name: &str| {
            status
                .lines()
                .find(|l| l.starts_with(name))
                .and_then(|l| l.split_whitespace().nth(1))
                .and_then(|kb| kb.parse::<f64>().ok())
                .unwrap_or(0.0)
                / 1024.0
        };
        (field("VmRSS:"), field("VmHWM:"))
    }

    async fn unmount(mut self) {
        self.call(json!({ "op": "unmount" })).await;
        let status = self.child.wait().unwrap();
        assert!(status.success(), "the daemon exited with {status}");
        let mounts = std::fs::read_to_string("/proc/mounts").unwrap();
        assert!(
            !mounts.contains(self.mountpoint.to_str().unwrap()),
            "still mounted"
        );
    }
}

impl Drop for Daemon {
    fn drop(&mut self) {
        if self.child.try_wait().ok().flatten().is_none() {
            let _ = Command::new("umount")
                .arg("-l")
                .arg(&self.mountpoint)
                .status();
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

fn errno(result: std::io::Result<impl Sized>) -> i32 {
    result.err().and_then(|e| e.raw_os_error()).unwrap_or(0)
}

fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

#[tokio::test(flavor = "multi_thread")]
async fn a_mounted_view_reads_lazily_writes_to_the_draft_and_saves_back() {
    if !enabled("a_mounted_view") {
        return;
    }
    let account = account(&["Marketing", "Finance"]).await;
    let dir = scratch("view");
    let seeder = Seeder::new(&account).await;
    let marketing = account.root("Marketing");
    let launch = seeder.folder(&marketing, "launch").await;
    seeder
        .file(&marketing, "plan.md", b"# Plan\n", "text/markdown")
        .await;
    seeder
        .file(&launch, "brief.md", b"# Brief\n", "text/markdown")
        .await;
    seeder
        .file(
            &account.root("Finance"),
            "q4.csv",
            b"month,total\n",
            "text/csv",
        )
        .await;
    let video = noise(6 * 1024 * 1024, 7);
    let engine = account.engine(&dir.join("seed"));
    big_file(&engine, &marketing, "video.bin", &video, &dir).await;

    let map = dir.join("AGENTS.md");
    std::fs::write(&map, "# Acme\n\nMarketing, Finance.\n").unwrap();
    let worktree = dir.join("worktree");
    std::fs::create_dir_all(&worktree).unwrap();
    std::fs::write(worktree.join("README.md"), "# repo\n").unwrap();
    let args: Vec<String> = [
        "--workspace",
        &account.workspace,
        "--cache",
        dir.join("cache").to_str().unwrap(),
        "--draft",
        dir.join("draft").to_str().unwrap(),
        "--api-url",
        &api_url(),
        "--storage-url",
        &storage_url(),
        "--virtual",
        &format!("AGENTS.md={}", map.display()),
        "--hole",
        &format!("/Marketing/repo={}", worktree.display()),
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    let daemon = Daemon::start(
        &args,
        &[("OTTERFLO_API_KEY", &account.key)],
        &dir.join("mnt"),
        &dir.join("c.sock"),
    );
    eprintln!("mounted in {:.0} ms", daemon.mounted_ms);
    assert!(daemon.mounted_ms < 1000.0);

    // A new workspace has a General team folder too.
    assert_eq!(
        names(&daemon.mountpoint),
        ["AGENTS.md", "Finance", "General", "Marketing"]
    );
    assert_eq!(
        names(&daemon.path("/Marketing")),
        ["launch", "plan.md", "repo", "video.bin"]
    );
    assert_eq!(
        std::fs::read(daemon.path("/Marketing/plan.md")).unwrap(),
        b"# Plan\n"
    );
    let status = daemon.call(json!({ "op": "status" })).await;
    assert_eq!(status["chunkDownloads"], 0);

    // 4 KiB in the middle of a 6 MiB file: one chunk.
    let file = std::fs::File::open(daemon.path("/Marketing/video.bin")).unwrap();
    let mut buf = vec![0u8; 4096];
    file.read_exact_at(&mut buf, 3 * 1024 * 1024).unwrap();
    assert_eq!(buf, video[3 * 1024 * 1024..3 * 1024 * 1024 + 4096]);
    let status = daemon.call(json!({ "op": "status" })).await;
    assert!(status["chunkDownloads"].as_u64().unwrap() <= 2, "{status}");
    drop(file);
    let mut all = Vec::new();
    std::fs::File::open(daemon.path("/Marketing/video.bin"))
        .unwrap()
        .read_to_end(&mut all)
        .unwrap();
    assert_eq!(all, video);

    // Writes go to the draft.
    std::fs::write(daemon.path("/Marketing/plan.md"), b"# Plan v2\n").unwrap();
    std::fs::write(daemon.path("/Marketing/launch/emails.md"), b"Hello").unwrap();
    std::fs::create_dir(daemon.path("/Marketing/launch/assets")).unwrap();
    std::fs::write(daemon.path("/Marketing/launch/assets/logo.svg"), b"<svg/>").unwrap();
    // An editor's save: a temporary file renamed over the original.
    std::fs::write(
        daemon.path("/Marketing/launch/.brief.md.tmp"),
        b"# Brief v2\n",
    )
    .unwrap();
    std::fs::rename(
        daemon.path("/Marketing/launch/.brief.md.tmp"),
        daemon.path("/Marketing/launch/brief.md"),
    )
    .unwrap();
    assert_eq!(
        std::fs::read(daemon.path("/Marketing/plan.md")).unwrap(),
        b"# Plan v2\n"
    );
    assert_eq!(
        seeder.content("/Marketing/plan.md").await.unwrap(),
        b"# Plan\n"
    );

    // What can't change.
    assert_eq!(
        errno(std::fs::rename(
            daemon.path("/Marketing/launch"),
            daemon.path("/Marketing/spring")
        )),
        libc::EXDEV
    );
    assert_eq!(
        errno(std::fs::write(daemon.path("/AGENTS.md"), b"x")),
        libc::EACCES
    );
    assert_eq!(
        std::fs::read(daemon.path("/AGENTS.md")).unwrap(),
        b"# Acme\n\nMarketing, Finance.\n"
    );
    // The repo folder is the worktree.
    assert_eq!(names(&daemon.path("/Marketing/repo")), ["README.md"]);
    std::fs::write(daemon.path("/Marketing/repo/main.rs"), b"fn main() {}\n").unwrap();
    assert!(worktree.join("main.rs").exists());
    std::fs::remove_file(daemon.path("/Finance/q4.csv")).unwrap();
    assert_eq!(names(&daemon.path("/Finance")), Vec::<String>::new());

    let changes = daemon.call(json!({ "op": "changes" })).await;
    assert_eq!(changes["changes"].as_array().unwrap().len(), 5, "{changes}");
    let saved = daemon.call(json!({ "op": "save-back" })).await;
    assert_eq!(
        saved["saved"],
        json!(["/Marketing/launch/brief.md", "/Marketing/plan.md"]),
        "{saved}"
    );
    assert_eq!(
        saved["created"],
        json!([
            "/Marketing/launch/assets/logo.svg",
            "/Marketing/launch/emails.md"
        ])
    );
    assert_eq!(saved["deleted"], json!(["/Finance/q4.csv"]));
    assert_eq!(
        seeder.content("/Marketing/plan.md").await.unwrap(),
        b"# Plan v2\n"
    );
    assert_eq!(
        seeder.content("/Marketing/launch/brief.md").await.unwrap(),
        b"# Brief v2\n"
    );
    assert_eq!(
        seeder
            .content("/Marketing/launch/assets/logo.svg")
            .await
            .unwrap(),
        b"<svg/>"
    );
    assert!(
        seeder.content("/Finance/q4.csv").await.is_some(),
        "deletes are kept"
    );
    assert!(seeder.content("/Marketing/repo/main.rs").await.is_none());

    daemon.unmount().await;
    let _ = std::fs::remove_dir_all(dir);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_revoked_token_refuses_opens_within_the_ttl() {
    if !enabled("a_revoked_token") {
        return;
    }
    let account = account(&["Marketing"]).await;
    let dir = scratch("revoke");
    let seeder = Seeder::new(&account).await;
    let marketing = account.root("Marketing");
    seeder.file(&marketing, "a.md", b"a", "text/markdown").await;
    seeder.file(&marketing, "b.md", b"b", "text/markdown").await;
    let token_file = dir.join("token.json");
    std::fs::write(
        &token_file,
        json!({ "token": account.token().await }).to_string(),
    )
    .unwrap();
    let args: Vec<String> = [
        "--workspace",
        &account.workspace,
        "--cache",
        dir.join("cache").to_str().unwrap(),
        "--draft",
        dir.join("draft").to_str().unwrap(),
        "--token-file",
        token_file.to_str().unwrap(),
        "--storage-url",
        &storage_url(),
        "--access-ttl",
        "1",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    let daemon = Daemon::start(&args, &[], &dir.join("mnt"), &dir.join("c.sock"));
    assert_eq!(std::fs::read(daemon.path("/Marketing/a.md")).unwrap(), b"a");
    std::fs::remove_file(&token_file).unwrap();
    let revoked = Instant::now();
    // Opens keep working until the TTL runs out, then stop.
    loop {
        match std::fs::read(daemon.path("/Marketing/b.md")) {
            Ok(_) if revoked.elapsed() < Duration::from_secs(3) => {
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            Ok(_) => panic!(
                "still open {:?} after the token was revoked",
                revoked.elapsed()
            ),
            Err(err) => {
                assert_eq!(err.raw_os_error(), Some(libc::EACCES), "{err}");
                eprintln!("refused {:?} after the revocation", revoked.elapsed());
                break;
            }
        }
    }
    assert!(revoked.elapsed() <= Duration::from_millis(1500));
    daemon.unmount().await;
    let _ = std::fs::remove_dir_all(dir);
}

// ---- the benchmark ----

const TEAMS: [&str; 4] = ["Marketing", "Finance", "Engineering", "Design"];
const PROJECTS: usize = 25;
const FOLDERS: usize = 10;
const FILES: usize = 100;
const BIG_FILES: usize = 24;
const BIG_BYTES: usize = 128 * 1024 * 1024;

fn small_size(i: usize) -> usize {
    1024 + (i * 7919) % (15 * 1024)
}

fn bench_paths() -> (Vec<String>, Vec<String>) {
    let mut small = Vec::new();
    for team in TEAMS {
        for p in 0..PROJECTS {
            for f in 0..FOLDERS {
                for n in 0..FILES {
                    small.push(format!("/{team}/project-{p:02}/folder-{f}/file-{n:03}.gz"));
                }
            }
        }
    }
    let big = (0..BIG_FILES)
        .map(|i| format!("/{}/media/video-{i:02}.zip", TEAMS[i % TEAMS.len()]))
        .collect();
    (small, big)
}

/// The synthetic workspace: made once, its account kept in the target folder.
async fn bench_workspace(dir: &Path) -> Account {
    let state = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("otterflo-fuse-bench.json");
    if let Ok(text) = std::fs::read_to_string(&state)
        && let Ok(account) = serde_json::from_str::<Account>(&text)
    {
        let seeder = Seeder::new(&account).await;
        if seeder.exists("/Design/media/video-03.zip").await {
            eprintln!("reusing the synthetic workspace {}", account.workspace);
            return account;
        }
    }
    let started = Instant::now();
    let account = account(&TEAMS).await;
    let seeder = Arc::new(Seeder::new(&account).await);
    // Folders.
    let mut folders = std::collections::HashMap::new();
    for team in TEAMS {
        let root = account.root(team);
        let media = seeder.folder(&root, "media").await;
        folders.insert(format!("/{team}/media"), media);
        let projects: Vec<(String, String)> = futures::stream::iter(0..PROJECTS)
            .map(|p| {
                let (seeder, root) = (seeder.clone(), root.clone());
                async move {
                    let id = seeder.folder(&root, &format!("project-{p:02}")).await;
                    (format!("/{team}/project-{p:02}"), id)
                }
            })
            .buffer_unordered(16)
            .collect()
            .await;
        for (path, id) in projects {
            let subs: Vec<(String, String)> = futures::stream::iter(0..FOLDERS)
                .map(|f| {
                    let (seeder, id, path) = (seeder.clone(), id.clone(), path.clone());
                    async move {
                        let sub = seeder.folder(&id, &format!("folder-{f}")).await;
                        (format!("{path}/folder-{f}"), sub)
                    }
                })
                .buffer_unordered(16)
                .collect()
                .await;
            folders.extend(subs);
        }
    }
    eprintln!("{} folders in {:?}", folders.len(), started.elapsed());
    // Small files.
    let (small, big) = bench_paths();
    let folders = Arc::new(folders);
    let done = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    futures::stream::iter(small.into_iter().enumerate())
        .map(|(i, path)| {
            let (seeder, folders, done) = (seeder.clone(), folders.clone(), done.clone());
            async move {
                let (folder, name) = path.rsplit_once('/').unwrap();
                let bytes = noise(small_size(i), i as u64);
                seeder
                    .file(&folders[folder], name, &bytes, "application/gzip")
                    .await;
                let n = done.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
                if n % 10_000 == 0 {
                    eprintln!("{n} small files in {:?}", started.elapsed());
                }
            }
        })
        .buffer_unordered(48)
        .collect::<Vec<()>>()
        .await;
    // Big files, through the engine.
    let engine = account.engine(&dir.join("seed"));
    for (i, path) in big.iter().enumerate() {
        let (folder, name) = path.rsplit_once('/').unwrap();
        big_file(
            &engine,
            &folders[folder],
            name,
            &noise(BIG_BYTES, 1_000 + i as u64),
            dir,
        )
        .await;
        eprintln!("{path} in {:?}", started.elapsed());
    }
    std::fs::write(&state, serde_json::to_string(&account).unwrap()).unwrap();
    eprintln!("the synthetic workspace took {:?}", started.elapsed());
    account
}

fn percentile(samples: &mut [f64], p: f64) -> f64 {
    samples.sort_by(|a, b| a.partial_cmp(b).unwrap());
    samples[((samples.len() - 1) as f64 * p).round() as usize]
}

fn ms(since: Instant) -> f64 {
    since.elapsed().as_secs_f64() * 1000.0
}

#[tokio::test(flavor = "multi_thread")]
async fn bench_a_big_workspace() {
    if !enabled("bench_a_big_workspace")
        || std::env::var("OTTERFLO_FUSE_BENCH").as_deref() != Ok("1")
    {
        eprintln!("skipping bench_a_big_workspace: set OTTERFLO_FUSE_BENCH=1 as well");
        return;
    }
    let dir = scratch("bench");
    let account = bench_workspace(&dir).await;
    let (small, big) = bench_paths();
    let args = |cache: &str| -> Vec<String> {
        [
            "--workspace",
            &account.workspace,
            "--cache",
            dir.join(cache).to_str().unwrap(),
            "--draft",
            dir.join(format!("draft-{cache}")).to_str().unwrap(),
            "--api-url",
            &api_url(),
            "--storage-url",
            &storage_url(),
            "--cache-mb",
            "8000",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect()
    };
    let env = [("OTTERFLO_API_KEY", account.key.as_str())];
    let mut report = serde_json::Map::new();
    report.insert(
        "workspace".into(),
        json!({
            "files": small.len() + big.len(),
            "folders": TEAMS.len() * (1 + PROJECTS * (1 + FOLDERS)),
            "smallFiles": small.len(),
            "smallBytes": (0..small.len()).map(small_size).sum::<usize>(),
            "bigFiles": big.len(),
            "bigBytes": big.len() * BIG_BYTES,
        }),
    );

    let daemon = Daemon::start(&args("cache"), &env, &dir.join("mnt"), &dir.join("c.sock"));
    let ready = ms(daemon.spawned);
    let first_ls = Instant::now();
    let top = names(&daemon.mountpoint);
    let first_ls = ms(first_ls);
    assert_eq!(top.len(), TEAMS.len() + 1, "{top:?}");
    report.insert(
        "mount".into(),
        json!({
            "daemonMs": daemon.mounted_ms,
            "processToMountedMs": ready,
            "firstLsOfRootMs": first_ls,
            "memoryMiB": daemon.memory().0,
        }),
    );

    // Listing a folder of 100 files, never listed before.
    let mut listings = Vec::new();
    for p in 0..20 {
        let folder = daemon.path(&format!("/Engineering/project-{p:02}/folder-3"));
        let started = Instant::now();
        assert_eq!(names(&folder).len(), FILES);
        listings.push(ms(started));
    }

    // First reads of small files, their folder listed first; then the same, cached.
    let sample: Vec<&String> = small.iter().step_by(small.len() / 200).take(200).collect();
    for path in &sample {
        let folder = path.rsplit_once('/').unwrap().0;
        names(&daemon.path(folder));
    }
    let mut first = Vec::new();
    for (i, path) in sample.iter().enumerate() {
        let started = Instant::now();
        let bytes = std::fs::read(daemon.path(path)).unwrap();
        first.push(ms(started));
        let index = small.iter().position(|p| p == *path).unwrap();
        assert_eq!(bytes.len(), small_size(index), "{i}");
    }
    let mut cached = Vec::new();
    for path in &sample {
        let started = Instant::now();
        std::fs::read(daemon.path(path)).unwrap();
        cached.push(ms(started));
    }
    // 64 KiB at a random offset in each big file: one chunk; then again.
    let mut big_first = Vec::new();
    let mut big_cached = Vec::new();
    for (i, path) in big.iter().enumerate() {
        let file = std::fs::File::open(daemon.path(path)).unwrap();
        let offset = ((i * 37 + 11) % 100) as u64 * (BIG_BYTES as u64 / 100);
        let mut buf = vec![0u8; 64 * 1024];
        let started = Instant::now();
        file.read_exact_at(&mut buf, offset).unwrap();
        big_first.push(ms(started));
        let started = Instant::now();
        file.read_exact_at(&mut buf, offset).unwrap();
        big_cached.push(ms(started));
    }
    let status = daemon.call(json!({ "op": "status" })).await;
    // A whole big file, cold: throughput.
    let started = Instant::now();
    let mut whole = Vec::new();
    std::fs::File::open(daemon.path(&big[1]))
        .unwrap()
        .read_to_end(&mut whole)
        .unwrap();
    let cold_mb_s = BIG_BYTES as f64 / 1e6 / started.elapsed().as_secs_f64();
    assert_eq!(whole, noise(BIG_BYTES, 1_001));
    let started = Instant::now();
    std::fs::File::open(daemon.path(&big[1]))
        .unwrap()
        .read_to_end(&mut whole)
        .unwrap();
    let warm_mb_s = BIG_BYTES as f64 / 1e6 / started.elapsed().as_secs_f64();
    let after_reads = daemon.memory();

    // Every folder listed and every entry stat'ed (`find`).
    let started = Instant::now();
    let mut entries = 0usize;
    let mut stack = vec![daemon.mountpoint.clone()];
    while let Some(folder) = stack.pop() {
        for entry in std::fs::read_dir(&folder).unwrap() {
            let entry = entry.unwrap();
            entries += 1;
            if entry.metadata().unwrap().is_dir() {
                stack.push(entry.path());
            }
        }
    }
    let walk_ms = ms(started);
    let after_walk = daemon.memory();
    let status_after_walk = daemon.call(json!({ "op": "status" })).await;
    report.insert(
        "reads".into(),
        json!({
            "listFolderOf100FirstMs": { "p50": percentile(&mut listings.clone(), 0.5), "p95": percentile(&mut listings, 0.95) },
            "smallFileFirstReadMs": { "p50": percentile(&mut first.clone(), 0.5), "p95": percentile(&mut first, 0.95), "samples": sample.len() },
            "smallFileCachedReadMs": { "p50": percentile(&mut cached.clone(), 0.5), "p95": percentile(&mut cached, 0.95) },
            "bigFile64KiBFirstReadMs": { "p50": percentile(&mut big_first.clone(), 0.5), "p95": percentile(&mut big_first, 0.95), "samples": big.len() },
            "bigFile64KiBCachedReadMs": { "p50": percentile(&mut big_cached.clone(), 0.5), "p95": percentile(&mut big_cached, 0.95) },
            "bigFileSequentialColdMBps": cold_mb_s,
            "bigFileSequentialWarmMBps": warm_mb_s,
            "statusAfterReads": status,
            "memoryAfterReadsMiB": after_reads.0,
        }),
    );
    report.insert(
        "walk".into(),
        json!({
            "entries": entries,
            "ms": walk_ms,
            "memoryMiB": after_walk.0,
            "peakMemoryMiB": after_walk.1,
            "status": status_after_walk,
        }),
    );
    daemon.unmount().await;

    // A new mount on the same cache folder: small files come from the cache by content hash.
    let again = Daemon::start(
        &args("cache"),
        &env,
        &dir.join("mnt2"),
        &dir.join("c2.sock"),
    );
    for path in &sample {
        names(&again.path(path.rsplit_once('/').unwrap().0));
    }
    let mut remount = Vec::new();
    for path in &sample {
        let started = Instant::now();
        std::fs::read(again.path(path)).unwrap();
        remount.push(ms(started));
    }
    let status = again.call(json!({ "op": "status" })).await;
    report.insert(
        "remount".into(),
        json!({
            "daemonMs": again.mounted_ms,
            "smallFileReadFromDiskCacheMs": { "p50": percentile(&mut remount.clone(), 0.5), "p95": percentile(&mut remount, 0.95) },
            "status": status,
        }),
    );
    again.unmount().await;
    let report = Value::Object(report);
    println!("{}", serde_json::to_string_pretty(&report).unwrap());
    std::fs::write(
        PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("otterflo-fuse-bench-report.json"),
        serde_json::to_string_pretty(&report).unwrap(),
    )
    .unwrap();
    let _ = std::fs::remove_dir_all(dir);
}
