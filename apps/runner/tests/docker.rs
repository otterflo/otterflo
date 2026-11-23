//! Real sandboxes through the Docker socket. Opt in: `OTTERFLO_RUNNER_DOCKER=1 cargo test -p
//! otterflo-runner --test docker`. Needs Docker and the busybox:1.37.0 image; the listing test
//! also needs the OpenCode sandbox image (make sandbox-image) for GNU find and sha256sum, and
//! skips without it. Containers are named otterflo-runner-test-* and are removed by each test.

use otterflo_runner::docker::{
    BollardEngine, DockerProvider, Engine, ProviderOptions, RunNetworks, docker_address,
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
            stderr: "err\n".into()
        }
    );
    let env = BTreeMap::from([("GREETING".to_string(), "Hello Priya".to_string())]);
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
        "Hello Priya from /work\n"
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
            SandboxFile::new("notes/plan.md", "# Plan for Marcus\n"),
            SandboxFile::new(deep.clone(), bytes.clone()),
        ])
        .await
        .unwrap();
    assert_eq!(
        sandbox.read_file("notes/plan.md").await.unwrap(),
        b"# Plan for Marcus\n"
    );
    assert_eq!(sandbox.read_file(&deep).await.unwrap(), bytes);
    assert!(sandbox.read_file("missing.txt").await.is_err());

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
            SandboxFile::new("notes/plan for Marcus.md", "# Plan\n"),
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
        listing.files["notes/plan for Marcus.md"],
        (7, sha256(b"# Plan\n"))
    );
    assert_eq!(listing.files["two\nlines.md"], (1, sha256(b"x")));
    assert_eq!(listing.unreadable, ["bad\u{fffd}.txt"]);
}
