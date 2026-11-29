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
//!   without a new sandbox. Under `runc` and `runsc`.

use otterflo_runner::docker::{
    BollardEngine, DockerProvider, HostReach, ProviderOptions, RunNetworks, docker_address,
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
            write_under: None,
        };
        let answer = ask(Request::Mount {
            key: key.clone(),
            mount: mount.clone(),
        })
        .await;
        assert!(answer.ok, "{answer:?}");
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
            mount,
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
    }
    served.abort();
    let _ = std::process::Command::new("umount")
        .args(["-l", &layout.views.to_string_lossy()])
        .status();
    let _ = std::fs::remove_dir_all(&base);
}
