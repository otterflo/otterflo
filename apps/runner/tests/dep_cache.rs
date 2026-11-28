//! Dependency caches with real sandboxes (contracts/agent-runs.md, "Dependency caches"). Opt in:
//!
//! ```sh
//! OTTERFLO_RUNNER_DOCKER=1 cargo test -p otterflo-runner --test dep_cache -- --nocapture --test-threads=1
//! OTTERFLO_RUNNER_E2B=1 cargo test -p otterflo-runner --test dep_cache -- --nocapture --test-threads=1
//! ```
//!
//! - **Docker:** a small Node repo in the OpenCode sandbox image (`make sandbox-image`), whose
//!   install reaches npm's registry through the egress network, and a small Rust repo in the Rust
//!   dev image (`otterflo-rust-dev:local`, which `make up` builds; the agent images have no
//!   Cargo), with no network. Each makes a first run without a cache (it installs and queues a
//!   build), waits for the build, and makes a second run that starts from the cache and installs
//!   nothing. Containers are named otterflo-runner-test-*; the caches' volumes are removed.
//! - **E2B:** builds one cache template from the small Node repo on the E2B team of
//!   `E2B_API_KEY` (from the environment or apps/runner/.env, never printed), starts a sandbox
//!   from it, then deletes the template and every sandbox it made. It needs the OpenCode
//!   template (`otterflo-runner e2b-templates --build opencode`) and costs a little E2B time.
//!
//! `DEP_CACHE_MEDIUM=1` adds a heavier Node repo (TypeScript, date-fns and zod) for more telling
//! numbers. Each test prints `DEPCACHE` lines: how long a sandbox took to be ready, with and
//! without the cache.

use async_trait::async_trait;
use otterflo_runner::dep_cache::{
    self, CacheBackend, CacheKind, CacheSettings, CacheState, CacheStore, DepCaches, DockerCaches,
    E2bCaches, MemoryCacheStore, Plan, PlanInput,
};
use otterflo_runner::docker::{
    BollardEngine, Disk, DockerProvider, ProviderOptions, docker_address,
};
use otterflo_runner::e2b::{E2bProvider, E2bSettings, default_templates};
use otterflo_runner::harness::{
    ApprovalDecision, ApprovalRequest, Callbacks, HarnessEvent, StepStatus,
};
use otterflo_runner::sandbox::{
    CreateOptions, ExecOptions, Sandbox, SandboxFile, SandboxNetwork, SandboxProvider, command,
};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio_util::sync::CancellationToken;

const NODE_IMAGE: &str = "otterflo-sandbox:opencode-2.3.2";
const RUST_IMAGE: &str = "otterflo-rust-dev:local";
const OWNER: &str = "dep-cache-test";

const NODE_PACKAGE: &str = r#"{
  "name": "acme-hello",
  "version": "1.0.0",
  "private": true,
  "dependencies": {
    "is-number": "7.0.0"
  }
}
"#;

const NODE_LOCK: &str = r#"{
  "name": "acme-hello",
  "version": "1.0.0",
  "lockfileVersion": 3,
  "requires": true,
  "packages": {
    "": {
      "name": "acme-hello",
      "version": "1.0.0",
      "dependencies": {
        "is-number": "7.0.0"
      }
    },
    "node_modules/is-number": {
      "version": "7.0.0",
      "resolved": "https://registry.npmjs.org/is-number/-/is-number-7.0.0.tgz",
      "integrity": "sha512-41Cifkg6e8TylSpdtTpeLVMqvSBEVzTttHvERD741+pnZ8ANv0004MRL43QKPDlK9cGvNp6NZWZUBlbGXYxxng==",
      "license": "MIT",
      "engines": {
        "node": ">=0.12.0"
      }
    }
  }
}
"#;

const MEDIUM_PACKAGE: &str = r#"{
  "name": "acme-web",
  "version": "1.0.0",
  "private": true,
  "dependencies": {
    "date-fns": "3.6.0",
    "typescript": "5.6.3",
    "zod": "3.23.8"
  }
}
"#;

const MEDIUM_LOCK: &str = r#"{
  "name": "acme-web",
  "version": "1.0.0",
  "lockfileVersion": 3,
  "requires": true,
  "packages": {
    "": {
      "name": "acme-web",
      "version": "1.0.0",
      "dependencies": {
        "date-fns": "3.6.0",
        "typescript": "5.6.3",
        "zod": "3.23.8"
      }
    },
    "node_modules/date-fns": {
      "version": "3.6.0",
      "resolved": "https://registry.npmjs.org/date-fns/-/date-fns-3.6.0.tgz",
      "integrity": "sha512-fRHTG8g/Gif+kSh50gaGEdToemgfj74aRX3swtiouboip5JDLAyDE9F11nHMIcvOaXeOC6D7SpNhi7uFyB7Uww==",
      "license": "MIT",
      "funding": {
        "type": "github",
        "url": "https://github.com/sponsors/kossnocorp"
      }
    },
    "node_modules/typescript": {
      "version": "5.6.3",
      "resolved": "https://registry.npmjs.org/typescript/-/typescript-5.6.3.tgz",
      "integrity": "sha512-hjcS1mhfuyi4WW8IWtjP7brDrG2cuDZukyrYrSauoXGNgx0S7zceP07adYkJycEr56BOUTNPzbInooiN3fn1qw==",
      "license": "Apache-2.0",
      "bin": {
        "tsc": "bin/tsc",
        "tsserver": "bin/tsserver"
      },
      "engines": {
        "node": ">=14.17"
      }
    },
    "node_modules/zod": {
      "version": "3.23.8",
      "resolved": "https://registry.npmjs.org/zod/-/zod-3.23.8.tgz",
      "integrity": "sha512-XBx9AXhXktjUqnepgTiE5flcKIYWi/rme0Eaj+5Y0lftuGBq+jyRu/md4WnuxqgP1ubdpNCsYEYPxrzVHD8d6g==",
      "license": "MIT",
      "funding": {
        "url": "https://github.com/sponsors/colinhacks"
      }
    }
  }
}
"#;

/// A web app's dependencies, heavier still. Its lockfile is resolved when the test runs
/// (`large_lock`), from versions at least 30 days old.
const LARGE_PACKAGE: &str = r#"{
  "name": "acme-site",
  "version": "1.0.0",
  "private": true,
  "dependencies": {
    "date-fns": "3.6.0",
    "next": "15.0.3",
    "react": "18.3.1",
    "react-dom": "18.3.1",
    "zod": "3.23.8"
  },
  "devDependencies": {
    "@types/node": "22.9.0",
    "@types/react": "18.3.12",
    "eslint": "9.14.0",
    "tailwindcss": "3.4.14",
    "typescript": "5.6.3"
  }
}
"#;

const RUST_MANIFEST: &str = r#"[package]
name = "acme-hello"
version = "0.1.0"
edition = "2024"

[dependencies]
"#;

const RUST_LOCK: &str = r#"# This file is automatically @generated by Cargo.
# It is not intended for manual editing.
version = 4

[[package]]
name = "acme-hello"
version = "0.1.0"
"#;

const RUST_MAIN: &str = r#"fn main() {
    let greeting = ["Hello", "from", "Acme"].join(" ");
    println!("{greeting}");
}
"#;

fn docker_enabled() -> bool {
    std::env::var("OTTERFLO_RUNNER_DOCKER").as_deref() == Ok("1")
}

fn medium() -> bool {
    std::env::var("DEP_CACHE_MEDIUM").as_deref() == Ok("1")
}

fn large() -> bool {
    std::env::var("DEP_CACHE_LARGE").as_deref() == Ok("1")
}

/// `LARGE_PACKAGE`'s lockfile, resolved now in a sandbox with egress, from versions published
/// at least 30 days ago (npm's `--before`).
async fn large_lock(provider: &dyn SandboxProvider, image: &str) -> String {
    let sandbox = provider
        .create(options(image, SandboxNetwork::Egress))
        .await
        .unwrap();
    sandbox
        .write_files(vec![SandboxFile::new(
            "/workspace/gen/package.json",
            LARGE_PACKAGE,
        )])
        .await
        .unwrap();
    let before = (chrono::Utc::now() - chrono::Duration::days(30))
        .format("%Y-%m-%d")
        .to_string();
    let script = format!(
        "npm install --package-lock-only --no-audit --no-fund --before={before} >/tmp/lock.log 2>&1 || {{ tail -n 5 /tmp/lock.log; exit 1; }}"
    );
    let done = sandbox
        .exec(
            &command(&["sh", "-c", &script]),
            ExecOptions {
                cwd: Some("/workspace/gen".into()),
                timeout: Some(Duration::from_secs(300)),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let lock = sandbox
        .read_file("/workspace/gen/package-lock.json", 16 << 20)
        .await;
    let _ = sandbox.stop().await;
    assert_eq!(done.exit_code, 0, "{}", done.stdout_text());
    String::from_utf8(lock.unwrap()).unwrap()
}

fn report(line: impl AsRef<str>) {
    eprintln!("DEPCACHE {}", line.as_ref());
}

/// A temporary folder, removed when dropped.
struct TempDir(PathBuf);

impl TempDir {
    fn new(label: &str) -> TempDir {
        let path =
            std::env::temp_dir().join(format!("otterflo-deps-{label}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&path).unwrap();
        TempDir(path)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn git(dir: &Path, args: &[&str]) -> Vec<u8> {
    let out = std::process::Command::new("git")
        .args(args)
        .current_dir(dir)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("HOME", dir)
        .env("GIT_AUTHOR_NAME", "Alex Morgan")
        .env("GIT_AUTHOR_EMAIL", "alex@acme.example")
        .env("GIT_COMMITTER_NAME", "Alex Morgan")
        .env("GIT_COMMITTER_EMAIL", "alex@acme.example")
        .output()
        .expect("git runs");
    assert!(
        out.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    out.stdout
}

/// A bare repo standing in for the runner's mirror of acme/app, with `files` on `main`.
fn mirror(dir: &Path, files: &[(&str, &str)]) -> PathBuf {
    let seed = dir.join("seed");
    for (path, content) in files {
        let path = seed.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, content).unwrap();
    }
    git(&seed, &["init", "-q", "-b", "main"]);
    git(&seed, &["add", "-A"]);
    git(&seed, &["commit", "-q", "-m", "First"]);
    git(dir, &["clone", "-q", "--mirror", "seed", "mirror.git"]);
    dir.join("mirror.git")
}

#[derive(Default)]
struct Recorder {
    events: Mutex<Vec<HarnessEvent>>,
}

#[async_trait]
impl Callbacks for Recorder {
    fn event(&self, event: HarnessEvent) {
        self.events.lock().unwrap().push(event);
    }

    async fn request_approval(&self, _request: ApprovalRequest) -> Option<ApprovalDecision> {
        None
    }
}

impl Recorder {
    fn summary(&self) -> (StepStatus, String) {
        self.events
            .lock()
            .unwrap()
            .iter()
            .find_map(|event| match event {
                HarnessEvent::StepFinished {
                    status, summary, ..
                } => Some((*status, summary.clone())),
                _ => None,
            })
            .expect("a finished step")
    }
}

/// The run's checkout, as `git_worktree::check_out` leaves it: the repo at the checkout's path,
/// with its `.git`.
async fn check_out(sandbox: &dyn Sandbox, mirror: &Path, dir: &str) {
    let archive = git(mirror, &["archive", "--format=tar", "main"]);
    sandbox
        .write_files(vec![SandboxFile::new("/tmp/checkout.tar", archive)])
        .await
        .unwrap();
    let script = "set -e; mkdir -p \"$1\"; tar -x -f /tmp/checkout.tar -C \"$1\"; rm -f /tmp/checkout.tar; cd \"$1\"; git init -q; mkdir -p .git/info";
    let done = sandbox
        .exec(
            &command(&["sh", "-c", script, "checkout", dir]),
            ExecOptions {
                cwd: Some("/".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(done.exit_code, 0, "{}", done.stderr);
}

async fn sh(sandbox: &dyn Sandbox, script: &str) -> (i64, String) {
    let done = sandbox
        .exec(
            &command(&["sh", "-c", script]),
            ExecOptions {
                cwd: Some("/workspace/app".into()),
                timeout: Some(Duration::from_secs(300)),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    (
        done.exit_code,
        format!("{}{}", done.stdout_text(), done.stderr),
    )
}

fn plan_input<'a>(
    dir: &'a Path,
    mirror: &'a Path,
    image: &'a str,
    network: SandboxNetwork,
    provider: &'a str,
) -> PlanInput<'a> {
    PlanInput {
        workspace_id: "ws-dep-cache-test",
        repo: "acme/app",
        base_branch: "main",
        branch: "otterflo/DEV-1-fix",
        dir: "/workspace/app",
        workdir: "/workspace",
        image,
        network,
        registries: false,
        mirror,
        home: dir,
        provider,
    }
}

/// One run's time to ready: its sandbox made, the repo checked out, its dependencies there.
struct Ready {
    sandbox: Arc<dyn Sandbox>,
    create: Duration,
    checkout: Duration,
    total: Duration,
    status: StepStatus,
    summary: String,
}

async fn run_once(
    caches: &Arc<DepCaches>,
    provider: &dyn SandboxProvider,
    plan: &Plan,
    mirror: &Path,
    options: CreateOptions,
) -> Ready {
    let run = format!("run-{}", uuid::Uuid::new_v4());
    let events = Arc::new(Recorder::default());
    caches
        .open_run(&run, vec![plan.clone()], events.clone(), true)
        .await;
    let started = Instant::now();
    let sandbox = dep_cache::create(provider, &run, options).await.unwrap();
    let create = started.elapsed();
    check_out(sandbox.as_ref(), mirror, &plan.dir).await;
    let checkout = started.elapsed() - create;
    dep_cache::prepare(sandbox.as_ref(), &run, &CancellationToken::new()).await;
    let total = started.elapsed();
    dep_cache::forget(&run);
    let (status, summary) = events.summary();
    Ready {
        sandbox,
        create,
        checkout,
        total,
        status,
        summary,
    }
}

fn ms(duration: Duration) -> u128 {
    duration.as_millis()
}

fn engine() -> Arc<BollardEngine> {
    Arc::new(
        BollardEngine::connect(&docker_address(
            std::env::var("DOCKER_HOST").ok().as_deref(),
        ))
        .expect("Docker"),
    )
}

fn docker_provider(
    engine: &Arc<BollardEngine>,
    command: Option<Vec<String>>,
    disk: Disk,
) -> Arc<DockerProvider> {
    Arc::new(DockerProvider::new(
        engine.clone(),
        ProviderOptions {
            command,
            init: true,
            name_prefix: "otterflo-runner-test-".into(),
            egress_network: "otterflo-runner-test-egress".into(),
            disk: Some(disk),
            ..Default::default()
        },
    ))
}

fn labels() -> BTreeMap<String, String> {
    BTreeMap::from([("dev.otterflo.runner".to_string(), OWNER.to_string())])
}

fn options(image: &str, network: SandboxNetwork) -> CreateOptions {
    CreateOptions {
        image: image.into(),
        network: Some(network),
        workdir: Some("/workspace".into()),
        labels: labels(),
        ..Default::default()
    }
}

/// A first run that installs, the build it queues, and a second run from the cache.
async fn docker_case(
    name: &str,
    provider: Arc<DockerProvider>,
    image: &str,
    network: SandboxNetwork,
    files: &[(&str, &str)],
    check: &str,
    expected: &str,
) {
    let dir = TempDir::new(name);
    let mirror = mirror(&dir.0, files);
    let backend: Arc<dyn CacheBackend> = Arc::new(DockerCaches {
        provider: provider.clone(),
    });
    let store = Arc::new(MemoryCacheStore::default());
    let caches = Arc::new(DepCaches::new(
        backend.clone(),
        store.clone(),
        CacheSettings::defaults(CacheKind::Docker),
        OWNER,
    ));
    let plan = dep_cache::plan(&plan_input(&dir.0, &mirror, image, network, "docker"))
        .await
        .unwrap()
        .expect("a plan");

    let first = run_once(
        &caches,
        provider.as_ref(),
        &plan,
        &mirror,
        options(image, network),
    )
    .await;
    assert_eq!(first.status, StepStatus::Ok, "{}", first.summary);
    assert!(
        first.summary.starts_with("Installed in "),
        "{}",
        first.summary
    );
    let (code, said) = sh(first.sandbox.as_ref(), check).await;
    assert_eq!((code, said.trim()), (0, expected), "after the install");
    first.sandbox.stop().await.unwrap();

    let building = Instant::now();
    caches.wait_builds().await;
    let built = store.get(&plan.id).await.unwrap().expect("a record");
    assert_eq!(built.state, CacheState::Ready, "{:?}", built.error);
    let build_wait = building.elapsed();

    let second = run_once(
        &caches,
        provider.as_ref(),
        &plan,
        &mirror,
        options(image, network),
    )
    .await;
    assert_eq!(second.status, StepStatus::Ok, "{}", second.summary);
    assert!(
        second
            .summary
            .starts_with("Restored from the dependency cache in "),
        "{}",
        second.summary
    );
    let (code, said) = sh(second.sandbox.as_ref(), check).await;
    assert_eq!((code, said.trim()), (0, expected), "from the cache");
    // The checkout's commit would never hold them.
    let (_, status) = sh(
        second.sandbox.as_ref(),
        "git status --porcelain --ignored=no",
    )
    .await;
    assert!(
        !status.contains("node_modules") && !status.contains("target"),
        "{status}"
    );
    second.sandbox.stop().await.unwrap();

    report(format!(
        "docker {name}: without cache {} ms (create {} ms, checkout {} ms, install {} ms); with cache {} ms (create {} ms, checkout {} ms, restore and check {} ms); build {} ms ({} KiB), ready {} ms after the first run",
        ms(first.total),
        ms(first.create),
        ms(first.checkout),
        ms(first.total - first.create - first.checkout),
        ms(second.total),
        ms(second.create),
        ms(second.checkout),
        ms(second.total - second.create - second.checkout),
        built.build_ms.unwrap_or(0),
        built.size_bytes.unwrap_or(0) / 1024,
        ms(build_wait),
    ));
    caches.discard(&built).await;
    assert!(store.get(&plan.id).await.unwrap().is_none());
}

#[tokio::test]
async fn docker_a_node_repos_second_run_starts_from_the_cache_without_installing() {
    if !docker_enabled() {
        return;
    }
    let engine = engine();
    if !otterflo_runner::docker::Engine::image_exists(engine.as_ref(), NODE_IMAGE)
        .await
        .unwrap_or(false)
    {
        eprintln!("Skipped: build {NODE_IMAGE} first (make sandbox-image)");
        return;
    }
    let provider = docker_provider(&engine, None, Disk::default());
    docker_case(
        "node",
        provider.clone(),
        NODE_IMAGE,
        SandboxNetwork::Egress,
        &[
            ("package.json", NODE_PACKAGE),
            ("package-lock.json", NODE_LOCK),
            ("index.js", "console.log(require('is-number')(5));\n"),
        ],
        "node index.js",
        "true",
    )
    .await;
    if medium() {
        docker_case(
            "node-medium",
            provider.clone(),
            NODE_IMAGE,
            SandboxNetwork::Egress,
            &[
                ("package.json", MEDIUM_PACKAGE),
                ("package-lock.json", MEDIUM_LOCK),
            ],
            "node -e \"console.log(require('zod').z.string().parse('ok'), require('typescript').version)\"",
            "ok 5.6.3",
        )
        .await;
    }
    if large() {
        let lock = large_lock(provider.as_ref(), NODE_IMAGE).await;
        docker_case(
            "node-large",
            provider,
            NODE_IMAGE,
            SandboxNetwork::Egress,
            &[
                ("package.json", LARGE_PACKAGE),
                ("package-lock.json", &lock),
            ],
            "node -e \"console.log(require('next/package.json').version)\"",
            "15.0.3",
        )
        .await;
    }
}

#[tokio::test]
async fn docker_a_rust_repos_second_run_starts_from_the_cache_without_building() {
    if !docker_enabled() {
        return;
    }
    let engine = engine();
    if !otterflo_runner::docker::Engine::image_exists(engine.as_ref(), RUST_IMAGE)
        .await
        .unwrap_or(false)
    {
        eprintln!("Skipped: build {RUST_IMAGE} first (make up)");
        return;
    }
    // The Rust dev image runs as root, whose home is /root.
    let provider = docker_provider(
        &engine,
        Some(command(&["sleep", "86400"])),
        Disk {
            uid: 0,
            gid: 0,
            home: Some(("/root".into(), 512)),
            ..Disk::default()
        },
    );
    docker_case(
        "rust",
        provider,
        RUST_IMAGE,
        SandboxNetwork::None,
        &[
            ("Cargo.toml", RUST_MANIFEST),
            ("Cargo.lock", RUST_LOCK),
            ("src/main.rs", RUST_MAIN),
        ],
        "./target/debug/acme-hello",
        "Hello from Acme",
    )
    .await;
}

// --- E2B ---------------------------------------------------------------------------------------

/// The key, when the E2B test is asked for and the key is there. Never printed.
fn e2b_key() -> Option<String> {
    if std::env::var("OTTERFLO_RUNNER_E2B").as_deref() != Ok("1") {
        return None;
    }
    // As the runner's debug builds do: variables already set win.
    let _ = dotenvy::from_path(concat!(env!("CARGO_MANIFEST_DIR"), "/.env"));
    match std::env::var("E2B_API_KEY") {
        Ok(key) if !key.trim().is_empty() => Some(key.trim().to_string()),
        _ => {
            eprintln!("DEPCACHE blocked: E2B_API_KEY is not set (apps/runner/.env)");
            None
        }
    }
}

#[tokio::test]
async fn e2b_builds_a_cache_template_and_starts_a_sandbox_from_it() {
    let Some(key) = e2b_key() else { return };
    let mut settings = E2bSettings::new(&key);
    if let Ok(url) = std::env::var("E2B_API_URL")
        && !url.trim().is_empty()
    {
        settings.api_url = url.trim().trim_end_matches('/').to_string();
    }
    settings.timeout_seconds = 600;
    let provider = Arc::new(E2bProvider::new(settings).unwrap());
    let template = default_templates()
        .get("opencode")
        .cloned()
        .expect("the OpenCode template");
    if !provider.has_template(&template).await.unwrap_or(false) {
        eprintln!(
            "DEPCACHE blocked: the template {template} isn't on this E2B team (otterflo-runner e2b-templates --build opencode)"
        );
        return;
    }
    // Whatever an earlier run of this test left.
    let _ = provider.remove_where(&labels()).await;

    let dir = TempDir::new("e2b");
    let lock = if large() {
        large_lock(provider.as_ref(), &template).await
    } else {
        String::new()
    };
    let mut files = vec![
        ("package.json", NODE_PACKAGE),
        ("package-lock.json", NODE_LOCK),
        ("index.js", "console.log(require('is-number')(5));\n"),
    ];
    if medium() {
        files = vec![
            ("package.json", MEDIUM_PACKAGE),
            ("package-lock.json", MEDIUM_LOCK),
            (
                "index.js",
                "console.log(require('zod').z.string().parse('true'));\n",
            ),
        ];
    }
    if large() {
        files = vec![
            ("package.json", LARGE_PACKAGE),
            ("package-lock.json", &lock),
            (
                "index.js",
                "console.log(require('next/package.json').version === '15.0.3');\n",
            ),
        ];
    }
    let mirror = mirror(&dir.0, &files);
    // As the runner takes them, from the disk only; `DEP_CACHE_E2B_MEMORY=1` keeps the memory
    // too, to compare.
    let memory = std::env::var("DEP_CACHE_E2B_MEMORY").as_deref() == Ok("1");
    let backend: Arc<dyn CacheBackend> = Arc::new(E2bCaches::new(provider.clone(), memory));
    let store = Arc::new(MemoryCacheStore::default());
    let caches = Arc::new(DepCaches::new(
        backend,
        store.clone(),
        CacheSettings::defaults(CacheKind::E2b),
        OWNER,
    ));
    let plan = dep_cache::plan(&plan_input(
        &dir.0,
        &mirror,
        &template,
        SandboxNetwork::Egress,
        "e2b",
    ))
    .await
    .unwrap()
    .expect("a plan");

    let task = {
        let (caches, provider, store) = (caches.clone(), provider.clone(), store.clone());
        let (plan, mirror, template) = (plan.clone(), mirror.clone(), template.clone());
        tokio::spawn(async move {
            let first = run_once(
                &caches,
                provider.as_ref(),
                &plan,
                &mirror,
                options(&template, SandboxNetwork::Egress),
            )
            .await;
            assert!(
                first.summary.starts_with("Installed in "),
                "{}",
                first.summary
            );
            first.sandbox.stop().await.unwrap();
            // The build the first run queued, waited for.
            caches.wait_builds().await;
            let built = store.get(&plan.id).await.unwrap().expect("a record");
            assert_eq!(built.state, CacheState::Ready, "{:?}", built.error);
            let second = run_once(
                &caches,
                provider.as_ref(),
                &plan,
                &mirror,
                options(&template, SandboxNetwork::Egress),
            )
            .await;
            let (code, said) = sh(second.sandbox.as_ref(), "node index.js").await;
            let restored = second.summary.clone();
            second.sandbox.stop().await.unwrap();
            assert!(
                restored.starts_with("Restored from the dependency cache in "),
                "{restored}"
            );
            assert_eq!((code, said.trim()), (0, "true"));
            // Another run from the same snapshot: E2B has it ready by now.
            let third = run_once(
                &caches,
                provider.as_ref(),
                &plan,
                &mirror,
                options(&template, SandboxNetwork::Egress),
            )
            .await;
            third.sandbox.stop().await.unwrap();
            assert!(
                third
                    .summary
                    .starts_with("Restored from the dependency cache in ")
            );
            report(format!(
                "e2b node{}{}: without cache {} ms (create {} ms, checkout {} ms, install {} ms); with cache {} ms (create from the snapshot {} ms, checkout {} ms, check {} ms), and {} ms the next time (create {} ms); build {} ms ({} KiB), snapshot {}",
                if large() {
                    "-large"
                } else if medium() {
                    "-medium"
                } else {
                    ""
                },
                if memory {
                    " (snapshot with memory)"
                } else {
                    ""
                },
                ms(first.total),
                ms(first.create),
                ms(first.checkout),
                ms(first.total - first.create - first.checkout),
                ms(second.total),
                ms(second.create),
                ms(second.checkout),
                ms(second.total - second.create - second.checkout),
                ms(third.total),
                ms(third.create),
                built.build_ms.unwrap_or(0),
                built.size_bytes.unwrap_or(0) / 1024,
                built.name
            ));
            built
        })
    };
    let outcome = tokio::time::timeout(Duration::from_secs(1200), task).await;
    // Clean up whatever happened: the template, then every sandbox the test made.
    if let Ok(Some(record)) = store.get(&plan.id).await {
        caches.discard(&record).await;
    }
    let left = provider.remove_where(&labels()).await.unwrap_or(0);
    let built = match outcome {
        Ok(Ok(built)) => built,
        Ok(Err(failed)) => std::panic::resume_unwind(failed.into_panic()),
        Err(_) => panic!("the E2B test took too long"),
    };
    let gone = !provider.has_template(&built.name).await.unwrap_or(true);
    report(format!(
        "e2b cleanup: template deleted {gone}, {left} sandbox(es) left were removed"
    ));
    assert!(gone, "the cache's template is still there");
}
