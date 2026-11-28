//! The E2B spike (contracts/agent-runs.md, "E2B sandboxes"). Opt in:
//!
//! ```sh
//! OTTERFLO_RUNNER_E2B=1 cargo test -p otterflo-runner --test e2b_spike -- --nocapture --test-threads=1
//! ```
//!
//! It makes real sandboxes on the E2B team of `E2B_API_KEY`, read from the environment or from
//! apps/runner/.env as the runner's debug builds read it, so it costs a little E2B time. It never
//! prints the key. Every sandbox it makes carries `dev.otterflo.spike=1` and is removed when its
//! test ends (and when the next one starts). It needs the agents' templates
//! (`otterflo-runner e2b-templates --build opencode otterflo`), and builds its own small ones for
//! the pause test. `apps/runner/scripts/e2b-spike.sh` builds the templates, runs this file, and
//! then a full coding-agent run through temporary tunnels.
//!
//! Each test prints `SPIKE <point>: …` lines with what it measured.

use otterflo_runner::e2b::{E2bProvider, E2bSandbox, E2bSettings, PublicUrls, default_templates};
use otterflo_runner::e2b_templates::{Definition, NODE_IMAGE, Step, build, default_repo};
use otterflo_runner::sandbox::{
    CreateOptions, ExecOptions, ExecResult, Sandbox, SandboxFile, SandboxNetwork, command,
};
use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

const SPIKE_LABEL: &str = "dev.otterflo.spike";

/// The key, when the spike is asked for and the key is there. Never printed.
fn key() -> Option<String> {
    if std::env::var("OTTERFLO_RUNNER_E2B").as_deref() != Ok("1") {
        eprintln!("skip: the E2B spike runs with OTTERFLO_RUNNER_E2B=1");
        return None;
    }
    // As the runner's debug builds do: variables already set win.
    let _ = dotenvy::from_path(concat!(env!("CARGO_MANIFEST_DIR"), "/.env"));
    match std::env::var("E2B_API_KEY") {
        Ok(key) if !key.trim().is_empty() => Some(key.trim().to_string()),
        _ => {
            eprintln!("SPIKE blocked: E2B_API_KEY is not set (apps/runner/.env)");
            None
        }
    }
}

fn settings(key: &str) -> E2bSettings {
    let mut settings = E2bSettings::new(key);
    if let Ok(url) = std::env::var("E2B_API_URL")
        && !url.trim().is_empty()
    {
        settings.api_url = url.trim().trim_end_matches('/').to_string();
    }
    settings.timeout_seconds = 600;
    settings
}

fn labels() -> BTreeMap<String, String> {
    BTreeMap::from([(SPIKE_LABEL.to_string(), "1".to_string())])
}

fn spike(point: &str, line: impl AsRef<str>) {
    eprintln!("SPIKE {point}: {}", line.as_ref());
}

/// Removes every sandbox an earlier spike left.
async fn clean(provider: &E2bProvider) {
    match provider.remove_where(&labels()).await {
        Ok(0) => {}
        Ok(n) => eprintln!("removed {n} spike sandboxes"),
        Err(error) => eprintln!("could not list spike sandboxes: {}", error.message),
    }
}

fn template(harness: &str) -> String {
    default_templates()
        .get(harness)
        .cloned()
        .expect("a template for the harness")
}

fn options(template: &str, network: SandboxNetwork, workdir: &str) -> CreateOptions {
    CreateOptions {
        image: template.into(),
        network: Some(network),
        workdir: Some(workdir.into()),
        labels: labels(),
        ..Default::default()
    }
}

fn shell(script: &str) -> Vec<String> {
    command(&["sh", "-c", script])
}

fn long(seconds: u64) -> ExecOptions {
    ExecOptions {
        timeout: Some(Duration::from_secs(seconds)),
        ..Default::default()
    }
}

async fn sh(sandbox: &E2bSandbox, script: &str) -> ExecResult {
    sandbox.exec(&shell(script), long(120)).await.unwrap()
}

async fn root(sandbox: &E2bSandbox, script: &str, seconds: u64) -> ExecResult {
    sandbox
        .exec_as("root", &shell(script), long(seconds))
        .await
        .unwrap()
}

fn said(result: &ExecResult) -> String {
    let text = format!("{}{}", result.stdout_text(), result.stderr);
    text.trim()
        .chars()
        .rev()
        .take(400)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect()
}

fn ms(duration: Duration) -> u128 {
    duration.as_millis()
}

fn summary(mut times: Vec<u128>) -> String {
    if times.is_empty() {
        return "none".into();
    }
    times.sort();
    format!(
        "min {} ms, median {} ms, max {} ms (n={})",
        times[0],
        times[times.len() / 2],
        times[times.len() - 1],
        times.len()
    )
}

// --- 1. Create time from each template ---------------------------------------------------------

#[tokio::test]
async fn create_time_from_each_template() {
    let Some(key) = key() else { return };
    let provider = E2bProvider::new(settings(&key)).unwrap();
    clean(&provider).await;
    let mut harnesses: Vec<(String, String)> = default_templates().into_iter().collect();
    harnesses.sort();
    for (harness, template) in harnesses {
        if !provider.has_template(&template).await.unwrap_or(false) {
            spike(
                "1 create",
                format!("{template}: not built in this team, skipped"),
            );
            continue;
        }
        let workdir = if harness == "otterflo" {
            "/home/agent"
        } else {
            "/workspace"
        };
        let (mut made, mut first) = (Vec::new(), Vec::new());
        let mut facts = String::new();
        for round in 0..5 {
            let started = Instant::now();
            let sandbox = provider
                .create_sandbox(options(&template, SandboxNetwork::Egress, workdir))
                .await
                .unwrap();
            made.push(ms(started.elapsed()));
            let started = Instant::now();
            let ran = sandbox
                .exec(&command(&["true"]), ExecOptions::default())
                .await
                .unwrap();
            first.push(ms(started.elapsed()));
            assert_eq!(ran.exit_code, 0);
            if round == 0 {
                let agent = match harness.as_str() {
                    "opencode" => "opencode --version",
                    // Installed at sandbox start, not in the template (agent_install.rs).
                    "claude-code" => {
                        "command -v claude-agent-acp || echo no Claude Code in the template"
                    }
                    _ => "command -v otterflo-agent",
                };
                // What the agent's user can do as root: sudo, or E2B's own `user` (which has sudo).
                facts = said(&sh(&sandbox, &format!("id -un; pwd; {agent}; sudo -n true 2>&1 && echo agent has sudo || echo agent has no sudo; su user -c 'sudo -n id -un' </dev/null 2>&1 | tail -1; ls -ld /usr/local | cut -c1-10; echo writable under /usr/local: $(find /usr/local -perm -o+w ! -type l 2>/dev/null | wc -l)")).await)
                    .replace('\n', " | ");
            }
            sandbox.stop().await.unwrap();
        }
        spike(
            "1 create",
            format!(
                "{template}: made and ready {}; first command after {}; inside: {facts}",
                summary(made),
                summary(first)
            ),
        );
    }
    clean(&provider).await;
}

// --- 2. FUSE inside a sandbox ------------------------------------------------------------------

#[tokio::test]
async fn fuse_inside_a_sandbox() {
    let Some(key) = key() else { return };
    let provider = E2bProvider::new(settings(&key)).unwrap();
    clean(&provider).await;
    let template = template("opencode");
    let sandbox = provider
        .create_sandbox(options(&template, SandboxNetwork::Egress, "/workspace"))
        .await
        .unwrap();
    let facts = root(
        &sandbox,
        "uname -r; ls -l /dev/fuse 2>&1; grep -w fuse /proc/filesystems 2>&1; id",
        60,
    )
    .await;
    spike(
        "2 fuse",
        format!("kernel and device: {}", said(&facts).replace('\n', " | ")),
    );
    let installed = root(
        &sandbox,
        "export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get install -y -qq --no-install-recommends fuse3 rustup build-essential ca-certificates >/dev/null && HOME=/root rustup toolchain install 1.100.0 --profile minimal >/dev/null 2>&1 && HOME=/root rustup default 1.100.0 >/dev/null && stat -c '%a %U %n' \"$(command -v fusermount3)\"",
        900,
    )
    .await;
    spike(
        "2 fuse",
        format!(
            "fuse3 and Rust 1.100.0 installed: exit {} ({})",
            installed.exit_code,
            said(&installed)
        ),
    );
    assert_eq!(installed.exit_code, 0, "{}", said(&installed));
    // fuser's hello example (apps/runner/scripts/e2b-fuse-hello), built in the sandbox.
    let crate_dir = default_repo().join("apps/runner/scripts/e2b-fuse-hello");
    let files = ["Cargo.toml", "Cargo.lock", "src/main.rs"]
        .iter()
        .map(|name| {
            SandboxFile::new(
                format!("/tmp/fuse-hello/{name}"),
                std::fs::read(crate_dir.join(name)).unwrap(),
            )
        })
        .collect();
    sandbox.write_files(files).await.unwrap();
    let started = Instant::now();
    let built = root(
        &sandbox,
        "cd /tmp/fuse-hello && HOME=/root CARGO_TARGET_DIR=/root/fuse-hello-target rustup run 1.100.0 cargo build --release --locked -q 2>&1 && install -m 0755 /root/fuse-hello-target/release/e2b-fuse-hello /usr/local/bin/e2b-fuse-hello",
        900,
    )
    .await;
    spike(
        "2 fuse",
        format!(
            "hello built in {} s: exit {}",
            started.elapsed().as_secs(),
            built.exit_code
        ),
    );
    assert_eq!(built.exit_code, 0, "{}", said(&built));
    let wait_for = |dir: &str| {
        format!(
            "for i in $(seq 1 50); do mountpoint -q {dir} && exit 0; sleep 0.1; done; echo not mounted; cat /tmp/hello-*.log; exit 1"
        )
    };

    // a) Root mounts it with allow_other; the sandbox's own user reads it.
    let mounted = root(
        &sandbox,
        &format!(
            "mkdir -p /mnt/hello && setsid -f e2b-fuse-hello /mnt/hello --allow-other >/tmp/hello-root.log 2>&1; {}",
            wait_for("/mnt/hello")
        ),
        60,
    )
    .await;
    let read = sh(&sandbox, "id -un; cat /mnt/hello/hello.txt").await;
    let unmount = sh(&sandbox, "fusermount3 -u /mnt/hello 2>&1; echo exit $?").await;
    let root_ok = mounted.exit_code == 0 && read.stdout_text().contains("Hello World!");
    spike(
        "2 fuse",
        format!(
            "a) root mounts with allow_other, the agent user reads: {} (mount exit {}, read: {}; the agent unmounting it: {})",
            if root_ok { "WORKS" } else { "FAILS" },
            mounted.exit_code,
            said(&read).replace('\n', " | "),
            said(&unmount).replace('\n', " | ")
        ),
    );

    // b) A system user mounts it through fusermount3 (user_allow_other); the agent user reads it
    // and can't stop it.
    let setup = root(
        &sandbox,
        "useradd --system --no-create-home --shell /usr/sbin/nologin otterflo-view && (grep -q '^user_allow_other' /etc/fuse.conf || echo user_allow_other >> /etc/fuse.conf) && mkdir -p /mnt/view && chown otterflo-view: /mnt/view",
        60,
    )
    .await;
    assert_eq!(setup.exit_code, 0, "{}", said(&setup));
    let mounted = root(
        &sandbox,
        &format!(
            "setsid -f runuser -u otterflo-view -- e2b-fuse-hello /mnt/view --allow-other >/tmp/hello-view.log 2>&1; {}; grep ' /mnt/view ' /proc/mounts",
            wait_for("/mnt/view")
        ),
        60,
    )
    .await;
    let read = sh(&sandbox, "cat /mnt/view/hello.txt; ls -l /mnt/view").await;
    let stop = sh(
        &sandbox,
        "kill $(pgrep -u otterflo-view e2b-fuse-hello) 2>&1; echo kill exit $?; fusermount3 -u /mnt/view 2>&1; echo unmount exit $?",
    )
    .await;
    let write = sh(
        &sandbox,
        "echo x > /mnt/view/new.txt 2>&1; echo write exit $?",
    )
    .await;
    let view_ok = mounted.exit_code == 0 && read.stdout_text().contains("Hello World!");
    spike(
        "2 fuse",
        format!(
            "b) system user otterflo-view mounts through fusermount3, the agent user reads: {} (mount: {}; read: {}; the agent stopping it: {}; writing: {})",
            if view_ok { "WORKS" } else { "FAILS" },
            said(&mounted).replace('\n', " | "),
            said(&read).replace('\n', " | "),
            said(&stop).replace('\n', " | "),
            said(&write).replace('\n', " | ")
        ),
    );

    // c) For the record: the agent user mounting one of its own.
    let own = sh(
        &sandbox,
        "mkdir -p /tmp/mine && (setsid -f e2b-fuse-hello /tmp/mine >/tmp/hello-agent.log 2>&1); for i in $(seq 1 30); do mountpoint -q /tmp/mine && break; sleep 0.1; done; mountpoint /tmp/mine; cat /tmp/hello-agent.log",
    )
    .await;
    spike(
        "2 fuse",
        format!(
            "c) the agent user mounting its own: {}",
            said(&own).replace('\n', " | ")
        ),
    );

    // d) Does a mount live through a pause?
    let id = sandbox.id().to_string();
    sandbox.pause().await.unwrap();
    let again = provider.connect_sandbox(&id).await.unwrap();
    let after = sh(
        &again,
        "cat /mnt/view/hello.txt 2>&1; pgrep -u otterflo-view -c e2b-fuse-hello",
    )
    .await;
    spike(
        "2 fuse",
        format!(
            "d) after a pause and resume: {} ({})",
            if after.stdout_text().contains("Hello World!") {
                "the mount and its server are still there"
            } else {
                "the mount is gone"
            },
            said(&after).replace('\n', " | ")
        ),
    );
    spike(
        "2 fuse",
        format!(
            "verdict: {}",
            if root_ok && view_ok {
                "GO: FUSE works in an E2B sandbox, mounted by root or a system user and read by the agent user"
            } else if root_ok {
                "PARTIAL: root can mount, a system user can't"
            } else {
                "NO-GO: FUSE does not mount"
            }
        ),
    );
    again.stop().await.unwrap();
    clean(&provider).await;
}

// --- 3. Pause and resume at 2, 4 and 8 GB, with a realistic dev setup --------------------------

/// A plain Node 26 template with git and pnpm, at a memory size.
fn dev_template(gb: u32) -> Definition {
    Definition {
        harness: "spike",
        name: match gb {
            2 => "otterflo-spike-dev-2g",
            4 => "otterflo-spike-dev-4g",
            _ => "otterflo-spike-dev-8g",
        },
        version: "1",
        mirrors: "the E2B spike",
        from_image: NODE_IMAGE,
        steps: vec![
            Step::Run {
                command: "apt-get update && apt-get install -y --no-install-recommends ca-certificates git procps && rm -rf /var/lib/apt/lists/*".into(),
                user: Some("root"),
            },
            Step::Run {
                command: "npm install --global --allow-scripts=pnpm --no-fund --no-audit --no-update-notifier pnpm@12.22.0 && npm cache clean --force".into(),
                user: Some("root"),
            },
        ],
        cpu_count: 2,
        memory_mb: gb * 1024,
        ignore: Vec::new(),
        third_party: false,
    }
}

/// The repository's package manifests: enough for `pnpm install --frozen-lockfile`.
fn manifests() -> Vec<SandboxFile> {
    let repo = default_repo();
    let mut files = Vec::new();
    for name in ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"] {
        files.push(SandboxFile::new(
            name,
            std::fs::read(repo.join(name)).unwrap(),
        ));
    }
    for group in ["apps", "packages"] {
        for entry in std::fs::read_dir(repo.join(group)).unwrap().flatten() {
            let manifest = entry.path().join("package.json");
            if manifest.exists() {
                let relative = format!(
                    "{group}/{}/package.json",
                    entry.file_name().to_string_lossy()
                );
                files.push(SandboxFile::new(relative, std::fs::read(manifest).unwrap()));
            }
        }
    }
    files
}

#[tokio::test]
async fn pause_and_resume_at_2_4_and_8_gb() {
    let Some(key) = key() else { return };
    let settings = settings(&key);
    let provider = E2bProvider::new(settings.clone()).unwrap();
    clean(&provider).await;
    for gb in [2u32, 4, 8] {
        let definition = dev_template(gb);
        if !provider
            .has_template(&definition.reference())
            .await
            .unwrap_or(false)
        {
            let started = Instant::now();
            let mut log = |line: &str| eprintln!("{line}");
            match build(
                &settings,
                &definition,
                &default_repo(),
                None,
                Duration::from_secs(3),
                &mut log,
            )
            .await
            {
                Ok(_) => spike(
                    "3 pause",
                    format!(
                        "{}: built in {} s",
                        definition.reference(),
                        started.elapsed().as_secs()
                    ),
                ),
                Err(error) => {
                    spike(
                        "3 pause",
                        format!("{}: could not build: {error}", definition.reference()),
                    );
                    continue;
                }
            }
        }
        let sandbox = match provider
            .create_sandbox(options(
                &definition.reference(),
                SandboxNetwork::Egress,
                "/home/user/repo",
            ))
            .await
        {
            Ok(sandbox) => sandbox,
            Err(error) => {
                spike(
                    "3 pause",
                    format!("{gb} GB: could not make a sandbox: {}", error.message),
                );
                continue;
            }
        };
        sandbox.write_files(manifests()).await.unwrap();
        let started = Instant::now();
        let installed = sandbox
            .exec(&shell("pnpm install --frozen-lockfile --ignore-scripts --reporter=silent 2>&1 | tail -5; du -sh node_modules"), long(1200))
            .await
            .unwrap();
        let install_s = started.elapsed().as_secs();
        // A dev server's worth of memory: 40% of the sandbox in a live Node process, plus the
        // installed packages read into the page cache.
        let held_mb = gb * 1024 * 4 / 10;
        let holder = sh(
            &sandbox,
            &format!(
                "setsid -f node -e \"const c=require('crypto');const a=[];for(let i=0;i<{held_mb};i++){{const b=Buffer.allocUnsafe(1<<20);c.randomFillSync(b);a.push(b)}};require('fs').writeFileSync('/tmp/holder.pid',String(process.pid));let n=0;setInterval(()=>require('fs').writeFileSync('/tmp/tick',String(++n)),1000)\" >/tmp/holder.log 2>&1; for i in $(seq 1 180); do [ -s /tmp/tick ] && break; sleep 1; done; cat /tmp/holder.pid"
            ),
        )
        .await;
        let pid = holder.stdout_text().trim().to_string();
        let _ = sandbox
            .exec(&shell("find node_modules -type f -exec cat {} + > /dev/null 2>&1; free -m | sed -n 2p"), long(600))
            .await;
        let memory = sh(&sandbox, "free -m | sed -n 2p").await;
        spike(
            "3 pause",
            format!(
                "{gb} GB: pnpm install {install_s} s ({}); holder pid {pid} with {held_mb} MiB; memory: {}",
                said(&installed).replace('\n', " | "),
                said(&memory)
            ),
        );
        let id = sandbox.id().to_string();
        let mut current: Arc<E2bSandbox> = sandbox;
        for round in 1..=2 {
            let tick_before = sh(&current, "cat /tmp/tick").await.stdout_text();
            let started = Instant::now();
            let paused = current.pause().await;
            let pause_ms = ms(started.elapsed());
            if let Err(error) = paused {
                spike(
                    "3 pause",
                    format!(
                        "{gb} GB round {round}: pause failed after {pause_ms} ms: {}",
                        error.message
                    ),
                );
                break;
            }
            tokio::time::sleep(Duration::from_secs(5)).await;
            let started = Instant::now();
            let resumed = provider.connect_sandbox(&id).await;
            let resume_ms = ms(started.elapsed());
            let next = match resumed {
                Ok(next) => next,
                Err(error) => {
                    spike(
                        "3 pause",
                        format!(
                            "{gb} GB round {round}: resume failed after {resume_ms} ms: {}",
                            error.message
                        ),
                    );
                    break;
                }
            };
            let started = Instant::now();
            let alive = sh(
                &next,
                &format!("kill -0 {pid} && echo alive || echo gone; sleep 2; cat /tmp/tick"),
            )
            .await;
            let first_ms = ms(started.elapsed());
            spike(
                "3 pause",
                format!(
                    "{gb} GB round {round}: pause {pause_ms} ms, resume (connect and ready) {resume_ms} ms, first command {first_ms} ms; holder {} (tick {} before, {} after)",
                    alive.stdout_text().lines().next().unwrap_or("?"),
                    tick_before.trim(),
                    alive.stdout_text().lines().last().unwrap_or("?").trim()
                ),
            );
            current = next;
        }
        let _ = current.stop().await;
    }
    clean(&provider).await;
}

// --- 4. Limited to one or two hosts ------------------------------------------------------------

#[tokio::test]
async fn a_sandbox_limited_to_two_hosts() {
    let Some(key) = key() else { return };
    let mut settings = settings(&key);
    // Two hosts anyone may reach, standing in for the model proxy and the MCP gateway.
    settings.public = Some(PublicUrls {
        model_proxy: "https://example.com".into(),
        mcp: "https://example.net/mcp".into(),
        git_proxy: None,
        storage_proxy: None,
        registry_proxy: None,
    });
    let provider = E2bProvider::new(settings).unwrap();
    clean(&provider).await;
    let template = template("opencode");
    let sandbox = provider
        .create_sandbox(options(&template, SandboxNetwork::Internal, "/workspace"))
        .await
        .unwrap();
    let code = |url: &str, extra: &str| {
        format!(
            "curl -s -o /dev/null -w '%{{http_code}}' --max-time 10 {extra} {url} 2>/dev/null; echo \" exit $?\""
        )
    };
    let probe = async |label: &str, script: String| {
        let result = sh(&sandbox, &script).await;
        let text = said(&result).replace('\n', " | ");
        spike("4 network", format!("{label}: {text}"));
        text
    };
    let first = probe("allowed host example.com", code("https://example.com/", "")).await;
    let second = probe("allowed host example.net", code("https://example.net/", "")).await;
    let other = probe(
        "another host, example.org",
        code("https://example.org/", ""),
    )
    .await;
    let address = sh(&sandbox, "getent hosts example.com | cut -d' ' -f1")
        .await
        .stdout_text()
        .trim()
        .to_string();
    let sni = probe(
        "example.org named in TLS, sent to example.com's address",
        code(
            "https://example.org/",
            &format!("--resolve example.org:443:{address}"),
        ),
    )
    .await;
    let bare = probe("a bare IP address over TLS", code("https://1.1.1.1/", "-k")).await;
    let plain = probe(
        "plain HTTP to another host by address",
        code("http://1.1.1.1/", ""),
    )
    .await;
    let dns = probe(
        "DNS for other names",
        "getent hosts example.org || echo no answer".into(),
    )
    .await;
    let resolver = probe("the resolver file", "cat /etc/resolv.conf | wc -c".into()).await;
    let allowed_ok = first.starts_with("200") && second.starts_with("200");
    let blocked_ok = !other.starts_with("200")
        && !sni.starts_with("200")
        && !bare.starts_with("200")
        && !plain.starts_with("200")
        && dns.contains("no answer");
    spike(
        "4 network",
        format!(
            "verdict: {} (allowed hosts answer: {allowed_ok}; everything else blocked: {blocked_ok}; resolver: {resolver})",
            if allowed_ok && blocked_ok {
                "GO: a sandbox can be limited to two hosts"
            } else {
                "NO-GO: see above"
            }
        ),
    );
    sandbox.stop().await.unwrap();
    // The internet, for runs whose webfetch rule allows it; never a private address.
    let open = provider
        .create_sandbox(options(&template, SandboxNetwork::Egress, "/workspace"))
        .await
        .unwrap();
    let public = sh(&open, &code("https://example.org/", "")).await;
    let private = sh(&open, &code("http://10.0.0.1/", "")).await;
    spike(
        "4 network",
        format!(
            "egress: example.org {}; a private address {}",
            said(&public),
            said(&private)
        ),
    );
    open.stop().await.unwrap();
    clean(&provider).await;
}

// --- 5. A burst of creates, and how many run at once -------------------------------------------

#[tokio::test]
async fn a_burst_of_creates_and_how_many_run_at_once() {
    let Some(key) = key() else { return };
    let provider = Arc::new(E2bProvider::new(settings(&key)).unwrap());
    clean(&provider).await;
    let template = template("opencode");
    let started = Instant::now();
    let mut tasks = Vec::new();
    for i in 0..10u64 {
        let provider = provider.clone();
        let template = template.clone();
        tasks.push(tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(100 * i)).await;
            let begun = Instant::now();
            let made = provider
                .create_sandbox(options(&template, SandboxNetwork::Egress, "/workspace"))
                .await;
            (made, ms(begun.elapsed()))
        }));
    }
    let mut made = Vec::new();
    let mut times = Vec::new();
    let mut failures = Vec::new();
    for task in tasks {
        let (result, took) = task.await.unwrap();
        match result {
            Ok(sandbox) => {
                times.push(took);
                made.push(sandbox);
            }
            Err(error) => failures.push(format!("{} after {took} ms", error.message)),
        }
    }
    spike(
        "5 burst",
        format!(
            "10 creates started over 1 s: {} made in {} s, each {}; 429 answers waited out: {}; failed: {:?}",
            made.len(),
            started.elapsed().as_secs_f32(),
            summary(times),
            provider.rate_limited(),
            failures
        ),
    );
    // How many run at once: keep making them until E2B refuses, up to a cap.
    let cap: usize = std::env::var("E2B_SPIKE_MAX_CONCURRENT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(30);
    let mut refused = None;
    while made.len() < cap {
        match provider
            .create_sandbox(options(&template, SandboxNetwork::Egress, "/workspace"))
            .await
        {
            Ok(sandbox) => made.push(sandbox),
            Err(error) => {
                refused = Some(format!("{} ({:?})", error.message, error.status));
                break;
            }
        }
    }
    spike(
        "5 burst",
        match refused {
            Some(why) => format!("running at once: {} before E2B refused: {why}", made.len()),
            None => format!(
                "running at once: at least {} (the spike's cap, E2B_SPIKE_MAX_CONCURRENT)",
                made.len()
            ),
        },
    );
    for sandbox in made {
        let _ = sandbox.stop().await;
    }
    clean(&provider).await;
}

// --- 6. The runner's addresses through a tunnel, from an internal sandbox ----------------------

/// With `E2B_SPIKE_MODEL_PROXY_URL` and `E2B_SPIKE_MCP_URL` (the script's tunnels), an internal
/// sandbox reaches both, and both refuse it without a run's token. The full coding-agent run
/// through them is the script's (`SMOKE_SANDBOX=e2b`).
#[tokio::test]
async fn reaches_the_runner_through_the_tunnels() {
    let Some(key) = key() else { return };
    let (Ok(models), Ok(mcp)) = (
        std::env::var("E2B_SPIKE_MODEL_PROXY_URL"),
        std::env::var("E2B_SPIKE_MCP_URL"),
    ) else {
        eprintln!("skip: no tunnels (apps/runner/scripts/e2b-spike.sh sets them)");
        return;
    };
    let mut settings = settings(&key);
    settings.public = Some(PublicUrls {
        model_proxy: models.clone(),
        mcp: mcp.clone(),
        git_proxy: None,
        storage_proxy: None,
        registry_proxy: None,
    });
    let provider = E2bProvider::new(settings).unwrap();
    clean(&provider).await;
    let sandbox = provider
        .create_sandbox(options(
            &template("opencode"),
            SandboxNetwork::Internal,
            "/workspace",
        ))
        .await
        .unwrap();
    for (label, url) in [
        ("model proxy", format!("{models}/v1/models")),
        ("MCP gateway", mcp.clone()),
    ] {
        let answer = sh(
            &sandbox,
            &format!("curl -s -o /dev/null -w '%{{http_code}}' --max-time 15 -X POST {url}; echo \" exit $?\""),
        )
        .await;
        spike(
            "6 tunnel",
            format!(
                "{label} without a token, from an internal sandbox: {}",
                said(&answer)
            ),
        );
    }
    sandbox.stop().await.unwrap();
    clean(&provider).await;
}

// --- 7. Claude Code installed at sandbox start --------------------------------------------------

/// Claude Code at sandbox start (contracts/agent-runs.md, "Claude Code at sandbox start"): the
/// runner's own install (`agent_install::ensure`, as root, from sandbox/claude-code's lockfile) in
/// a sandbox from the OpenCode template, which has the same base steps as Claude Code's and no
/// Claude Code, on `egress` (straight to npm). It times the install, a session's next run (the
/// stamp), the adapter's start, and npm's install again with its cache warm, then removes it.
#[tokio::test]
async fn claude_code_installs_at_sandbox_start() {
    use otterflo_runner::agent_install::{Installed, claude_code, ensure};
    let Some(key) = key() else { return };
    let provider = E2bProvider::new(settings(&key)).unwrap();
    clean(&provider).await;
    for tag in [
        format!(
            "otterflo-claude-code:{}",
            otterflo_runner::agents::CLAUDE_CODE_VERSION
        ),
        template("claude-code"),
    ] {
        let built = provider.has_template(&tag).await.unwrap_or(false);
        spike(
            "7 claude code",
            format!(
                "template {tag}: {}",
                if built {
                    "built in this team"
                } else {
                    "not built"
                }
            ),
        );
    }
    let opencode = template("opencode");
    if !provider.has_template(&opencode).await.unwrap_or(false) {
        spike(
            "7 claude code",
            format!("{opencode}: not built in this team, skipped"),
        );
        return;
    }
    let started = Instant::now();
    let sandbox = provider
        .create_sandbox(options(&opencode, SandboxNetwork::Egress, "/workspace"))
        .await
        .unwrap();
    let made = started.elapsed();
    let checked = async {
        let install = claude_code();
        let stop = tokio_util::sync::CancellationToken::new();
        let first = ensure(sandbox.as_ref(), &install, "spike-claude-code", &stop)
            .await
            .unwrap();
        let Installed::Now(cold) = first else {
            panic!("a new sandbox had Claude Code already");
        };
        let started = Instant::now();
        let again = ensure(sandbox.as_ref(), &install, "spike-claude-code", &stop)
            .await
            .unwrap();
        let stamp_check = started.elapsed();
        assert_eq!(again, Installed::Already);
        let started = Instant::now();
        let version = sh(&sandbox, "claude-agent-acp --version").await;
        let adapter = started.elapsed();
        assert_eq!(
            version.stdout_text().trim(),
            install.version,
            "{}",
            said(&version)
        );
        // The agent's user runs it and can't change it.
        let theirs = said(&sh(&sandbox, "id -un; touch /opt/otterflo/claude-code/x 2>/dev/null && echo can write || echo cannot write; test -w /usr/local/bin/claude-agent-acp && echo link writable || echo link not writable; ls /opt/otterflo/claude-code/node_modules/@anthropic-ai | tr '\\n' ' '; du -sm /opt/otterflo/claude-code | cut -f1").await).replace('\n', " | ");
        assert!(
            theirs.contains("cannot write") && theirs.contains("link not writable"),
            "{theirs}"
        );
        assert!(theirs.contains("claude-agent-sdk-linux-x64"), "{theirs}");
        // npm's install again, cold and then from a warm cache in the same sandbox: what a cache
        // of the download could save.
        let timed = |cache: &str, offline: bool| {
            format!(
                "cd /opt/otterflo/claude-code && rm -rf node_modules && s=$(date +%s%N) && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --no-update-notifier --loglevel=error --cache {cache}{} >/dev/null && e=$(date +%s%N) && echo $(( (e - s) / 1000000 ))",
                if offline { " --prefer-offline" } else { "" }
            )
        };
        let cold2 = root(&sandbox, &timed("/tmp/spike-npm", false), 300).await;
        let warm = root(&sandbox, &timed("/tmp/spike-npm", true), 300).await;
        spike(
            "7 claude code",
            format!(
                "{opencode} on egress: sandbox made in {} ms; installed in {:.1} s (npm ci from the lockfile, as root); again, cold: {} ms; with npm's cache warm: {} ms; a session's next run (the stamp): {} ms; `claude-agent-acp --version` as the agent's user: {} ms; inside: {theirs}",
                ms(made),
                cold.as_secs_f64(),
                cold2.stdout_text().trim(),
                warm.stdout_text().trim(),
                ms(stamp_check),
                ms(adapter),
            ),
        );
    };
    let outcome = futures::FutureExt::catch_unwind(std::panic::AssertUnwindSafe(checked)).await;
    sandbox.stop().await.unwrap();
    clean(&provider).await;
    spike("7 claude code", "sandbox removed");
    if let Err(panic) = outcome {
        std::panic::resume_unwind(panic);
    }
}

/// With `E2B_SPIKE_REMOVE_RUNNER` (the script, once the runner is back on Docker): removes the
/// sandboxes that runner made on E2B, its sessions' included.
#[tokio::test]
async fn removes_a_runners_e2b_sandboxes() {
    let Some(key) = key() else { return };
    let Ok(runner) = std::env::var("E2B_SPIKE_REMOVE_RUNNER") else {
        eprintln!("skip: E2B_SPIKE_REMOVE_RUNNER is not set");
        return;
    };
    let provider = E2bProvider::new(settings(&key)).unwrap();
    let labels = BTreeMap::from([("dev.otterflo.runner".to_string(), runner.clone())]);
    let left = provider.list(&labels).await.unwrap();
    let mut removed = 0;
    for sandbox in &left {
        if provider.kill(&sandbox.sandbox_id).await.unwrap_or(false) {
            removed += 1;
        }
    }
    spike(
        "6 run",
        format!("removed {removed} E2B sandboxes the runner {runner} made"),
    );
}
