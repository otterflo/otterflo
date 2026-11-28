//! Real sandboxes through the Docker socket. Opt in: `OTTERFLO_RUNNER_DOCKER=1 cargo test -p
//! otterflo-runner --test docker`. Needs Docker and the busybox:1.37.0 image; the listing and
//! agent tests also need the sandbox images (make sandbox-image, make sandbox-image-claude-code)
//! and skip without them. Containers are named otterflo-runner-test-* and are removed by each
//! test.

use otterflo_runner::docker::{
    BollardEngine, Disk, DockerProvider, Engine, ProviderOptions, RunNetworks, docker_address,
};
use otterflo_runner::sandbox::{
    CreateOptions, ExecOptions, ExecResult, Limits, Sandbox, SandboxFile, SandboxNetwork,
    SandboxProvider, command,
};
use otterflo_runner::workspace::{DEFAULT_EXCLUDE, list_sandbox_files, sha256};
use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::AsyncWriteExt;

const IMAGE: &str = "busybox:1.37.0";
/// A sandbox image, with GNU find and sha256sum (BusyBox's have neither -printf nor -z).
const SANDBOX_IMAGE: &str = "otterflo-sandbox:opencode-2.3.2";

fn enabled() -> bool {
    std::env::var("OTTERFLO_RUNNER_DOCKER").as_deref() == Ok("1")
}

fn engine() -> Arc<BollardEngine> {
    Arc::new(
        BollardEngine::connect(&docker_address(
            std::env::var("DOCKER_HOST").ok().as_deref(),
        ))
        .expect("Docker"),
    )
}

fn provider(engine: &Arc<BollardEngine>, run_networks: Option<RunNetworks>) -> DockerProvider {
    DockerProvider::new(
        engine.clone(),
        ProviderOptions {
            image: Some(IMAGE.into()),
            // BusyBox's own command exits at once: keep it running like the sandbox images do.
            command: Some(command(&["sleep", "86400"])),
            init: true,
            name_prefix: "otterflo-runner-test-".into(),
            egress_network: "otterflo-runner-test-egress".into(),
            limits: Limits {
                cpus: 1.0,
                memory_mb: 256,
                pids: 64,
            },
            run_networks,
            // BusyBox runs as root, which owns the writable folders here.
            disk: Some(Disk {
                uid: 0,
                gid: 0,
                ..Disk::default()
            }),
            ..Default::default()
        },
    )
}

async fn fetch_in(sandbox: &dyn Sandbox, url: &str) -> String {
    let script = format!("wget -q -T 3 -O- {url} 2>/dev/null || echo unreachable");
    sandbox
        .exec(&command(&["sh", "-c", &script]), ExecOptions::default())
        .await
        .unwrap()
        .stdout_text()
        .trim()
        .to_string()
}

/// A stand-in for the MCP gateway: a web server that says who it is. Removed when it stops.
async fn start_gateway(docker: &bollard::Docker, name: &str) {
    use bollard::models::{ContainerCreateBody, HostConfig};
    let body = ContainerCreateBody {
        image: Some(IMAGE.into()),
        cmd: Some(command(&[
            "sh",
            "-c",
            "mkdir -p /www && echo gateway > /www/index.html && exec httpd -f -p 80 -h /www",
        ])),
        host_config: Some(HostConfig {
            auto_remove: Some(true),
            ..Default::default()
        }),
        ..Default::default()
    };
    let options = bollard::query_parameters::CreateContainerOptionsBuilder::default()
        .name(name)
        .build();
    docker
        .create_container(Some(options), body)
        .await
        .expect("the gateway");
    docker
        .start_container(
            name,
            None::<bollard::query_parameters::StartContainerOptions>,
        )
        .await
        .expect("the gateway starts");
}

async fn stop_gateway(docker: &bollard::Docker, name: &str) {
    let options = bollard::query_parameters::StopContainerOptionsBuilder::default()
        .t(1)
        .build();
    let _ = docker.stop_container(name, Some(options)).await;
}

fn docker() -> bollard::Docker {
    let address = docker_address(std::env::var("DOCKER_HOST").ok().as_deref());
    match address.strip_prefix("unix://") {
        Some(path) => {
            bollard::Docker::connect_with_unix(path, 120, bollard::API_DEFAULT_VERSION).unwrap()
        }
        None => bollard::Docker::connect_with_http(
            &address.replacen("tcp://", "http://", 1),
            120,
            bollard::API_DEFAULT_VERSION,
        )
        .unwrap(),
    }
}

#[tokio::test]
async fn a_runs_sandbox_reaches_the_gateway_by_name_and_nothing_else() {
    if !enabled() {
        return;
    }
    let engine = engine();
    assert!(engine.ping().await, "Docker is not reachable");
    let docker = docker();
    let gateway = format!("otterflo-runner-test-gateway-{}", std::process::id());
    start_gateway(&docker, &gateway).await;
    let provider = provider(
        &engine,
        Some(RunNetworks {
            attach: vec![(gateway.clone(), "mcp.otterflo.internal".into())],
            subnets: "10.213.0.0/16".into(),
        }),
    );
    let labels = BTreeMap::from([(
        "dev.otterflo.run".to_string(),
        format!("test-{}", std::process::id()),
    )]);
    let create = |network| CreateOptions {
        network: Some(network),
        labels: labels.clone(),
        ..Default::default()
    };
    let a = provider
        .create(create(SandboxNetwork::Internal))
        .await
        .expect("sandbox a");
    let b = provider
        .create(create(SandboxNetwork::Internal))
        .await
        .expect("sandbox b");
    let result = async {
        assert_eq!(
            fetch_in(a.as_ref(), "http://mcp.otterflo.internal/").await,
            "gateway"
        );
        assert_eq!(
            fetch_in(b.as_ref(), "http://mcp.otterflo.internal/").await,
            "gateway"
        );
        // b serves a page too, but a can't reach it: they never share a network.
        b.write_files(vec![SandboxFile::new("/tmp/www/index.html", "sandbox b")])
            .await
            .unwrap();
        let _server = b
            .spawn(
                &command(&["httpd", "-f", "-p", "8080", "-h", "/tmp/www"]),
                None,
                &BTreeMap::new(),
            )
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(300)).await;
        let info = engine.inspect_container(b.id()).await.unwrap();
        let address = info.networks.values().next().cloned().unwrap();
        assert!(address.starts_with("10.213."), "{address}");
        assert_eq!(
            fetch_in(b.as_ref(), "http://127.0.0.1:8080/").await,
            "sandbox b"
        );
        assert_eq!(
            fetch_in(a.as_ref(), &format!("http://{address}:8080/")).await,
            "unreachable"
        );
        // And no internet, by name or by address.
        assert_eq!(
            fetch_in(a.as_ref(), "http://example.com/").await,
            "unreachable"
        );
        assert_eq!(fetch_in(a.as_ref(), "http://1.1.1.1/").await, "unreachable");
        info
    }
    .await;
    let a_network = engine
        .inspect_container(a.id())
        .await
        .unwrap()
        .networks
        .into_keys()
        .next()
        .unwrap();
    a.stop().await.unwrap();
    b.stop().await.unwrap();
    stop_gateway(&docker, &gateway).await;
    // Their networks went with them.
    let b_network = result.networks.into_keys().next().unwrap();
    for network in [a_network, b_network] {
        assert!(
            !engine.network_exists(&network).await.unwrap(),
            "{network} is still there"
        );
    }
}

#[tokio::test]
async fn the_sweep_removes_what_a_runner_left_behind_networks_too() {
    if !enabled() {
        return;
    }
    let engine = engine();
    let docker = docker();
    let gateway = format!("otterflo-runner-test-sweep-gateway-{}", std::process::id());
    start_gateway(&docker, &gateway).await;
    let provider = provider(
        &engine,
        Some(RunNetworks {
            attach: vec![(gateway.clone(), "mcp.otterflo.internal".into())],
            subnets: "10.213.0.0/16".into(),
        }),
    );
    let runner = format!("runner-test-{}", std::process::id());
    let labels = BTreeMap::from([("dev.otterflo.runner".to_string(), runner.clone())]);
    let left = provider
        .create(CreateOptions {
            network: Some(SandboxNetwork::Internal),
            labels: labels.clone(),
            ..Default::default()
        })
        .await
        .unwrap();
    let network = engine
        .inspect_container(left.id())
        .await
        .unwrap()
        .networks
        .into_keys()
        .next()
        .unwrap();
    // As if the runner crashed: nothing stopped the sandbox. Starting again removes it by label.
    assert_eq!(provider.remove_where(&labels).await.unwrap(), 1);
    assert!(!engine.network_exists(&network).await.unwrap());
    stop_gateway(&docker, &gateway).await;
}

#[tokio::test]
async fn pauses_a_sessions_sandbox_and_wakes_it_with_its_files_and_processes() {
    if !enabled() {
        return;
    }
    let engine = engine();
    let docker = docker();
    let gateway = format!("otterflo-runner-test-pause-gateway-{}", std::process::id());
    start_gateway(&docker, &gateway).await;
    let provider = provider(
        &engine,
        Some(RunNetworks {
            attach: vec![(gateway.clone(), "mcp.otterflo.internal".into())],
            subnets: "10.213.0.0/16".into(),
        }),
    );
    assert!(provider.capabilities().pause && provider.capabilities().memory_snapshot);
    let session = format!("test-session-{}", std::process::id());
    let runner = format!("runner-test-pause-{}", std::process::id());
    let sandbox = provider
        .create(CreateOptions {
            network: Some(SandboxNetwork::Internal),
            workdir: Some("/workspace".into()),
            labels: BTreeMap::from([
                ("dev.otterflo.runner".to_string(), runner.clone()),
                (
                    otterflo_runner::sessions::SESSION_LABEL.to_string(),
                    session.clone(),
                ),
            ]),
            ..Default::default()
        })
        .await
        .unwrap();
    let id = sandbox.id().to_string();
    let result = async {
        sandbox
            .write_files(vec![SandboxFile::new("notes.md", "kept between runs")])
            .await
            .unwrap();
        // A process the agent left running, to see that it carries over too.
        let started = sandbox
            .exec(
                &command(&["sh", "-c", "sleep 600 >/dev/null 2>&1 & echo $! > /tmp/pid"]),
                ExecOptions::default(),
            )
            .await
            .unwrap();
        assert_eq!(started.exit_code, 0, "{}", started.stderr);
        sandbox.pause().await.unwrap();
        sandbox.pause().await.unwrap();
        assert_eq!(engine.inspect_container(&id).await.unwrap().state, "paused");
        // Docker measures a paused sandbox's memory, its tmpfs files included, for the cap.
        let held = sandbox
            .memory_bytes()
            .await
            .expect("Docker measures its memory");
        assert!(held > 0 && held < 256 << 20, "{held}");
        assert!(
            sandbox
                .exec(&command(&["true"]), ExecOptions::default())
                .await
                .is_err()
        );
        // The runner restarted: what it left behind goes, but not a session's sandbox.
        let live = std::collections::HashSet::from([session.clone()]);
        let labels = BTreeMap::from([("dev.otterflo.runner".to_string(), runner.clone())]);
        assert_eq!(
            provider.remove_left_behind(&labels, &live).await.unwrap(),
            0
        );
        let woken = provider.connect(&id).await.unwrap();
        assert_eq!(
            engine.inspect_container(&id).await.unwrap().state,
            "running"
        );
        assert_eq!(woken.workdir(), "/workspace");
        let notes = woken.read_file("notes.md", 1 << 20).await.unwrap();
        assert_eq!(notes, b"kept between runs");
        let alive = woken
            .exec(
                &command(&["sh", "-c", "kill -0 \"$(cat /tmp/pid)\""]),
                ExecOptions::default(),
            )
            .await
            .unwrap();
        assert_eq!(alive.exit_code, 0, "the process did not survive the pause");
        // It still reaches the gateway on its own network.
        assert_eq!(
            fetch_in(woken.as_ref(), "http://mcp.otterflo.internal/").await,
            "gateway"
        );
        // Connecting to a running sandbox leaves it running.
        provider.connect(&id).await.unwrap();
        woken.stop().await.unwrap();
        let gone = provider.connect(&id).await.err().expect("gone");
        assert_eq!(gone.code, otterflo_runner::sandbox::ErrorCode::NotFound);
        // A session whose record is gone counts as left behind.
        let orphan = provider
            .create(CreateOptions {
                network: Some(SandboxNetwork::None),
                labels: BTreeMap::from([
                    ("dev.otterflo.runner".to_string(), runner.clone()),
                    (
                        otterflo_runner::sessions::SESSION_LABEL.to_string(),
                        "ended".to_string(),
                    ),
                ]),
                ..Default::default()
            })
            .await
            .unwrap();
        orphan.pause().await.unwrap();
        assert_eq!(
            provider.remove_left_behind(&labels, &live).await.unwrap(),
            1
        );
    }
    .await;
    let _ = sandbox.stop().await;
    stop_gateway(&docker, &gateway).await;
    result
}

#[tokio::test]
async fn runs_commands_moves_files_and_streams_a_process() {
    if !enabled() {
        return;
    }
    let engine = engine();
    let provider = provider(&engine, None);
    let sandbox = provider
        .create(CreateOptions {
            network: Some(SandboxNetwork::None),
            workdir: Some("/work".into()),
            ..Default::default()
        })
        .await
        .unwrap();
    let run = |parts: &[&str], options: ExecOptions| {
        let sandbox = sandbox.clone();
        let parts = command(parts);
        async move { sandbox.exec(&parts, options).await.unwrap() }
    };
    assert_eq!(
        run(
            &["sh", "-c", "echo out; echo err >&2; exit 3"],
            ExecOptions::default()
        )
        .await,
        ExecResult {
            exit_code: 3,
            stdout: "out\n".into(),
            stderr: "err\n".into(),
            truncated: false
        }
    );
    let env = BTreeMap::from([("GREETING".to_string(), "Hello Alex".to_string())]);
    assert_eq!(
        run(
            &["sh", "-c", "echo \"$GREETING from $(pwd)\""],
            ExecOptions {
                env,
                ..Default::default()
            }
        )
        .await
        .stdout_text(),
        "Hello Alex from /work\n"
    );
    assert_eq!(
        run(
            &["pwd"],
            ExecOptions {
                cwd: Some("/tmp".into()),
                ..Default::default()
            }
        )
        .await
        .stdout_text(),
        "/tmp\n"
    );
    assert_eq!(
        run(
            &["wc", "-c"],
            ExecOptions {
                stdin: Some(b"twelve bytes".to_vec()),
                ..Default::default()
            }
        )
        .await
        .stdout_text()
        .trim(),
        "12"
    );
    let started = std::time::Instant::now();
    let slow = run(
        &["sleep", "30"],
        ExecOptions {
            timeout: Some(Duration::from_secs(1)),
            ..Default::default()
        },
    )
    .await;
    assert_eq!(slow.exit_code, 124);
    assert!(slow.stderr.contains("Stopped after 1 seconds."));
    assert!(started.elapsed() < Duration::from_secs(10));
    // The output comes back as the command wrote it, and as safe text: invalid bytes
    // replaced, NUL removed.
    let raw = run(&["printf", "a\\377\\000b"], ExecOptions::default()).await;
    assert_eq!(raw.stdout, b"a\xff\x00b");
    assert_eq!(raw.stdout_text(), "a\u{fffd}b");

    let bytes: Vec<u8> = (0..200_000u32).map(|i| (i % 251) as u8).collect();
    let deep = format!(
        "{}/data.bin",
        "/tmp/deep/very/long/path/".to_string() + &"x".repeat(130)
    );
    sandbox
        .write_files(vec![
            SandboxFile::new("notes/plan.md", "# Plan for Casey\n"),
            SandboxFile::new(deep.clone(), bytes.clone()),
        ])
        .await
        .unwrap();
    assert_eq!(
        sandbox.read_file("notes/plan.md", 1 << 20).await.unwrap(),
        b"# Plan for Casey\n"
    );
    assert_eq!(sandbox.read_file(&deep, 1 << 20).await.unwrap(), bytes);
    assert!(sandbox.read_file("missing.txt", 1 << 20).await.is_err());

    let mut process = sandbox
        .spawn(
            &command(&[
                "sh",
                "-c",
                "while read line; do echo \"got $line\"; done; echo bye >&2",
            ]),
            None,
            &BTreeMap::new(),
        )
        .await
        .unwrap();
    process.stdin.write_all(b"one\n").await.unwrap();
    let first = process.stdout.recv().await.unwrap();
    assert_eq!(&first[..], b"got one\n");
    process.stdin.write_all(b"two\n").await.unwrap();
    process.stdin.shutdown().await.unwrap();
    let mut rest = Vec::new();
    while let Some(chunk) = process.stdout.recv().await {
        rest.extend_from_slice(&chunk);
    }
    assert_eq!(rest, b"got two\n");
    let mut stderr = Vec::new();
    while let Some(chunk) = process.stderr.recv().await {
        stderr.extend_from_slice(&chunk);
    }
    assert_eq!(stderr, b"bye\n");
    assert_eq!(process.exit.await, 0);
    sandbox.stop().await.unwrap();
    assert!(
        sandbox
            .exec(&command(&["true"]), ExecOptions::default())
            .await
            .is_err()
    );
}

#[tokio::test]
async fn lists_and_hashes_the_workdir_byte_for_byte() {
    if !enabled() {
        return;
    }
    let engine = engine();
    if !engine.image_exists(SANDBOX_IMAGE).await.unwrap_or(false) {
        eprintln!("Skipped: build {SANDBOX_IMAGE} first (make sandbox-image)");
        return;
    }
    let provider = DockerProvider::new(
        engine.clone(),
        ProviderOptions {
            image: Some(SANDBOX_IMAGE.into()),
            command: Some(command(&["sleep", "86400"])),
            init: true,
            name_prefix: "otterflo-runner-test-".into(),
            egress_network: "otterflo-runner-test-egress".into(),
            limits: Limits {
                cpus: 1.0,
                memory_mb: 256,
                pids: 64,
            },
            ..Default::default()
        },
    );
    let sandbox = provider
        .create(CreateOptions {
            network: Some(SandboxNetwork::None),
            workdir: Some("/tmp/listing".into()),
            ..Default::default()
        })
        .await
        .unwrap();
    sandbox
        .write_files(vec![
            SandboxFile::new("notes/plan for Casey.md", "# Plan\n"),
            SandboxFile::new("two\nlines.md", "x"),
            SandboxFile::new("node_modules/skipped.js", "x"),
        ])
        .await
        .unwrap();
    // A name storage can't hold: not UTF-8.
    let made = sandbox
        .exec(
            &command(&["sh", "-c", "printf x > \"$(printf 'bad\\377.txt')\""]),
            ExecOptions::default(),
        )
        .await
        .unwrap();
    assert_eq!(made.exit_code, 0, "{}", made.stderr);
    let listing = list_sandbox_files(sandbox.as_ref(), "/tmp/listing", &DEFAULT_EXCLUDE).await;
    sandbox.stop().await.unwrap();
    let listing = listing.unwrap();
    assert_eq!(listing.files.len(), 2, "{listing:?}");
    assert_eq!(
        listing.files["notes/plan for Casey.md"],
        (7, Some(sha256(b"# Plan\n")))
    );
    assert_eq!(listing.files["two\nlines.md"], (1, Some(sha256(b"x"))));
    assert_eq!(listing.unreadable, ["bad\u{fffd}.txt"]);
}

/// A sandbox with small writable folders, so filling one is quick.
fn small_disk(engine: &Arc<BollardEngine>) -> DockerProvider {
    DockerProvider::new(
        engine.clone(),
        ProviderOptions {
            image: Some(IMAGE.into()),
            command: Some(command(&["sleep", "86400"])),
            init: true,
            name_prefix: "otterflo-runner-test-".into(),
            egress_network: "otterflo-runner-test-egress".into(),
            disk: Some(Disk {
                uid: 0,
                gid: 0,
                workdir_mb: 8,
                home: Some(("/home/agent".into(), 8)),
                temporary: vec![("/tmp".into(), 8), ("/var/tmp".into(), 8)],
                config: vec!["/etc/otterflo".into()],
                config_mb: 1,
            }),
            ..Default::default()
        },
    )
}

async fn volumes_labeled(docker: &bollard::Docker, run: &str) -> usize {
    let filters = std::collections::HashMap::from([(
        "label".to_string(),
        vec![format!("dev.otterflo.run={run}")],
    )]);
    let options = bollard::query_parameters::ListVolumesOptionsBuilder::default()
        .filters(&filters)
        .build();
    docker
        .list_volumes(Some(options))
        .await
        .unwrap()
        .volumes
        .unwrap_or_default()
        .len()
}

#[tokio::test]
async fn bounds_every_folder_a_sandbox_writes_to_and_keeps_the_image_read_only() {
    if !enabled() {
        return;
    }
    let engine = engine();
    let docker = docker();
    let run = format!("test-disk-{}", std::process::id());
    let sandbox = small_disk(&engine)
        .create(CreateOptions {
            network: Some(SandboxNetwork::None),
            workdir: Some("/workspace".into()),
            labels: BTreeMap::from([("dev.otterflo.run".to_string(), run.clone())]),
            ..Default::default()
        })
        .await
        .unwrap();
    let sh = |script: &str| {
        let sandbox = sandbox.clone();
        let script = script.to_string();
        async move {
            sandbox
                .exec(&command(&["sh", "-c", &script]), ExecOptions::default())
                .await
                .unwrap()
        }
    };
    // The image's own files can't change, so nothing outside the volumes grows.
    let usr = sh("touch /usr/bin/planted 2>&1; echo $?")
        .await
        .stdout_text();
    assert!(usr.contains("Read-only file system"), "{usr}");
    // Each writable folder stops at its size.
    for folder in ["/workspace", "/tmp", "/var/tmp", "/home/agent"] {
        let filled = sh(&format!(
            "dd if=/dev/zero of={folder}/fill bs=1048576 count=16 2>&1; rm -f {folder}/fill"
        ))
        .await
        .stdout_text();
        assert!(
            filled.contains("No space left on device"),
            "{folder}: {filled}"
        );
    }
    // The runner still writes where it needs to: the workdir and the agents' settings.
    sandbox
        .write_files(vec![
            SandboxFile::new("notes.md", "# Notes"),
            SandboxFile::read_only("/etc/otterflo/opencode.json", "{}"),
        ])
        .await
        .unwrap();
    assert_eq!(
        sh("cat /etc/otterflo/opencode.json").await.stdout_text(),
        "{}"
    );
    // A file read back is read only up to its limit.
    sh("head -c 2097152 /dev/zero > /workspace/big.bin").await;
    let error = sandbox.read_file("big.bin", 1 << 20).await.unwrap_err();
    assert_eq!(error.message, "Larger than 1 MiB.");
    assert_eq!(
        sandbox.read_file("notes.md", 1 << 20).await.unwrap(),
        b"# Notes"
    );
    // The volumes go with the sandbox.
    assert!(volumes_labeled(&docker, &run).await >= 4);
    sandbox.stop().await.unwrap();
    assert_eq!(volumes_labeled(&docker, &run).await, 0);
}

#[tokio::test]
async fn stops_what_the_agent_left_running_before_save_back_reads_the_files() {
    if !enabled() {
        return;
    }
    let engine = engine();
    let sandbox = small_disk(&engine)
        .create(CreateOptions {
            network: Some(SandboxNetwork::None),
            workdir: Some("/workspace".into()),
            ..Default::default()
        })
        .await
        .unwrap();
    // A dev server the agent left behind, still writing.
    let _writer = sandbox
        .spawn(
            &command(&[
                "sh",
                "-c",
                "while true; do echo x >> /workspace/log.txt; sleep 0.05; done",
            ]),
            None,
            &BTreeMap::new(),
        )
        .await
        .unwrap();
    let size = || {
        let sandbox = sandbox.clone();
        async move {
            sandbox
                .exec(
                    &command(&["sh", "-c", "wc -c < /workspace/log.txt"]),
                    ExecOptions::default(),
                )
                .await
                .unwrap()
                .stdout_text()
                .trim()
                .parse::<u64>()
                .unwrap_or(0)
        }
    };
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert!(size().await > 0);
    otterflo_runner::workspace::freeze_sandbox(sandbox.as_ref()).await;
    let frozen = size().await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(size().await, frozen);
    sandbox.stop().await.unwrap();
}

fn request(id: u64, method: &str, params: serde_json::Value) -> String {
    serde_json::json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params })
        .to_string()
        + "\n"
}

/// The agent's answer to request `id`, read line by line from its output.
async fn read_answer(
    process: &mut otterflo_runner::sandbox::SandboxProcess,
    lines: &mut String,
    id: u64,
) -> serde_json::Value {
    loop {
        while let Some(end) = lines.find('\n') {
            let line: String = lines.drain(..=end).collect();
            if let Ok(message) = serde_json::from_str::<serde_json::Value>(&line)
                && message["id"] == id
            {
                return message;
            }
        }
        let chunk = tokio::time::timeout(Duration::from_secs(90), process.stdout.recv())
            .await
            .expect("the agent answers");
        let Some(chunk) = chunk else {
            let mut said = Vec::new();
            while let Ok(Some(bytes)) =
                tokio::time::timeout(Duration::from_secs(2), process.stderr.recv()).await
            {
                said.extend_from_slice(&bytes);
            }
            panic!("The agent stopped: {}", String::from_utf8_lossy(&said));
        };
        lines.push_str(&String::from_utf8_lossy(&chunk));
    }
}

/// Speaks just enough ACP to see an agent start: `initialize`, then `session/new`.
async fn acp_session(sandbox: &dyn Sandbox, agent: &otterflo_runner::agents::AcpAgent) -> String {
    use otterflo_runner::harness::{HarnessModel, HarnessRun};
    // The built-in agent works in its home, from a run file; coding agents in the workspace.
    let workdir = if agent.tools_from_meta {
        otterflo_runner::agents::BUILT_IN_HOME
    } else {
        "/workspace"
    };
    let run = HarnessRun {
        run_id: "run-start".into(),
        instruction: "Say hello.".into(),
        workdir: workdir.into(),
        model: HarnessModel {
            provider: "anthropic".into(),
            id: "claude-sonnet-5-5".into(),
            api_key: Some("ofp_not-a-real-token".into()),
            base_url: Some("http://127.0.0.1:9".into()),
            fast_id: None,
        },
        mcp_servers: vec![],
        rules: otterflo_runner::rules::Rules::new(),
        files: None,
        network: SandboxNetwork::None,
        labels: BTreeMap::new(),
        run_file: agent.tools_from_meta.then(|| {
            serde_json::json!({
                "version": 1, "run": { "id": "run-start", "kind": "chat" }, "instruction": "Say hello.", "history": [],
                "person": { "userId": "u", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Northwind" },
                "model": { "provider": "anthropic", "id": "claude-sonnet-5-5", "api": "anthropic", "baseUrl": "http://127.0.0.1:9/v1", "apiKey": "ofp_not-a-real-token", "fastId": null },
                "mcpToolTimeoutMs": 360_000,
            })
        }),
        workspace_map: None,
        session: None,
    };
    sandbox
        .write_files((agent.files)(&run).unwrap())
        .await
        .unwrap();
    let mut process = sandbox
        .spawn(&agent.command, Some(workdir), &(agent.env)(&run))
        .await
        .unwrap();
    let mut lines = String::new();
    let init = request(
        1,
        "initialize",
        serde_json::json!({ "protocolVersion": 1, "clientCapabilities": { "fs": { "readTextFile": false, "writeTextFile": false }, "terminal": false } }),
    );
    process.stdin.write_all(init.as_bytes()).await.unwrap();
    let initialized = read_answer(&mut process, &mut lines, 1).await;
    assert_eq!(initialized["result"]["protocolVersion"], 1, "{initialized}");
    let new = request(
        2,
        "session/new",
        serde_json::json!({ "cwd": workdir, "mcpServers": [] }),
    );
    process.stdin.write_all(new.as_bytes()).await.unwrap();
    let session = read_answer(&mut process, &mut lines, 2).await;
    session["result"]["sessionId"]
        .as_str()
        .unwrap_or_else(|| panic!("{} started no session: {session}", agent.name))
        .to_string()
}

#[tokio::test]
async fn opencode_claude_code_and_the_built_in_agent_start_with_only_their_folders_writable() {
    if !enabled() {
        return;
    }
    let engine = engine();
    for agent in [
        otterflo_runner::agents::opencode(),
        otterflo_runner::agents::claude_code(),
        otterflo_runner::agents::otterflo_agent(),
    ] {
        if !engine.image_exists(&agent.image).await.unwrap_or(false) {
            eprintln!("Skipped {}: build {} first", agent.name, agent.image);
            continue;
        }
        // As the runner makes them: the image's user, the default disk, a read-only image.
        let provider = DockerProvider::new(
            engine.clone(),
            ProviderOptions {
                name_prefix: "otterflo-runner-test-".into(),
                egress_network: "otterflo-runner-test-egress".into(),
                ..Default::default()
            },
        );
        let sandbox = provider
            .create(CreateOptions {
                image: agent.image.clone(),
                network: Some(SandboxNetwork::None),
                workdir: Some(
                    if agent.tools_from_meta {
                        otterflo_runner::agents::BUILT_IN_HOME
                    } else {
                        "/workspace"
                    }
                    .into(),
                ),
                ..Default::default()
            })
            .await
            .unwrap();
        // The sandbox goes whatever happens, so a failure leaves nothing behind.
        let session = futures::FutureExt::catch_unwind(std::panic::AssertUnwindSafe(acp_session(
            sandbox.as_ref(),
            &agent,
        )))
        .await;
        sandbox.stop().await.unwrap();
        match session {
            Ok(session) => assert!(!session.is_empty(), "{}", agent.name),
            Err(panic) => std::panic::resume_unwind(panic),
        }
    }
}

/// The registry proxy (contracts/agent-runs.md, "Registry proxy"): a sandbox on an internal
/// network, with no internet, installs from npm, PyPI and crates.io through the runner's proxy,
/// and reaches nothing else. Needs the OpenCode image (make sandbox-image) and the registries;
/// run from the runner's container, which joins the sandbox's network as the proxy's host.
#[tokio::test]
async fn installs_through_the_registry_proxy_and_reaches_nothing_else() {
    use otterflo_runner::registry_proxy::{RegistryProxy, RegistryProxyOptions};
    if !enabled() {
        return;
    }
    let engine = engine();
    if !engine.image_exists(SANDBOX_IMAGE).await.unwrap_or(false) {
        eprintln!("Skipped: build {SANDBOX_IMAGE} first (make sandbox-image)");
        return;
    }
    let port = std::net::TcpListener::bind("0.0.0.0:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let proxy = RegistryProxy::start(RegistryProxyOptions {
        host: "0.0.0.0".into(),
        port,
        public_url: format!("http://registry.otterflo.internal:{port}"),
        no_proxy: vec!["registry.otterflo.internal".into()],
        connect_to: Default::default(),
    })
    .await
    .unwrap();
    let provider = DockerProvider::new(
        engine.clone(),
        ProviderOptions {
            image: Some(SANDBOX_IMAGE.into()),
            command: Some(command(&["sleep", "86400"])),
            init: true,
            name_prefix: "otterflo-runner-test-".into(),
            egress_network: "otterflo-runner-test-egress".into(),
            limits: Limits {
                cpus: 2.0,
                memory_mb: 1536,
                pids: 512,
            },
            run_networks: Some(RunNetworks {
                attach: vec![(
                    otterflo_runner::config::hostname(),
                    "registry.otterflo.internal".into(),
                )],
                subnets: "10.214.0.0/16".into(),
            }),
            disk: Some(Disk::default()),
            ..Default::default()
        },
    );
    let sandbox = provider
        .create(CreateOptions {
            network: Some(SandboxNetwork::Internal),
            workdir: Some("/workspace".into()),
            ..Default::default()
        })
        .await
        .unwrap();
    let opened = proxy.open("run-registry");
    let run = |script: &str, seconds: u64| {
        let sandbox = sandbox.clone();
        let env = opened.env.clone();
        let script = script.to_string();
        async move {
            sandbox
                .exec(
                    &command(&["sh", "-c", &script]),
                    ExecOptions {
                        cwd: Some("/workspace".into()),
                        env,
                        timeout: Some(Duration::from_secs(seconds)),
                        ..Default::default()
                    },
                )
                .await
                .unwrap()
        }
    };
    let said = |out: &ExecResult| format!("{}\n{}", out.stdout_text(), out.stderr);
    let checked = async {
        let npm = run("mkdir -p npm && cd npm && npm init -y >/dev/null && npm install --no-audit --no-fund left-pad@1.3.0 >/dev/null 2>&1 && test -f node_modules/left-pad/package.json && echo npm-ok", 300).await;
        assert!(npm.stdout_text().contains("npm-ok"), "npm: {}", said(&npm));
        let pip = run("python3 -m venv venv && venv/bin/pip install -q --disable-pip-version-check six==1.17.0 && venv/bin/python -c 'import six; print(\"pip-ok\")'", 300).await;
        assert!(pip.stdout_text().contains("pip-ok"), "pip: {}", said(&pip));
        let uv = run("uv pip install -q --python venv/bin/python idna==3.10 && venv/bin/python -c 'import idna; print(\"uv-ok\")'", 300).await;
        assert!(uv.stdout_text().contains("uv-ok"), "uv: {}", said(&uv));
        let cargo = run("mkdir -p crate/src && cd crate && printf '[package]\\nname = \"probe\"\\nversion = \"0.1.0\"\\nedition = \"2021\"\\n\\n[dependencies]\\nitoa = \"=1.0.15\"\\n' > Cargo.toml && echo 'fn main() { println!(\"{}\", itoa::Buffer::new().format(42)); }' > src/main.rs && cargo fetch -q && cargo run -q --offline", 600).await;
        assert_eq!(cargo.stdout_text().trim(), "42", "cargo: {}", said(&cargo));
        let pnpm = run("cd npm && pnpm --version", 300).await;
        assert_eq!(pnpm.exit_code, 0, "pnpm through Corepack: {}", said(&pnpm));
        let web = run("curl -sS -o /dev/null --max-time 10 https://example.com 2>&1; echo \"through $?\"; env -u HTTPS_PROXY -u https_proxy curl -sS -o /dev/null --max-time 10 https://example.com 2>&1; echo \"around $?\"; git ls-remote https://github.com/octocat/Hello-World.git >/dev/null 2>&1; echo \"git $?\"", 120).await;
        let text = web.stdout_text();
        for word in ["through", "around", "git"] {
            assert!(
                text.contains(&format!("{word} ")) && !text.contains(&format!("{word} 0\n")),
                "{word}: {text}"
            );
        }
        assert!(text.contains("403"), "the proxy's refusal shows: {text}");
        assert_eq!(proxy.refused("run-registry"), ["example.com", "github.com"]);
    };
    // The sandbox goes whatever the checks say, a failed one included.
    let outcome = tokio::time::timeout(
        Duration::from_secs(1500),
        futures::FutureExt::catch_unwind(std::panic::AssertUnwindSafe(checked)),
    )
    .await;
    sandbox.stop().await.unwrap();
    proxy.stop();
    if let Err(panic) = outcome.expect("the checks finish") {
        std::panic::resume_unwind(panic);
    }
}

/// As on E2B in production (contracts/agent-runs.md, "Registry proxy", "Where"): TLS in front of
/// the registry proxy that passes the connection on as it is (nginx's `stream` module here, with a
/// certificate from a test CA), and the package managers given an `https://` proxy address. The
/// sandbox trusts the test CA through each tool's own setting; a real front's certificate needs
/// none. Needs the OpenCode image, nginx:1.30.7-alpine (the dev stack's), and the registries.
#[tokio::test]
async fn installs_through_tls_in_front_of_the_registry_proxy() {
    use bollard::models::{ContainerCreateBody, HostConfig};
    use otterflo_runner::registry_proxy::{RegistryProxy, RegistryProxyOptions, env};
    const FRONT_IMAGE: &str = "nginx:1.30.7-alpine";
    const FRONT_HOST: &str = "registry-proxy.otterflo.example";
    if !enabled() {
        return;
    }
    let engine = engine();
    if !engine.image_exists(SANDBOX_IMAGE).await.unwrap_or(false)
        || !engine.image_exists(FRONT_IMAGE).await.unwrap_or(false)
    {
        eprintln!("Skipped: needs {SANDBOX_IMAGE} and {FRONT_IMAGE}");
        return;
    }
    // A test CA and the front's certificate.
    let dir = std::env::temp_dir().join(format!("otterflo-registry-tls-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let script = format!(
        "set -e; cd {dir}; \
         openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.pem -days 1 -subj '/CN=Otterflo test CA' -addext basicConstraints=critical,CA:TRUE -addext keyUsage=critical,keyCertSign 2>/dev/null; \
         openssl req -newkey rsa:2048 -nodes -keyout front.key -out front.csr -subj '/CN={FRONT_HOST}' 2>/dev/null; \
         printf 'subjectAltName=DNS:{FRONT_HOST}\\nbasicConstraints=CA:FALSE\\nextendedKeyUsage=serverAuth\\n' > ext; \
         openssl x509 -req -in front.csr -CA ca.pem -CAkey ca.key -CAcreateserial -out front.pem -days 1 -extfile ext 2>/dev/null",
        dir = dir.display()
    );
    let made = std::process::Command::new("sh")
        .args(["-c", &script])
        .status()
        .unwrap();
    assert!(made.success(), "the test certificates");
    let read = |name: &str| std::fs::read_to_string(dir.join(name)).unwrap();
    let (ca, cert, key) = (read("ca.pem"), read("front.pem"), read("front.key"));

    let port = std::net::TcpListener::bind("0.0.0.0:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let proxy = RegistryProxy::start(RegistryProxyOptions {
        host: "0.0.0.0".into(),
        port,
        public_url: format!("https://{FRONT_HOST}"),
        no_proxy: vec![],
        connect_to: Default::default(),
    })
    .await
    .unwrap();
    // The front: TLS on 443, then the bytes as they are to the proxy in this container.
    let upstream = std::env::var("OTTERFLO_TEST_RUNNER_HOST").unwrap_or_else(|_| "runner".into());
    let conf = format!(
        "events {{}}\nstream {{\n  server {{\n    listen 443 ssl;\n    ssl_certificate /etc/nginx/front.pem;\n    ssl_certificate_key /etc/nginx/front.key;\n    proxy_pass {upstream}:{port};\n  }}\n}}\n"
    );
    let docker = docker();
    let front = format!("otterflo-runner-test-front-{}", std::process::id());
    let body = ContainerCreateBody {
        image: Some(FRONT_IMAGE.into()),
        cmd: Some(command(&[
            "sh",
            "-c",
            "printf '%s' \"$CONF\" > /etc/nginx/nginx.conf && printf '%s' \"$CERT\" > /etc/nginx/front.pem && printf '%s' \"$KEY\" > /etc/nginx/front.key && exec nginx -g 'daemon off;'",
        ])),
        env: Some(vec![
            format!("CONF={conf}"),
            format!("CERT={cert}"),
            format!("KEY={key}"),
        ]),
        host_config: Some(HostConfig {
            auto_remove: Some(true),
            network_mode: Some(
                std::env::var("OTTERFLO_TEST_NETWORK")
                    .unwrap_or_else(|_| "otterflo_default".into()),
            ),
            ..Default::default()
        }),
        ..Default::default()
    };
    docker
        .create_container(
            Some(
                bollard::query_parameters::CreateContainerOptionsBuilder::default()
                    .name(&front)
                    .build(),
            ),
            body,
        )
        .await
        .expect("the front");
    docker
        .start_container(
            &front,
            None::<bollard::query_parameters::StartContainerOptions>,
        )
        .await
        .expect("the front starts");
    let provider = DockerProvider::new(
        engine.clone(),
        ProviderOptions {
            image: Some(SANDBOX_IMAGE.into()),
            command: Some(command(&["sleep", "86400"])),
            init: true,
            name_prefix: "otterflo-runner-test-".into(),
            egress_network: "otterflo-runner-test-egress".into(),
            limits: Limits {
                cpus: 2.0,
                memory_mb: 1536,
                pids: 512,
            },
            run_networks: Some(RunNetworks {
                attach: vec![(front.clone(), FRONT_HOST.into())],
                subnets: "10.215.0.0/16".into(),
            }),
            disk: Some(Disk::default()),
            ..Default::default()
        },
    );
    let sandbox = provider
        .create(CreateOptions {
            network: Some(SandboxNetwork::Internal),
            workdir: Some("/workspace".into()),
            ..Default::default()
        })
        .await
        .unwrap();
    let opened = proxy.open("run-tls");
    assert!(opened.proxy_url.starts_with("https://otterflo:ofi_"));
    // The test CA, for the front's certificate only: each tool's own setting.
    let mut vars = env(&opened.proxy_url, &[]);
    for (name, value) in [
        ("NODE_EXTRA_CA_CERTS", "/workspace/ca.pem"),
        ("PIP_CERT", "/workspace/bundle.pem"),
        ("SSL_CERT_FILE", "/workspace/bundle.pem"),
        ("CARGO_HTTP_CAINFO", "/workspace/bundle.pem"),
    ] {
        vars.insert(name.into(), value.into());
    }
    let run = |script: &str, seconds: u64| {
        let sandbox = sandbox.clone();
        let vars = vars.clone();
        let script = script.to_string();
        async move {
            sandbox
                .exec(
                    &command(&["sh", "-c", &script]),
                    ExecOptions {
                        cwd: Some("/workspace".into()),
                        env: vars,
                        timeout: Some(Duration::from_secs(seconds)),
                        ..Default::default()
                    },
                )
                .await
                .unwrap()
        }
    };
    let said = |out: &ExecResult| format!("{}\n{}", out.stdout_text(), out.stderr);
    let checked = async {
        sandbox
            .write_files(vec![SandboxFile::new("/workspace/ca.pem", ca.clone())])
            .await
            .unwrap();
        let bundle = run(
            "cat /etc/ssl/certs/ca-certificates.crt ca.pem > bundle.pem && echo ok",
            30,
        )
        .await;
        assert!(bundle.stdout_text().contains("ok"), "{}", said(&bundle));
        let mut results = Vec::new();
        for (tool, script) in [
            (
                "npm",
                "mkdir -p npm && cd npm && npm init -y >/dev/null && npm install --no-audit --no-fund left-pad@1.3.0 >/dev/null 2>&1 && test -f node_modules/left-pad/package.json && echo ok",
            ),
            (
                "pip",
                "python3 -m venv venv && venv/bin/pip install -q --disable-pip-version-check six==1.17.0 && echo ok",
            ),
            (
                "uv",
                "uv pip install -q --python venv/bin/python idna==3.10 && echo ok",
            ),
            (
                "cargo",
                "mkdir -p crate/src && cd crate && printf '[package]\\nname = \"probe\"\\nversion = \"0.1.0\"\\nedition = \"2021\"\\n\\n[dependencies]\\nitoa = \"=1.0.15\"\\n' > Cargo.toml && echo 'fn main() {}' > src/main.rs && cargo fetch -q && echo ok",
            ),
            ("pnpm", "cd npm && pnpm --version >/dev/null && echo ok"),
        ] {
            let out = run(script, 600).await;
            let ok = out.stdout_text().trim_end().ends_with("ok");
            eprintln!(
                "REGISTRY TLS {tool}: {}",
                if ok {
                    "ok".to_string()
                } else {
                    said(&out)
                        .lines()
                        .rev()
                        .take(4)
                        .collect::<Vec<_>>()
                        .join(" | ")
                }
            );
            results.push((tool, ok));
        }
        let failed: Vec<&str> = results
            .iter()
            .filter(|(_, ok)| !ok)
            .map(|(t, _)| *t)
            .collect();
        assert!(
            failed.is_empty(),
            "through an https proxy address: {failed:?}"
        );
    };
    let outcome = tokio::time::timeout(
        Duration::from_secs(1500),
        futures::FutureExt::catch_unwind(std::panic::AssertUnwindSafe(checked)),
    )
    .await;
    sandbox.stop().await.unwrap();
    stop_gateway(&docker, &front).await;
    proxy.stop();
    let _ = std::fs::remove_dir_all(&dir);
    if let Err(panic) = outcome.expect("the checks finish") {
        std::panic::resume_unwind(panic);
    }
}
