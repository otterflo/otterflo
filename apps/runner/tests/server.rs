//! A runner installed on a server (contracts/run-locations.md, "A personal or team server"), on
//! a real Linux host with Docker, as root. Opt in: `OTTERFLO_RUNNER_SERVER=1 cargo test -p
//! otterflo-runner --test server -- --nocapture --test-threads=1`; `apps/runner/scripts/
//! e2b-server.sh` runs it on an E2B stand-in server (Debian 13, Docker, gVisor, bindfs).
//!
//! - **Networks:** a sandbox on its own `internal` network reaches the runner on the host only by
//!   its proxies' name, pinned to its network's gateway, through the relay there; not the
//!   internet, not the host's other addresses. Under `runc` and `runsc`; after a pause; and after
//!   the runner started again (a new relay for the woken sandbox).
//! - **The view on the host:** the view helper (as root, on its socket) makes `views` a shared
//!   mount and a key's folders, and starts the daemon as `otterflo-view`; the sandbox, made first,
//!   bind-mounts the key's folder with `rslave`. A stand-in daemon (bindfs, the kernel path the
//!   spikes used; `otterflo-fuse` itself is tested in its crate and on E2B) shows the files; when
//!   it dies the agent gets `ENOTCONN`, once unmounted `EACCES`, and a daemon started again is seen
//!   without a new sandbox. A task run's daemon writes only in its folder; a chat run's (its key a
//!   session's) gets the whole tree and no write folder. Under `runc` and `runsc`.
//! - **Repos** (contracts/run-locations.md, "Repos on a server"): a task's checkout in a sandbox
//!   on its own `internal` network, through the runner's registry proxy (one more name, by
//!   `CONNECT`) to the deployment's git proxy behind TLS (socat, with a test CA the image trusts),
//!   which takes the run's token by asking a stand-in of the API, holds the push for the API's card
//!   and pushes upstream (a bare repo on this host). Under `runc` and `runsc`.

use otterflo_runner::docker::{
    BollardEngine, Disk, DockerProvider, HostReach, ProviderOptions, RunNetworks, docker_address,
};
use otterflo_runner::host_reach::Relays;
use otterflo_runner::sandbox::{
    BindMount, CreateOptions, ExecOptions, Sandbox, SandboxNetwork, SandboxProvider, command,
};
use otterflo_runner::view_helper::{self, Helper, Host, Layout, MountArgs, Request};
use std::net::{IpAddr, Ipv4Addr};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

/// busybox, as `nobody`: an unprivileged user as the sandbox images' `agent` is (`e2b-server.sh`
/// builds it: `FROM busybox:1.37.0`, `USER 65534:65534`).
const IMAGE: &str = "otterflo-server-test:nobody";
/// Alpine with git, trusting the test CA, as `nobody` (`e2b-server.sh` builds it).
const GIT_IMAGE: &str = "otterflo-server-test:git";
/// Where `e2b-server.sh` leaves the test CA and the git proxy's front certificate.
const TLS_DIR: &str = "/root/otterflo-server-test-tls";
/// The deployment's git proxy as the API names it (the front certificate's name).
const GIT_HOST: &str = "git.otterflo.test";

fn enabled() -> bool {
    std::env::var("OTTERFLO_RUNNER_SERVER").as_deref() == Ok("1")
}

fn engine() -> Arc<BollardEngine> {
    Arc::new(BollardEngine::connect(&docker_address(None)).expect("Docker"))
}

fn provider(runtime: &str, host: Option<HostReach>) -> DockerProvider {
    DockerProvider::new(
        engine(),
        ProviderOptions {
            image: Some(IMAGE.into()),
            command: Some(command(&["sleep", "86400"])),
            init: true,
            name_prefix: "otterflo-server-test-".into(),
            egress_network: "otterflo-server-test-egress".into(),
            run_networks: host.map(|host| RunNetworks {
                attach: Vec::new(),
                subnets: "10.216.0.0/16".into(),
                host: Some(host),
            }),
            runtime: Some(runtime.into()),
            ..Default::default()
        },
    )
}

/// A command as the image's own, unprivileged user.
async fn run(sandbox: &dyn Sandbox, script: &str) -> String {
    let done = sandbox
        .exec(
            &command(&["sh", "-c", script]),
            ExecOptions {
                cwd: Some("/".into()),
                timeout: Some(Duration::from_secs(20)),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    format!("{}{}", done.stdout_text(), done.stderr)
        .trim()
        .to_string()
}

/// A stand-in proxy on the host's loopback: answers "proxy" to anything.
async fn proxy() -> u16 {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        while let Ok((mut stream, _)) = listener.accept().await {
            tokio::spawn(async move {
                let mut buf = [0u8; 1024];
                let _ = stream.read(&mut buf).await;
                let _ = stream
                    .write_all(b"HTTP/1.0 200 OK\r\ncontent-length: 5\r\n\r\nproxy")
                    .await;
            });
        }
    });
    port
}

/// This host's own address on its default route.
fn public_address() -> String {
    let out = std::process::Command::new("sh")
        .args([
            "-c",
            "ip -4 -o route get 1.1.1.1 | sed -n 's/.* src \\([0-9.]*\\).*/\\1/p'",
        ])
        .output()
        .unwrap();
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

#[tokio::test]
async fn sandboxes_reach_a_runner_on_the_host_by_name_only_through_their_gateway() {
    if !enabled() {
        return;
    }
    let port = proxy().await;
    let public = public_address();
    for runtime in ["runc", "runsc"] {
        let relays = Arc::new(Relays::new(vec![port], IpAddr::V4(Ipv4Addr::LOCALHOST)));
        let host = HostReach {
            names: vec!["models.otterflo.internal".into()],
            relays: relays.clone(),
        };
        let first = provider(runtime, Some(host.clone()));
        let sandbox = first
            .create(CreateOptions {
                network: Some(SandboxNetwork::Internal),
                ..Default::default()
            })
            .await
            .unwrap();
        let fetch = |url: String| format!("wget -q -T 3 -O- {url} 2>&1 || echo refused");
        let by_name = run(
            sandbox.as_ref(),
            &fetch(format!("http://models.otterflo.internal:{port}/")),
        )
        .await;
        println!("SERVER {runtime}: the runner by name: {by_name}");
        assert_eq!(by_name, "proxy", "{runtime}");
        for (what, url) in [
            ("the internet", "http://1.1.1.1/".to_string()),
            (
                "the host's public address",
                format!("http://{public}:{port}/"),
            ),
            ("the host's loopback", format!("http://127.0.0.1:{port}/")),
        ] {
            let got = run(sandbox.as_ref(), &fetch(url)).await;
            println!(
                "SERVER {runtime}: {what}: {}",
                if got.contains("proxy") {
                    "REACHED"
                } else {
                    "refused"
                }
            );
            assert!(!got.contains("proxy"), "{runtime} reached {what}");
        }
        // A session's sandbox, paused, then woken by a runner that started again: a new relay.
        sandbox.pause().await.unwrap();
        let id = sandbox.id().to_string();
        let restarted = Arc::new(Relays::new(vec![port], IpAddr::V4(Ipv4Addr::LOCALHOST)));
        relays.close_all();
        let again = provider(
            runtime,
            Some(HostReach {
                names: host.names.clone(),
                relays: restarted.clone(),
            }),
        );
        // The old process's relays are gone with it.
        drop(first);
        let woken = again.connect(&id).await.unwrap();
        let by_name = run(
            woken.as_ref(),
            &fetch(format!("http://models.otterflo.internal:{port}/")),
        )
        .await;
        println!("SERVER {runtime}: after a pause and a restart: {by_name}");
        assert_eq!(by_name, "proxy", "{runtime} after a restart");
        woken.stop().await.unwrap();
    }
}

/// A stand-in for `otterflo-fuse`: `mount` binds a fixture folder at the mount point with bindfs
/// (as the user the helper starts it as) and says it mounted; the control requests answer as the
/// daemon's would, and `unmount` unmounts.
const STAND_IN: &str = r#"#!/bin/sh
op=$1; shift
case "$op" in
mount)
  all="$*"
  uid=1000 gid=1000 control=""
  while [ $# -gt 1 ]; do
    case "$1" in
    --uid) uid=$2; shift 2 ;;
    --gid) gid=$2; shift 2 ;;
    --control) control=$2; shift 2 ;;
    --allow-other) shift ;;
    *) shift 2 ;;
    esac
  done
  mnt=$1
  echo "$mnt" > "$(dirname "$control")/mnt"
  echo "$all" > "$(dirname "$control")/args"
  bindfs -o allow_other --force-user="$uid" --force-group="$gid" "$FIXTURE" "$mnt" || exit 1
  echo '{"mounted":"'"$mnt"'","ms":1}'
  ;;
status) echo '{"status":"ok"}' ;;
roots) echo '{"roots":[]}' ;;
unmount)
  mnt=$(cat "$(dirname "$2")/mnt")
  fusermount3 -u "$mnt" && echo '{"unmounted":true}'
  ;;
esac
"#;

#[tokio::test]
async fn a_view_on_the_host_reaches_the_sandbox_and_fails_closed_when_it_dies() {
    if !enabled() {
        return;
    }
    let base = PathBuf::from(format!(
        "/var/lib/otterflo-server-test-{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&base);
    std::fs::create_dir_all(&base).unwrap();
    let chmod = |p: &Path, mode: &str| {
        assert!(
            std::process::Command::new("chmod")
                .args([mode, &p.to_string_lossy()])
                .status()
                .unwrap()
                .success()
        )
    };
    // As the install script leaves the data folder: 0711, so otterflo-view passes through.
    let data = base.join("data");
    std::fs::create_dir_all(&data).unwrap();
    chmod(&base, "0711");
    chmod(&data, "0711");
    // The fixture the stand-in shows: what a workspace's files would be.
    let fixture = base.join("fixture");
    std::fs::create_dir_all(fixture.join("Marketing")).unwrap();
    std::fs::write(fixture.join("Marketing/brief.md"), "hello from the view\n").unwrap();
    assert!(
        std::process::Command::new("chown")
            .args([
                "-R",
                "otterflo-view:otterflo-view",
                &fixture.to_string_lossy()
            ])
            .status()
            .unwrap()
            .success()
    );
    chmod(&fixture, "0755");
    let fuse = base.join("otterflo-fuse");
    std::fs::write(
        &fuse,
        STAND_IN.replace("$FIXTURE", &fixture.to_string_lossy()),
    )
    .unwrap();
    chmod(&fuse, "0755");
    let mut layout = Layout::for_data_dir(&data);
    layout.state = base.join("state");
    layout.run = base.join("run");
    layout.fuse = fuse;
    let helper = Arc::new(Helper {
        layout: layout.clone(),
        system: Arc::new(Host),
    });
    // A folder of its own, as /run/otterflo-view-helper is: serving makes it root:otterflo-runner 0750.
    let socket = base.join("helper").join("helper.sock");
    let served = tokio::spawn({
        let (helper, socket) = (helper.clone(), socket.clone());
        async move { view_helper::serve(helper, &socket).await }
    });
    for _ in 0..50 {
        if socket.exists() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let ask = |request: Request| {
        let socket = socket.clone();
        async move {
            view_helper::ask(&socket, &request, Duration::from_secs(30))
                .await
                .unwrap()
        }
    };
    let mountinfo = std::fs::read_to_string("/proc/self/mountinfo").unwrap();
    let shared = mountinfo.lines().any(|line| {
        line.contains(&format!(" {} ", layout.views.display())) && line.contains("shared:")
    });
    println!("SERVER views is a shared mount: {shared}");
    assert!(shared);

    for runtime in ["runc", "runsc"] {
        let key = format!(
            "5f0c3a1e-0000-4000-8000-00000000000{}",
            if runtime == "runc" { 1 } else { 2 }
        );
        let answer = ask(Request::Prepare { key: key.clone() }).await;
        assert!(answer.ok, "{answer:?}");
        let sandbox = provider(runtime, None)
            .create(CreateOptions {
                network: Some(SandboxNetwork::None),
                binds: vec![BindMount {
                    source: layout.of(&key).root.to_string_lossy().into_owned(),
                    target: "/view".into(),
                    read_only: false,
                }],
                ..Default::default()
            })
            .await
            .unwrap();
        let look = || run(sandbox.as_ref(), "cat /view/mnt/Marketing/brief.md 2>&1");
        let before = look().await;
        println!("SERVER {runtime}: before the daemon: {before}");
        assert!(before.contains("Permission denied"), "{runtime}: {before}");
        let mount = MountArgs {
            workspace_id: "4d3c2b1a-0000-4000-8000-000000000001".into(),
            storage_url: "http://127.0.0.1:4312/".into(),
            uid: 65534,
            gid: 65534,
            hide: vec![],
            write_under: Some("/Marketing".into()),
            write_under_more: vec![],
            holes: vec![],
        };
        let answer = ask(Request::Mount {
            key: key.clone(),
            mount: mount.clone(),
        })
        .await;
        assert!(answer.ok, "{answer:?}");
        let args = |key: &str| {
            std::fs::read_to_string(layout.of(key).daemon.join("args")).unwrap_or_default()
        };
        let daemon = layout.of(&key).daemon;
        assert!(
            args(&key).contains("--write-under /Marketing"),
            "args {:?}; {}: {}; log: {}",
            args(&key),
            daemon.display(),
            sh_on_host(&format!("ls -la {} 2>&1 || true", daemon.display())),
            std::fs::read_to_string(daemon.join("daemon.log")).unwrap_or_default()
        );
        let seen = look().await;
        println!("SERVER {runtime}: the daemon started after the sandbox: {seen}");
        assert_eq!(seen, "hello from the view", "{runtime}");
        let status = ask(Request::Control {
            key: key.clone(),
            command: "status".into(),
            timeout_seconds: Some(5),
        })
        .await;
        assert!(status.output.unwrap_or_default().contains("ok"));
        // The daemon dies: an error, never an empty folder.
        let mnt = layout.of(&key).mnt;
        let _ = std::process::Command::new("pkill")
            .args(["-KILL", "-f", &format!("bindfs.*{}", mnt.display())])
            .status();
        tokio::time::sleep(Duration::from_millis(500)).await;
        let dead = look().await;
        println!("SERVER {runtime}: the daemon killed: {dead}");
        assert!(dead.contains("not connected"), "{runtime}: {dead}");
        let answer = ask(Request::Stop { key: key.clone() }).await;
        assert!(answer.ok, "{answer:?}");
        let gone = look().await;
        println!("SERVER {runtime}: unmounted: {gone}");
        assert!(gone.contains("Permission denied"), "{runtime}: {gone}");
        // Started again: seen in the same sandbox.
        let answer = ask(Request::Mount {
            key: key.clone(),
            mount: mount.clone(),
        })
        .await;
        assert!(answer.ok, "{answer:?}");
        let again = look().await;
        println!("SERVER {runtime}: started again, the same sandbox: {again}");
        assert_eq!(again, "hello from the view", "{runtime}");
        sandbox.stop().await.unwrap();
        let answer = ask(Request::Remove { key: key.clone() }).await;
        assert!(answer.ok, "{answer:?}");
        assert!(!layout.of(&key).root.exists());

        // A chat run on a server (its storage tokens are a `view: true` runner's): the whole tree
        // at the top of the mount, where the agent works, and no write folder for the daemon.
        let chat = format!(
            "5f0c3a1e-0000-4000-8000-0000000000c{}",
            if runtime == "runc" { 1 } else { 2 }
        );
        let answer = ask(Request::Prepare { key: chat.clone() }).await;
        assert!(answer.ok, "{answer:?}");
        let sandbox = provider(runtime, None)
            .create(CreateOptions {
                network: Some(SandboxNetwork::None),
                binds: vec![BindMount {
                    source: layout.of(&chat).root.to_string_lossy().into_owned(),
                    target: "/view".into(),
                    read_only: false,
                }],
                ..Default::default()
            })
            .await
            .unwrap();
        let answer = ask(Request::Mount {
            key: chat.clone(),
            mount: MountArgs {
                write_under: None,
                ..mount.clone()
            },
        })
        .await;
        assert!(answer.ok, "{answer:?}");
        assert!(!args(&chat).contains("--write-under"), "{}", args(&chat));
        let workdir = otterflo_runner::host_view::workdir_for(None);
        let top = run(
            sandbox.as_ref(),
            &format!("cd {workdir} && ls && cat Marketing/brief.md"),
        )
        .await;
        println!(
            "SERVER {runtime}: a chat run's view, at {workdir}: {}",
            top.replace('\n', " | ")
        );
        assert_eq!(top, "Marketing\nhello from the view", "{runtime}");
        sandbox.stop().await.unwrap();
        let answer = ask(Request::Remove { key: chat.clone() }).await;
        assert!(answer.ok, "{answer:?}");
    }
    served.abort();
    let _ = std::process::Command::new("umount")
        .args(["-l", &layout.views.to_string_lossy()])
        .status();
    let _ = std::fs::remove_dir_all(&base);
}

/// The deployment's API as its git proxy calls it, for servers' runs: each run's repos (by run
/// id), the upstream (a bare repo on this host), the push card (allowed once), and the pushes.
async fn deployment_api(
    upstream: PathBuf,
    runs: Arc<std::sync::Mutex<std::collections::HashMap<String, serde_json::Value>>>,
    heard: Arc<std::sync::Mutex<Vec<(String, serde_json::Value)>>>,
) -> String {
    use serde_json::json;
    let app = axum::Router::new().fallback(
        move |method: axum::http::Method,
              uri: axum::http::Uri,
              headers: axum::http::HeaderMap,
              body: String| {
            let (upstream, runs, heard) = (upstream.clone(), runs.clone(), heard.clone());
            async move {
                assert_eq!(
                    headers.get("authorization").unwrap(),
                    "Bearer service-token-for-the-test"
                );
                let path = uri.path().to_string();
                let body: serde_json::Value = serde_json::from_str(&body).unwrap_or(json!(null));
                heard
                    .lock()
                    .unwrap()
                    .push((format!("{method} {path}"), body));
                let parts: Vec<&str> = path.trim_start_matches('/').split('/').collect();
                let run = parts.get(2).copied().unwrap_or_default().to_string();
                let answer = match (method.as_str(), parts.get(4).copied()) {
                    ("GET", Some("remote")) => match runs.lock().unwrap().get(&run) {
                        Some(found) => found.clone(),
                        None => {
                            return (
                                axum::http::StatusCode::NOT_FOUND,
                                json!({ "error": { "message": "Run not found." } }).to_string(),
                            );
                        }
                    },
                    ("POST", Some("upstream")) => json!({
                        "repo": "acme/app",
                        "upstreamUrl": upstream.display().to_string(),
                        "authorization": "Basic eC1hY2Nlc3MtdG9rZW46Z2hzX2Zha2U=",
                        "expiresAt": "2099-01-01T00:00:00Z",
                    }),
                    ("POST", Some("push-approval")) => {
                        json!({ "decision": "allow_once", "message": null, "expired": false })
                    }
                    _ => json!({}),
                };
                (axum::http::StatusCode::OK, answer.to_string())
            }
        },
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    url
}

fn free_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

fn sh_on_host(script: &str) -> String {
    let out = std::process::Command::new("sh")
        .args(["-c", script])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{script}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

#[tokio::test]
async fn a_servers_sandbox_checks_out_and_pushes_through_the_deployments_git_proxy() {
    use otterflo_runner::api::ApiClient;
    use otterflo_runner::git_proxy::{GitProxy, GitProxyOptions};
    use otterflo_runner::git_worktree;
    use otterflo_runner::protocol::RunContext;
    use otterflo_runner::registry_proxy::{RegistryProxy, RegistryProxyOptions};
    use serde_json::json;
    if !enabled() {
        return;
    }
    let base = PathBuf::from(format!(
        "/var/lib/otterflo-server-test-git-{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&base);
    std::fs::create_dir_all(&base).unwrap();
    // GitHub, as far as this test goes: a bare repo with one commit.
    sh_on_host(&format!(
        "cd {} && git init -q --bare -b main upstream.git && git init -q -b main seed && cd seed && printf '# App\\n' > README.md && git add -A && git -c user.name='Sam Taylor' -c user.email=sam@acme.example commit -q -m 'First commit' && git push -q ../upstream.git main",
        base.display()
    ));
    let upstream = base.join("upstream.git");
    let runs: Arc<std::sync::Mutex<std::collections::HashMap<String, serde_json::Value>>> =
        Arc::default();
    let heard: Arc<std::sync::Mutex<Vec<(String, serde_json::Value)>>> = Arc::default();
    let api_url = deployment_api(upstream.clone(), runs.clone(), heard.clone()).await;

    // The deployment: its git proxy, taking servers' runs' tokens from its API, behind TLS.
    let git = GitProxy::start(GitProxyOptions {
        host: "127.0.0.1".into(),
        port: 0,
        public_url: None,
        mirror_dir: base.join("mirrors"),
        fresh: Duration::from_millis(0),
    })
    .await
    .unwrap();
    git.take_servers_runs(Arc::new(
        ApiClient::new(&api_url, "service-token-for-the-test").unwrap(),
    ));
    let git_port = git.local_url().rsplit(':').next().unwrap().to_string();
    let tls = free_port();
    let mut front = std::process::Command::new("socat")
        .args([
            &format!(
                "OPENSSL-LISTEN:{tls},bind=127.0.0.1,reuseaddr,fork,cert={TLS_DIR}/front.pem,key={TLS_DIR}/front.key,verify=0"
            ),
            &format!("TCP:127.0.0.1:{git_port}"),
        ])
        .spawn()
        .expect("socat");

    // The server's runner: its registry proxy, which its sandboxes reach by name on their gateway.
    let registry_port = free_port();
    let registry = RegistryProxy::start(RegistryProxyOptions {
        host: "127.0.0.1".into(),
        port: registry_port,
        public_url: format!("http://models.otterflo.internal:{registry_port}"),
        no_proxy: vec!["models.otterflo.internal".into()],
        connect_to: std::collections::HashMap::from([(
            GIT_HOST.to_string(),
            std::net::SocketAddr::from(([127, 0, 0, 1], tls)),
        )]),
    })
    .await
    .unwrap();
    tokio::time::sleep(Duration::from_millis(300)).await;

    for (n, runtime) in ["runc", "runsc"].into_iter().enumerate() {
        let run_id = format!("6a1b2c3d-0000-4000-8000-00000000010{n}");
        let branch = format!("otterflo/DEV-1{n}-fix-the-readme");
        // As the API makes them: `ofg_` and 43 base64url characters.
        let token = format!("ofg_server-test-token-{n}{}", "x".repeat(24));
        let repos = json!([{
            "mountId": "7b2c3d4e-0000-4000-8000-000000000002", "path": "/Engineering/app", "repo": "acme/app",
            "baseBranch": "main", "branch": branch,
            "gitProxyUrl": format!("https://{GIT_HOST}/acme/app.git"), "gitToken": token,
            "author": { "name": "Claude Code for Alex Morgan", "email": "agents@otterflo.invalid" },
            "commitMessage": "DEV-1 Fix the readme",
        }]);
        runs.lock().unwrap().insert(
            run_id.clone(),
            json!({
                "runId": run_id, "runnerId": "9c0d1e2f-0000-4000-8000-000000000003",
                "workspaceId": "4d3c2b1a-0000-4000-8000-000000000001",
                "agent": { "id": "claude-code", "name": "Claude Code" },
                "person": { "userId": "u1", "name": "Alex Morgan" },
                "gitPush": null, "repos": repos,
            }),
        );
        let ctx = RunContext::parse(
            json!({
                "run": { "id": run_id, "workspaceId": "4d3c2b1a-0000-4000-8000-000000000001", "agent": { "id": "claude-code", "name": "Claude Code", "harness": "claude-code" }, "status": "queued" },
                "instruction": "Work on DEV-1.",
                "model": { "provider": "anthropic", "id": "m" },
                "mcp": { "url": "http://mcp", "token": "ofr_x" },
                "rules": {}, "budget": { "maxCostCents": 100, "maxMinutes": 30 },
                "person": { "userId": "u1", "name": "Alex Morgan" },
                "workspace": { "id": "4d3c2b1a-0000-4000-8000-000000000001", "name": "Acme" },
                "folder": "/Engineering",
                "repos": repos,
            })
            .to_string()
            .as_bytes(),
        )
        .unwrap();
        let relays = Arc::new(Relays::new(
            vec![registry_port],
            IpAddr::V4(Ipv4Addr::LOCALHOST),
        ));
        let provider = DockerProvider::new(
            engine(),
            ProviderOptions {
                image: Some(GIT_IMAGE.into()),
                command: Some(command(&["sleep", "86400"])),
                init: true,
                name_prefix: "otterflo-server-test-".into(),
                egress_network: "otterflo-server-test-egress".into(),
                run_networks: Some(RunNetworks {
                    attach: Vec::new(),
                    subnets: "10.216.0.0/16".into(),
                    host: Some(HostReach {
                        names: vec!["models.otterflo.internal".into()],
                        relays: relays.clone(),
                    }),
                }),
                runtime: Some(runtime.into()),
                disk: Some(Disk {
                    uid: 65534,
                    gid: 65534,
                    home: Some(("/home/agent".into(), 64)),
                    ..Disk::default()
                }),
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
        // The run's checkouts, as `Coding` makes them on a server.
        let mut checkouts = git_worktree::server_checkouts(&ctx).unwrap();
        let opened = registry.open_with_hosts(&run_id, &git_worktree::server_hosts(&checkouts));
        for route in checkouts.iter_mut().filter_map(|c| c.server.as_mut()) {
            route.proxy = Some(opened.proxy_url.clone());
        }
        git_worktree::register(&run_id, checkouts);
        let checked = git_worktree::check_out(sandbox.as_ref(), &run_id, "/workspace", None).await;
        println!("SERVER {runtime}: the checkout: {checked:?}");
        assert!(checked.is_ok(), "{runtime}: {checked:?}");
        let readme = run(sandbox.as_ref(), "cat /workspace/app/README.md").await;
        assert_eq!(readme, "# App", "{runtime}");
        // Without the registry proxy, the sandbox reaches no git proxy at all.
        let direct = run(
            sandbox.as_ref(),
            &format!("wget -q -T 3 -O- https://{GIT_HOST}/ 2>&1 || echo refused"),
        )
        .await;
        assert!(direct.contains("refused"), "{runtime}: {direct}");

        // The agent's work, committed and pushed at the run's end, after the API's card.
        run(
            sandbox.as_ref(),
            "printf 'Fixed.\\n' >> /workspace/app/README.md",
        )
        .await;
        let notes =
            git_worktree::finish(sandbox.as_ref(), &run_id, "/workspace", true, None, None).await;
        println!("SERVER {runtime}: the push: {notes:?}");
        assert!(notes.is_empty(), "{runtime}: {notes:?}");
        let subject = sh_on_host(&format!(
            "git --git-dir={} log -1 --format='%an|%s' refs/heads/{branch}",
            upstream.display()
        ));
        assert_eq!(
            subject, "Claude Code for Alex Morgan|DEV-1 Fix the readme",
            "{runtime}"
        );
        let heard_now = heard.lock().unwrap().clone();
        let of_run = |what: &str| {
            heard_now
                .iter()
                .filter(|(call, _)| call.contains(&run_id) && call.ends_with(what))
                .count()
        };
        // One question about the run for the checkout and the push, kept a minute.
        assert_eq!(of_run("/github/remote"), 1, "{runtime}: {heard_now:?}");
        assert_eq!(of_run("/github/push-approval"), 1, "{runtime}");
        assert_eq!(of_run("/github/pushes"), 1, "{runtime}");
        let card = heard_now
            .iter()
            .find(|(call, _)| call.contains(&run_id) && call.ends_with("/push-approval"))
            .unwrap()
            .1
            .clone();
        assert_eq!(card["title"], format!("Push 1 commit to {branch}"));
        println!(
            "SERVER {runtime}: checked out and pushed through the deployment's git proxy, one card: {}",
            card["title"]
        );
        registry.close(&run_id);
        git_worktree::forget(&run_id);
        sandbox.stop().await.unwrap();
        relays.close_all();
    }
    let _ = front.kill();
    let _ = front.wait();
    git.stop();
    let _ = std::fs::remove_dir_all(&base);
}
