//! The workspace view on a server's host (contracts/run-locations.md, "The workspace's files
//! there"): in Docker the daemon can't run inside a sandbox (no device, no capability), so it
//! runs on the host, as `otterflo-view`, one per session, started by the view helper
//! (`view_helper.rs`, the root part). The session's sandbox bind-mounts the key's folder
//! (`<data dir>/views/<key>`) at `/view` with `rslave`, and the agent works in `/view/mnt`:
//!
//! - while the daemon is alive, the view's own modes apply (`allow_other`);
//! - when it dies the agent gets `ENOTCONN`, and once it is unmounted `EACCES` (the mount point
//!   is `0700`, `otterflo-view`'s): never an empty folder it could take for a workspace whose
//!   files were deleted. The runner's liveness check stops the run either way.
//! - The token file, the control socket, the chunk cache and the draft are on the host, outside
//!   the sandbox. The daemon reaches the runner's storage proxy on loopback.
//!
//! The parent folder, not the mount point, is what the sandbox mounts: under gVisor a mount made
//! later on a bind-mounted folder itself isn't seen (checked 2026-11-28), on its parent it is.

use crate::sandbox::BindMount;
use crate::view_helper::{Answer, Hole, KeyPaths, Layout, MountArgs, Request};
use crate::workspace_view::{MountSpec, ViewPlace, control_answer};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

/// Where the key's folder is in the sandbox.
pub const SANDBOX_VIEW: &str = "/view";
/// The view, in the sandbox: the daemon's mount point there.
pub const MOUNTPOINT: &str = "/view/mnt";

/// The agent's working folder in a server's view: a task run's folder under the mount.
pub fn workdir_for(folder: Option<&str>) -> String {
    match folder
        .map(|f| f.trim_matches('/'))
        .filter(|f| !f.is_empty())
    {
        Some(folder) => format!("{MOUNTPOINT}/{folder}"),
        None => MOUNTPOINT.to_string(),
    }
}

/// A server's views: its helper, where they live, and the storage proxy the daemons read through.
pub struct HostViews {
    pub helper: PathBuf,
    pub layout: Layout,
    pub proxy: Arc<crate::storage_proxy::StorageProxy>,
}

impl std::fmt::Debug for HostViews {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HostViews")
            .field("helper", &self.helper)
            .field("layout", &self.layout)
            .finish()
    }
}

impl HostViews {
    /// The views of a server whose view helper answers, with a storage proxy on loopback at
    /// `STORAGE_PROXY_PORT` (default 4312). None, saying why in the log, when the helper isn't
    /// there: runs then copy their folders in.
    pub async fn start(
        data_dir: &Path,
        helper: &Path,
        var: &dyn Fn(&str) -> Option<String>,
    ) -> Option<Arc<HostViews>> {
        match crate::view_helper::ask(helper, &Request::Hello, Duration::from_secs(5)).await {
            Ok(answer) if answer.ok => {}
            Ok(answer) => {
                tracing::warn!(
                    "WORKSPACE_VIEW=fuse: the view helper refused ({}), so runs copy their folders in",
                    answer.error.unwrap_or_default()
                );
                return None;
            }
            Err(why) => {
                tracing::warn!(
                    "WORKSPACE_VIEW=fuse: {why}, so runs copy their folders in. The install script sets it up (otterflo-view-helper.service)"
                );
                return None;
            }
        }
        let port = var("STORAGE_PROXY_PORT")
            .and_then(|p| p.parse::<u16>().ok())
            .filter(|p| *p != 0)
            .unwrap_or(crate::storage_proxy::DEFAULT_PORT);
        let options = crate::storage_proxy::StorageProxyOptions {
            host: "127.0.0.1".into(),
            port,
            public_url: format!("http://127.0.0.1:{port}/"),
        };
        match crate::storage_proxy::StorageProxy::start(options).await {
            Ok(proxy) => {
                tracing::info!(
                    "WORKSPACE_VIEW=fuse: coding agents' runs on this server mount the workspace view on its host"
                );
                Some(Arc::new(HostViews {
                    helper: helper.to_path_buf(),
                    layout: Layout::for_data_dir(data_dir),
                    proxy: Arc::new(proxy),
                }))
            }
            Err(error) => {
                tracing::warn!(
                    "WORKSPACE_VIEW=fuse: the storage proxy didn't start on 127.0.0.1:{port} ({error}), so runs copy their folders in"
                );
                None
            }
        }
    }

    /// The daemon's place for a key: a session's id, or a run's.
    pub fn place(&self, key: &str) -> HostPlace {
        HostPlace {
            helper: self.helper.clone(),
            key: key.to_string(),
            paths: self.layout.of(key),
        }
    }

    /// What a key's sandbox mounts: its folder, at `/view`.
    pub fn bind_for(&self, key: &str) -> BindMount {
        BindMount {
            source: self.layout.of(key).root.to_string_lossy().into_owned(),
            target: SANDBOX_VIEW.into(),
            read_only: false,
        }
    }

    /// Stops a key's daemon and removes its folders: a run's own once it ended, a session's
    /// once it is gone.
    pub async fn remove(&self, key: &str) {
        let asked = crate::view_helper::ask(
            &self.helper,
            &Request::Remove { key: key.into() },
            Duration::from_secs(30),
        )
        .await;
        match asked {
            Ok(answer) if answer.ok => {}
            Ok(answer) => tracing::warn!(
                "The workspace view {key} could not be removed: {}",
                answer.error.unwrap_or_default()
            ),
            Err(why) => tracing::warn!("The workspace view {key} could not be removed: {why}"),
        }
    }

    /// The keys that have a view on this host.
    pub fn keys(&self) -> Vec<String> {
        std::fs::read_dir(&self.layout.views)
            .map(|entries| {
                entries
                    .flatten()
                    .filter_map(|entry| entry.file_name().to_str().map(str::to_string))
                    .filter(|name| crate::view_helper::valid_key(name))
                    .collect()
            })
            .unwrap_or_default()
    }
}

/// One key's daemon, on the host.
pub struct HostPlace {
    helper: PathBuf,
    key: String,
    paths: KeyPaths,
}

impl HostPlace {
    async fn ask(&self, request: Request, timeout: Duration) -> Result<Answer, String> {
        crate::view_helper::ask(&self.helper, &request, timeout).await
    }

    async fn done(&self, request: Request, what: &str) -> Result<(), String> {
        let answer = self.ask(request, Duration::from_secs(30)).await?;
        if answer.ok {
            Ok(())
        } else {
            Err(format!(
                "{what}: {}",
                answer
                    .error
                    .unwrap_or_else(|| "the view helper said no".into())
            ))
        }
    }
}

/// The view's repo folders as the helper takes them: each one's path in the view and its mount's
/// id, the last part of the folder `workspace_view::hole_dir` names.
fn host_holes(holes: &[(String, String)]) -> Result<Vec<Hole>, String> {
    holes
        .iter()
        .map(|(path, dir)| {
            let mount = Path::new(dir)
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .filter(|name| crate::view_helper::valid_key(name))
                .ok_or_else(|| format!("The repo folder {path} has no repo mount to name it"))?;
            Ok(Hole {
                path: path.clone(),
                mount,
            })
        })
        .collect()
}

/// Writes a file the daemon reads: the runner's, readable by the folder's group (`0640`),
/// aside first, then in place.
fn write_shared(path: &Path, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    let fail = |error: std::io::Error| format!("{} couldn't be written ({error})", path.display());
    let aside = path.with_extension("new");
    let _ = std::fs::remove_file(&aside);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o640);
    }
    let mut file = options.open(&aside).map_err(fail)?;
    file.write_all(bytes).map_err(fail)?;
    file.sync_all().map_err(fail)?;
    std::fs::rename(&aside, path).map_err(fail)
}

#[async_trait::async_trait]
impl ViewPlace for HostPlace {
    async fn control(&self, args: &[&str], timeout: Duration) -> Result<serde_json::Value, String> {
        let Some(command) = args.first() else {
            return Err("no control request".into());
        };
        if args.len() > 1 {
            return Err(format!(
                "{command} with paths isn't asked of a view on a server"
            ));
        }
        let answer = self
            .ask(
                Request::Control {
                    key: self.key.clone(),
                    command: command.to_string(),
                    timeout_seconds: Some(timeout.as_secs().max(1)),
                },
                timeout + Duration::from_secs(5),
            )
            .await?;
        if let Some(error) = answer.error {
            return Err(error);
        }
        let output = answer.output.unwrap_or_default();
        control_answer(&output).ok_or_else(|| {
            format!(
                "the view's control socket didn't answer: {}",
                output.trim().chars().take(600).collect::<String>()
            )
        })
    }

    async fn setup(&self) -> Result<(), String> {
        self.done(
            Request::Prepare {
                key: self.key.clone(),
            },
            "The workspace view could not be set up on this server",
        )
        .await
    }

    async fn write_token(&self, token: Option<&str>) -> Result<(), String> {
        let body = match token {
            Some(token) => serde_json::json!({ "token": token })
                .to_string()
                .into_bytes(),
            None => Vec::new(),
        };
        write_shared(&self.paths.token, &body)
            .map_err(|e| format!("The workspace view's token could not be written: {e}"))
    }

    async fn write_map(&self, files: Vec<(&'static str, String)>) -> Result<(), String> {
        for name in ["AGENTS.md", "CLAUDE.md"] {
            let path = self.paths.map.join(name);
            match files.iter().find(|(given, _)| *given == name) {
                Some((_, text)) => write_shared(&path, text.as_bytes())
                    .map_err(|e| format!("The workspace map could not be written: {e}"))?,
                None => {
                    let _ = std::fs::remove_file(&path);
                }
            }
        }
        Ok(())
    }

    /// The helper makes each repo's folder on the host, named by its mount (the sandbox's own
    /// folder names aren't used). A new daemon takes them at mount; one mounted already, a
    /// session's, is given the new ones. No dependency cache comes in on a server.
    async fn holes(
        &self,
        holes: &[(String, String)],
        fresh: bool,
        _run_id: &str,
    ) -> Result<(), String> {
        if fresh {
            return Ok(());
        }
        for hole in host_holes(holes)? {
            let answer = self
                .ask(
                    Request::Hole {
                        key: self.key.clone(),
                        hole: hole.clone(),
                    },
                    Duration::from_secs(40),
                )
                .await?;
            let said = answer.error.clone().or_else(|| {
                answer
                    .output
                    .as_deref()
                    .and_then(control_answer)
                    .and_then(|value| {
                        value
                            .get("error")
                            .and_then(|e| e.as_str())
                            .map(str::to_string)
                    })
            });
            if let Some(error) = said.filter(|error| !error.contains("exists")) {
                return Err(format!(
                    "The repo folder {} could not be set up: {error}",
                    hole.path
                ));
            }
        }
        Ok(())
    }

    async fn start(&self, spec: &MountSpec) -> Result<(), String> {
        let mount = MountArgs {
            workspace_id: spec.workspace_id.clone(),
            storage_url: spec.storage_url.clone(),
            uid: spec.uid,
            gid: spec.gid,
            hide: spec.hide.clone(),
            // The first in the field every helper reads; a helper's further `write` paths beside
            // it. A root helper from before them keeps the agent to the first: never more.
            write_under: spec.write_under.first().cloned(),
            write_under_more: spec.write_under.iter().skip(1).cloned().collect(),
            holes: host_holes(&spec.holes)?,
        };
        let answer = self
            .ask(
                Request::Mount {
                    key: self.key.clone(),
                    mount,
                },
                Duration::from_secs(45),
            )
            .await?;
        if answer.ok {
            Ok(())
        } else {
            Err(format!(
                "The workspace view did not mount: {}",
                answer.error.unwrap_or_default()
            ))
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::view_helper::Helper;
    use crate::view_helper::tests::{FakeSystem, helper};

    /// A helper on a socket in a temporary folder, its machine a fake.
    async fn served(dir: &Path) -> (PathBuf, Arc<FakeSystem>) {
        let (mut helper, system) = helper();
        helper.layout.run = dir.join("run");
        let socket = dir.join("helper.sock");
        let listener = tokio::net::UnixListener::bind(&socket).unwrap();
        let helper: Arc<Helper> = Arc::new(helper);
        tokio::spawn(async move {
            use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
            while let Ok((stream, _)) = listener.accept().await {
                let helper = helper.clone();
                tokio::spawn(async move {
                    let (read, mut write) = stream.into_split();
                    let mut line = String::new();
                    BufReader::new(read).read_line(&mut line).await.unwrap();
                    let answer = helper
                        .handle(serde_json::from_str(line.trim()).unwrap())
                        .await;
                    write
                        .write_all(
                            format!("{}\n", serde_json::to_string(&answer).unwrap()).as_bytes(),
                        )
                        .await
                        .unwrap();
                });
            }
        });
        (socket, system)
    }

    fn temp(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("otterflo-host-view-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_agent_works_in_the_mount_under_view() {
        assert_eq!(workdir_for(None), "/view/mnt");
        assert_eq!(
            workdir_for(Some("/Marketing/Spring launch/")),
            "/view/mnt/Marketing/Spring launch"
        );
    }

    #[tokio::test]
    async fn mounts_through_the_helper_and_writes_the_token_and_map_itself() {
        let dir = temp("place");
        let (socket, system) = served(&dir).await;
        let mut layout = Layout::for_data_dir(Path::new("/var/lib/otterflo-runner"));
        layout.run = dir.join("run");
        let key = "5f0c3a1e-0000-4000-8000-000000000001";
        let place = HostPlace {
            helper: socket.clone(),
            key: key.into(),
            paths: layout.of(key),
        };
        place.setup().await.unwrap();
        // The runner's own folders here stand in for the helper's (a fake machine makes none).
        std::fs::create_dir_all(dir.join("run").join(key).join("map")).unwrap();
        place.write_token(Some("view-token")).await.unwrap();
        place
            .write_map(vec![("AGENTS.md", "# For this run".into())])
            .await
            .unwrap();
        let token = std::fs::read_to_string(dir.join("run").join(key).join("token.json")).unwrap();
        assert_eq!(token, r#"{"token":"view-token"}"#);
        assert!(dir.join("run").join(key).join("map/AGENTS.md").exists());
        assert!(!dir.join("run").join(key).join("map/CLAUDE.md").exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(dir.join("run").join(key).join("token.json"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(
                mode, 0o640,
                "the daemon reads it through the folder's group"
            );
        }
        let spec = MountSpec {
            workspace_id: "4d3c2b1a-0000-4000-8000-000000000001".into(),
            storage_url: "http://127.0.0.1:4312/".into(),
            uid: 1000,
            gid: 1000,
            hide: vec![],
            holes: vec![(
                "/Marketing/site".into(),
                crate::workspace_view::hole_dir("4c1f8f4e-1111-4000-8000-000000000001"),
            )],
            write_under: vec!["/Marketing".into()],
        };
        // A new daemon takes its repo folders at mount: nothing asked before it.
        place.holes(&spec.holes, true, "run-1").await.unwrap();
        place.start(&spec).await.unwrap();
        assert_eq!(system.started.lock().unwrap()[0].0, "otterflo-view");
        // Named by the repo mount, under the key's state on the host, not the sandbox's folder.
        let command = system.started.lock().unwrap()[0].1.join(" ");
        assert!(
            command.contains(&format!("--hole /Marketing/site=/var/lib/otterflo-view/{key}/repos/4c1f8f4e-1111-4000-8000-000000000001 ")),
            "{command}"
        );
        *system.control_output.lock().unwrap() = "{\"roots\":[\"r1\"]}\n".into();
        let answer = place
            .control(&["roots"], Duration::from_secs(2))
            .await
            .unwrap();
        assert_eq!(answer["roots"][0], "r1");
        let error = place
            .control(&["hole", "/Engineering/api", "/x"], Duration::from_secs(2))
            .await
            .unwrap_err();
        assert!(
            error.contains("isn't asked of a view on a server"),
            "{error}"
        );
        // A session's daemon, mounted already, is given a new repo's folder; one it has stays.
        *system.control_output.lock().unwrap() = "{\"ok\":true}\n".into();
        place
            .holes(
                &[(
                    "/Marketing/api".into(),
                    crate::workspace_view::hole_dir("4c1f8f4e-2222-4000-8000-000000000002"),
                )],
                false,
                "run-2",
            )
            .await
            .unwrap();
        assert!(
            system
                .ran
                .lock()
                .unwrap()
                .last()
                .unwrap()
                .join(" ")
                .contains(" hole --control ")
        );
        *system.control_output.lock().unwrap() =
            "{\"error\":\"/Marketing/api exists already\"}\n".into();
        place
            .holes(
                &[(
                    "/Marketing/api".into(),
                    crate::workspace_view::hole_dir("4c1f8f4e-2222-4000-8000-000000000002"),
                )],
                false,
                "run-3",
            )
            .await
            .unwrap();
        let error = place
            .holes(
                &[("/Engineering/api".into(), "/x/../..".into())],
                false,
                "run-4",
            )
            .await
            .unwrap_err();
        assert!(error.contains("no repo mount"), "{error}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn a_server_without_the_helper_copies() {
        let dir = temp("none");
        let views = HostViews::start(&dir, &dir.join("no-helper.sock"), &|_| None).await;
        assert!(views.is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
