//! `otterflo-runner view-helper`: the workspace view's root helper on a server (contracts/
//! run-locations.md, "The workspace's files there").
//!
//! On a server the view's daemon (`otterflo-fuse mount`) runs on the host, as `otterflo-view`,
//! one per session, mounted at `<data dir>/views/<key>/mnt`; the session's sandbox bind-mounts
//! `<data dir>/views/<key>` with `rslave`, so a daemon started again is seen there. The runner's
//! own service can't do the privileged part: it runs as `otterflo-runner` with
//! `NoNewPrivileges`, which keeps `fusermount3` (setuid) from working and any switch of user.
//! So this small service runs as root (`otterflo-view-helper.service`) and does only that:
//!
//! - at start, `views` becomes its own shared mount, as `rslave` needs;
//! - `prepare`: a key's folders, with their owners and modes: the mount point `0700`, owned by
//!   `otterflo-view`, so an unmounted view is `EACCES` for the agent, never an empty folder;
//! - `mount`: the daemon, as `otterflo-view`, from fields it checks, never a command line it is
//!   given: the storage proxy on loopback, the agent's ids, names to hide, where it may write;
//! - `control`: a request to the daemon's control socket (`0600`, the daemon's own), from a
//!   short list: `status`, `roots`, `changes`, `save-back`, `unmount`;
//! - `hole`: a repo folder for a daemon already mounted (a session's next run), at a folder the
//!   helper names itself, under the key's state (`repos/<mount id>`);
//! - `stop` and `remove`: unmount (lazily, so a stuck daemon can't hold it), then the key's
//!   folders.
//!
//! It answers one JSON line per connection on its socket (`0660`, the runner's group), and only
//! to root and the runner's user (`SO_PEERCRED`). The runner writes the daemon's token and map
//! files itself, in `/run/otterflo-view/<key>` (setgid `otterflo-view`, `2750`).

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

pub const SOCKET: &str = "/run/otterflo-view-helper/helper.sock";
pub const VIEW_USER: &str = "otterflo-view";
pub const RUNNER_USER: &str = "otterflo-runner";
/// How long a new daemon has to say it mounted.
const MOUNT_WAIT: Duration = Duration::from_secs(15);
/// The most a control request may take: save-back may take minutes.
const MAX_CONTROL: Duration = Duration::from_secs(30 * 60);

/// Where the helper keeps each key's view.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Layout {
    /// `<data dir>/views`: each key's folder, bind-mounted into its sandbox.
    pub views: PathBuf,
    /// The daemons' caches and drafts: `/var/lib/otterflo-view/<key>`.
    pub state: PathBuf,
    /// The token and map files the runner writes, and the daemons' sockets and logs:
    /// `/run/otterflo-view/<key>`.
    pub run: PathBuf,
    /// `otterflo-fuse`.
    pub fuse: PathBuf,
    pub view_user: String,
    pub runner_user: String,
}

impl Layout {
    pub fn for_data_dir(data_dir: &Path) -> Layout {
        Layout {
            views: data_dir.join("views"),
            state: PathBuf::from("/var/lib/otterflo-view"),
            run: PathBuf::from("/run/otterflo-view"),
            fuse: PathBuf::from("/usr/local/bin/otterflo-fuse"),
            view_user: VIEW_USER.into(),
            runner_user: RUNNER_USER.into(),
        }
    }

    pub fn of(&self, key: &str) -> KeyPaths {
        let run = self.run.join(key);
        KeyPaths {
            root: self.views.join(key),
            mnt: self.views.join(key).join("mnt"),
            state: self.state.join(key),
            repos: self.state.join(key).join("repos"),
            token: run.join("token.json"),
            map: run.join("map"),
            daemon: run.join("daemon"),
            control: run.join("daemon").join("control.sock"),
            log: run.join("daemon").join("daemon.log"),
            run,
        }
    }
}

/// One key's paths on the host.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KeyPaths {
    /// Bind-mounted into the sandbox.
    pub root: PathBuf,
    /// The daemon's mount point, under `root`.
    pub mnt: PathBuf,
    /// Its cache and draft.
    pub state: PathBuf,
    /// Its repo folders (holes), one per repo mount: `<state>/repos/<mount id>`.
    pub repos: PathBuf,
    /// The runner's files for it: the token and the map.
    pub run: PathBuf,
    pub token: PathBuf,
    pub map: PathBuf,
    /// The daemon's own: its socket and log.
    pub daemon: PathBuf,
    pub control: PathBuf,
    pub log: PathBuf,
}

/// A request to the helper.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "kebab-case")]
pub enum Request {
    /// Whether it answers, and its version.
    Hello,
    Prepare {
        key: String,
    },
    Mount {
        key: String,
        mount: MountArgs,
    },
    Control {
        key: String,
        command: String,
        #[serde(default)]
        timeout_seconds: Option<u64>,
    },
    /// A repo folder for the key's daemon, already mounted.
    Hole {
        key: String,
        hole: Hole,
    },
    Stop {
        key: String,
    },
    Remove {
        key: String,
    },
}

/// A repo folder in the view (contracts/workspace-view.md, "Repo folders"): its path there, and
/// its repo mount's id, which names its folder on the host.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Hole {
    pub path: String,
    pub mount: String,
}

impl Hole {
    fn check(&self) -> Result<(), String> {
        if !view_path(&self.path) || self.path == "/" {
            return Err("a hole's path must be an absolute view path below the top".into());
        }
        if !valid_key(&self.mount) {
            return Err("a hole's mount must be a repo mount's id".into());
        }
        Ok(())
    }
}

/// What a daemon is started with: everything else the helper decides.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MountArgs {
    pub workspace_id: String,
    /// The runner's storage proxy, on loopback.
    pub storage_url: String,
    /// The agent's user in the sandbox, on every entry.
    pub uid: u32,
    pub gid: u32,
    #[serde(default)]
    pub hide: Vec<String>,
    /// A task run's folder: changes only there. A helper's first `write` path.
    #[serde(default)]
    pub write_under: Option<String>,
    /// A helper's further `write` paths (contracts/agent-swarms.md, "Scope"): changes there too.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub write_under_more: Vec<String>,
    /// Its repos' folders.
    #[serde(default)]
    pub holes: Vec<Hole>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// A control request's output: the daemon's JSON line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

impl Answer {
    fn ok() -> Answer {
        Answer {
            ok: true,
            ..Answer::default()
        }
    }

    fn error(message: impl Into<String>) -> Answer {
        Answer {
            ok: false,
            error: Some(message.into()),
            ..Answer::default()
        }
    }
}

/// A key: a session's id or a run's, so a folder name and nothing else.
pub fn valid_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= 64 && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn plain_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name != "."
        && name != ".."
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
}

/// A view path: absolute, no `..`, no control characters.
fn view_path(path: &str) -> bool {
    path.starts_with('/')
        && path.len() <= 1024
        && !path.chars().any(char::is_control)
        && path
            .split('/')
            .all(|segment| segment != ".." && segment != ".")
}

fn loopback_url(url: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(url) else {
        return false;
    };
    url.scheme() == "http"
        && matches!(
            url.host_str(),
            Some("127.0.0.1") | Some("[::1]") | Some("localhost")
        )
        && url.port().is_some()
        && url.path() == "/"
        && url.query().is_none()
}

impl MountArgs {
    /// Err says which field can't be used.
    pub fn check(&self, view_uid: u32) -> Result<(), String> {
        if self.workspace_id.is_empty()
            || self.workspace_id.len() > 64
            || !self
                .workspace_id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-')
        {
            return Err("workspaceId isn't a workspace id".into());
        }
        if !loopback_url(&self.storage_url) {
            return Err("storageUrl must be the runner's storage proxy on loopback, such as http://127.0.0.1:4312".into());
        }
        for id in [self.uid, self.gid] {
            if id == 0 || id > i32::MAX as u32 || id == view_uid {
                return Err(
                    "uid and gid must be the agent's user's, never root's or the view's".into(),
                );
            }
        }
        if self.hide.len() > 16 || !self.hide.iter().all(|name| plain_name(name)) {
            return Err("hide takes up to 16 plain names".into());
        }
        if let Some(under) = &self.write_under
            && !view_path(under)
        {
            return Err("writeUnder must be an absolute view path".into());
        }
        if self.write_under_more.len() > 20
            || self.write_under.is_none() && !self.write_under_more.is_empty()
            || !self.write_under_more.iter().all(|under| view_path(under))
        {
            return Err(
                "writeUnderMore takes up to 20 absolute view paths, beside writeUnder".into(),
            );
        }
        if self.holes.len() > 32 {
            return Err("a view takes up to 32 repo folders".into());
        }
        for hole in &self.holes {
            hole.check()?;
        }
        Ok(())
    }
}

/// The control requests the runner may make.
pub const CONTROL_COMMANDS: [&str; 5] = ["status", "roots", "changes", "save-back", "unmount"];

/// The daemon's command: `otterflo-fuse mount …` for the key, as the helper starts it.
pub fn mount_command(layout: &Layout, key: &KeyPaths, args: &MountArgs) -> Vec<String> {
    let path = |p: &Path| p.to_string_lossy().into_owned();
    let mut command = vec![
        path(&layout.fuse),
        "mount".into(),
        "--workspace".into(),
        args.workspace_id.clone(),
        "--cache".into(),
        path(&key.state.join("cache")),
        "--draft".into(),
        path(&key.state.join("draft")),
        "--token-file".into(),
        path(&key.token),
        "--storage-url".into(),
        args.storage_url.clone(),
        "--uid".into(),
        args.uid.to_string(),
        "--gid".into(),
        args.gid.to_string(),
        "--allow-other".into(),
    ];
    for name in &args.hide {
        command.extend(["--hide".into(), name.clone()]);
    }
    for hole in &args.holes {
        command.extend([
            "--hole".into(),
            format!("{}={}", hole.path, path(&key.repos.join(&hole.mount))),
        ]);
    }
    for name in ["AGENTS.md", "CLAUDE.md"] {
        command.extend([
            "--virtual".into(),
            format!("{name}={}", path(&key.map.join(name))),
        ]);
    }
    for under in args.write_under.iter().chain(&args.write_under_more) {
        command.extend(["--write-under".into(), under.clone()]);
    }
    command.extend(["--control".into(), path(&key.control), path(&key.mnt)]);
    command
}

/// What the helper does to the machine: real on a server, recorded in tests.
#[async_trait::async_trait]
pub trait System: Send + Sync {
    /// A user's uid and gid.
    fn user(&self, name: &str) -> Option<(u32, u32)>;
    /// Makes a folder (and its parents, as root's `0755`), then sets its owner and mode.
    fn folder(&self, path: &Path, owner: (u32, u32), mode: u32) -> std::io::Result<()>;
    fn is_mount_point(&self, path: &Path) -> bool;
    /// Runs a command as root: its exit code and output.
    async fn run(&self, command: &[String], timeout: Duration) -> std::io::Result<(i32, String)>;
    /// Starts the daemon as `user`, detached, its output in `log`.
    async fn start(&self, user: &str, command: &[String], log: &Path) -> std::io::Result<()>;
    fn read(&self, path: &Path) -> String;
    fn remove_all(&self, path: &Path) -> std::io::Result<()>;
}

/// A user's uid and gid.
pub(crate) type Ids = (u32, u32);

pub struct Helper {
    pub layout: Layout,
    pub system: Arc<dyn System>,
}

impl Helper {
    fn ids(&self) -> Result<(Ids, Ids), String> {
        let view = self.system.user(&self.layout.view_user).ok_or_else(|| {
            format!(
                "there is no {} user: run the install script again",
                self.layout.view_user
            )
        })?;
        let runner = self.system.user(&self.layout.runner_user).ok_or_else(|| {
            format!(
                "there is no {} user: run the install script again",
                self.layout.runner_user
            )
        })?;
        Ok((view, runner))
    }

    /// At start: the folders above every key, and `views` its own shared mount.
    pub async fn setup(&self) -> Result<(), String> {
        let (view, runner) = self.ids()?;
        let io = |what: &str, error: std::io::Error| format!("{what}: {error}");
        self.system
            .folder(&self.layout.views, (0, 0), 0o711)
            .map_err(|e| io("views", e))?;
        self.system
            .folder(&self.layout.state, (view.0, view.1), 0o700)
            .map_err(|e| io("the view's state", e))?;
        self.system
            .folder(&self.layout.run, (0, runner.1), 0o750)
            .map_err(|e| io("the view's run folder", e))?;
        if !self.system.is_mount_point(&self.layout.views) {
            let views = self.layout.views.to_string_lossy().into_owned();
            let (code, out) = self
                .system
                .run(
                    &[
                        "mount".into(),
                        "--bind".into(),
                        views.clone(),
                        views.clone(),
                    ],
                    Duration::from_secs(10),
                )
                .await
                .map_err(|e| io("mount --bind", e))?;
            if code != 0 {
                return Err(format!("{views} couldn't be made a mount ({})", out.trim()));
            }
        }
        let views = self.layout.views.to_string_lossy().into_owned();
        let (code, out) = self
            .system
            .run(
                &["mount".into(), "--make-shared".into(), views.clone()],
                Duration::from_secs(10),
            )
            .await
            .map_err(|e| io("mount --make-shared", e))?;
        if code != 0 {
            return Err(format!("{views} couldn't be made shared ({})", out.trim()));
        }
        Ok(())
    }

    pub async fn handle(&self, request: Request) -> Answer {
        let key = match &request {
            Request::Hello => {
                return Answer {
                    version: Some(env!("CARGO_PKG_VERSION").into()),
                    ..Answer::ok()
                };
            }
            Request::Prepare { key }
            | Request::Mount { key, .. }
            | Request::Control { key, .. }
            | Request::Hole { key, .. }
            | Request::Stop { key }
            | Request::Remove { key } => key.clone(),
        };
        if !valid_key(&key) {
            return Answer::error("not a key: a session's or a run's id");
        }
        let paths = self.layout.of(&key);
        let done = match request {
            Request::Hello => unreachable!(),
            Request::Prepare { .. } => self.prepare(&paths),
            Request::Mount { mount, .. } => self.mount(&paths, &mount).await,
            Request::Control {
                command,
                timeout_seconds,
                ..
            } => {
                return self
                    .control(&paths, &command, timeout_seconds)
                    .await
                    .unwrap_or_else(Answer::error);
            }
            Request::Hole { hole, .. } => {
                return self.hole(&paths, &hole).await.unwrap_or_else(Answer::error);
            }
            Request::Stop { .. } => self.stop(&paths).await,
            Request::Remove { .. } => self.remove(&paths).await,
        };
        match done {
            Ok(()) => Answer::ok(),
            Err(error) => Answer::error(error),
        }
    }

    fn prepare(&self, paths: &KeyPaths) -> Result<(), String> {
        let (view, runner) = self.ids()?;
        let make = |path: &Path, owner: (u32, u32), mode: u32| {
            self.system
                .folder(path, owner, mode)
                .map_err(|e| format!("{} couldn't be made ({e})", path.display()))
        };
        // The daemon passes through the parents, whatever umask made them first: root's, `0711`.
        make(&self.layout.state, (0, 0), 0o711)?;
        make(&self.layout.run, (0, 0), 0o711)?;
        make(&paths.root, (0, 0), 0o755)?;
        // Unmounted, the agent gets EACCES here, never an empty folder.
        if !self.system.is_mount_point(&paths.mnt) {
            make(&paths.mnt, view, 0o700)?;
        }
        make(&paths.state, view, 0o700)?;
        make(&paths.state.join("cache"), view, 0o700)?;
        make(&paths.state.join("draft"), view, 0o700)?;
        make(&paths.repos, view, 0o700)?;
        // The runner writes the token and the map here; the daemon reads them (setgid group).
        make(&paths.run, (runner.0, view.1), 0o2750)?;
        make(&paths.map, (runner.0, view.1), 0o2750)?;
        make(&paths.daemon, view, 0o700)?;
        Ok(())
    }

    async fn mount(&self, paths: &KeyPaths, args: &MountArgs) -> Result<(), String> {
        let (view, _) = self.ids()?;
        args.check(view.0)?;
        if self.system.is_mount_point(&paths.mnt) {
            return Err("its view is mounted already: stop it first".into());
        }
        self.prepare(paths)?;
        for hole in &args.holes {
            self.system
                .folder(&paths.repos.join(&hole.mount), view, 0o700)
                .map_err(|e| format!("the repo folder {} couldn't be made ({e})", hole.path))?;
        }
        let command = mount_command(&self.layout, paths, args);
        self.system
            .start(&self.layout.view_user, &command, &paths.log)
            .await
            .map_err(|e| format!("the daemon didn't start ({e})"))?;
        let started = tokio::time::Instant::now();
        while started.elapsed() < MOUNT_WAIT {
            if self.system.read(&paths.log).contains("\"mounted\"") {
                return Ok(());
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        let log = self.system.read(&paths.log);
        let tail: String = log
            .chars()
            .rev()
            .take(1500)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        Err(format!("the daemon didn't mount: {}", tail.trim()))
    }

    async fn control(
        &self,
        paths: &KeyPaths,
        command: &str,
        timeout_seconds: Option<u64>,
    ) -> Result<Answer, String> {
        if !CONTROL_COMMANDS.contains(&command) {
            return Err(format!(
                "{command} isn't one of {}",
                CONTROL_COMMANDS.join(", ")
            ));
        }
        let timeout = Duration::from_secs(timeout_seconds.unwrap_or(10)).min(MAX_CONTROL);
        let (code, output) = self
            .system
            .run(
                &[
                    self.layout.fuse.to_string_lossy().into_owned(),
                    command.to_string(),
                    "--control".into(),
                    paths.control.to_string_lossy().into_owned(),
                ],
                timeout,
            )
            .await
            .map_err(|e| format!("the control request didn't run ({e})"))?;
        Ok(Answer {
            ok: code == 0,
            output: Some(output),
            ..Answer::default()
        })
    }

    /// A repo folder for a daemon already mounted: made on the host, then given to the daemon.
    async fn hole(&self, paths: &KeyPaths, hole: &Hole) -> Result<Answer, String> {
        let (view, _) = self.ids()?;
        hole.check()?;
        if !self.system.is_mount_point(&paths.mnt) {
            return Err("its view isn't mounted: a new daemon takes its holes at mount".into());
        }
        let dir = paths.repos.join(&hole.mount);
        self.system
            .folder(&dir, view, 0o700)
            .map_err(|e| format!("the repo folder {} couldn't be made ({e})", hole.path))?;
        let (code, output) = self
            .system
            .run(
                &[
                    self.layout.fuse.to_string_lossy().into_owned(),
                    "hole".into(),
                    "--control".into(),
                    paths.control.to_string_lossy().into_owned(),
                    hole.path.clone(),
                    dir.to_string_lossy().into_owned(),
                ],
                Duration::from_secs(30),
            )
            .await
            .map_err(|e| format!("the hole request didn't run ({e})"))?;
        Ok(Answer {
            ok: code == 0,
            output: Some(output),
            ..Answer::default()
        })
    }

    /// Unmounts the daemon: it ends with its mount.
    async fn stop(&self, paths: &KeyPaths) -> Result<(), String> {
        if !self.system.is_mount_point(&paths.mnt) {
            return Ok(());
        }
        let _ = self.control(paths, "unmount", Some(10)).await;
        if self.system.is_mount_point(&paths.mnt) {
            let mnt = paths.mnt.to_string_lossy().into_owned();
            let (code, out) = self
                .system
                .run(
                    &["umount".into(), "-l".into(), mnt],
                    Duration::from_secs(10),
                )
                .await
                .map_err(|e| format!("umount didn't run ({e})"))?;
            if code != 0 {
                return Err(format!("the view couldn't be unmounted ({})", out.trim()));
            }
        }
        Ok(())
    }

    /// Stops it and removes the key's folders: never while it is still mounted.
    async fn remove(&self, paths: &KeyPaths) -> Result<(), String> {
        self.stop(paths).await?;
        if self.system.is_mount_point(&paths.mnt) {
            return Err("the view is still mounted, so its folders stay".into());
        }
        for path in [&paths.root, &paths.state, &paths.run] {
            self.system
                .remove_all(path)
                .map_err(|e| format!("{} couldn't be removed ({e})", path.display()))?;
        }
        Ok(())
    }
}

// --- The real machine --------------------------------------------------------------------------

/// The server itself.
pub struct Host;

/// A user from `/etc/passwd`.
pub fn passwd_user(passwd: &str, name: &str) -> Option<(u32, u32)> {
    passwd.lines().find_map(|line| {
        let fields: Vec<&str> = line.split(':').collect();
        (fields.first() == Some(&name) && fields.len() > 3)
            .then(|| Some((fields[2].parse().ok()?, fields[3].parse().ok()?)))?
    })
}

/// Whether `path` is a mount point, from `/proc/self/mountinfo` (its fifth field, with `\040`
/// for spaces).
pub fn in_mountinfo(mountinfo: &str, path: &Path) -> bool {
    let wanted = path.to_string_lossy();
    mountinfo.lines().any(|line| {
        line.split(' ')
            .nth(4)
            .map(|point| point.replace("\\040", " "))
            .is_some_and(|point| point == wanted)
    })
}

#[async_trait::async_trait]
impl System for Host {
    fn user(&self, name: &str) -> Option<(u32, u32)> {
        passwd_user(&std::fs::read_to_string("/etc/passwd").ok()?, name)
    }

    fn folder(&self, path: &Path, owner: (u32, u32), mode: u32) -> std::io::Result<()> {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::create_dir_all(path)?;
            std::os::unix::fs::chown(path, Some(owner.0), Some(owner.1))?;
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))?;
        }
        #[cfg(not(unix))]
        let _ = (path, owner, mode);
        Ok(())
    }

    fn is_mount_point(&self, path: &Path) -> bool {
        std::fs::read_to_string("/proc/self/mountinfo").is_ok_and(|info| in_mountinfo(&info, path))
    }

    async fn run(&self, command: &[String], timeout: Duration) -> std::io::Result<(i32, String)> {
        let child = tokio::process::Command::new(&command[0])
            .args(&command[1..])
            .stdin(std::process::Stdio::null())
            .kill_on_drop(true)
            .output();
        match tokio::time::timeout(timeout, child).await {
            Ok(output) => {
                let output = output?;
                let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
                text.push_str(&String::from_utf8_lossy(&output.stderr));
                Ok((output.status.code().unwrap_or(-1), text))
            }
            Err(_) => Ok((-1, format!("no answer within {} s", timeout.as_secs()))),
        }
    }

    async fn start(&self, user: &str, command: &[String], log: &Path) -> std::io::Result<()> {
        // runuser sets the user's groups too; setsid -f leaves it running on its own, so the
        // daemons outlive a restart of this helper.
        let log_file = std::fs::File::create(log)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(log, std::fs::Permissions::from_mode(0o600))?;
            if let Some((uid, gid)) = self.user(user) {
                std::os::unix::fs::chown(log, Some(uid), Some(gid))?;
            }
        }
        let mut full = vec![
            "setsid".to_string(),
            "-f".into(),
            "runuser".into(),
            "-u".into(),
            user.to_string(),
            "--".into(),
        ];
        full.extend(command.iter().cloned());
        let status = tokio::process::Command::new(&full[0])
            .args(&full[1..])
            .stdin(std::process::Stdio::null())
            .stdout(log_file.try_clone()?)
            .stderr(log_file)
            .status()
            .await?;
        if status.success() {
            Ok(())
        } else {
            Err(std::io::Error::other(format!("setsid answered {status}")))
        }
    }

    fn read(&self, path: &Path) -> String {
        std::fs::read_to_string(path).unwrap_or_default()
    }

    fn remove_all(&self, path: &Path) -> std::io::Result<()> {
        match std::fs::remove_dir_all(path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error),
        }
    }
}

/// Serves the helper's socket until the process is told to stop. Root and the runner's user
/// only.
#[cfg(unix)]
pub async fn serve(helper: Arc<Helper>, socket: &Path) -> anyhow::Result<()> {
    use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
    let (_, runner) = helper.ids().map_err(anyhow::Error::msg)?;
    helper.setup().await.map_err(anyhow::Error::msg)?;
    if let Some(dir) = socket.parent() {
        helper
            .system
            .folder(dir, (0, runner.1), 0o750)
            .map_err(|e| anyhow::anyhow!("{}: {e}", dir.display()))?;
    }
    let _ = std::fs::remove_file(socket);
    let listener = tokio::net::UnixListener::bind(socket)?;
    {
        use std::os::unix::fs::PermissionsExt;
        std::os::unix::fs::chown(socket, Some(0), Some(runner.1))?;
        std::fs::set_permissions(socket, std::fs::Permissions::from_mode(0o660))?;
    }
    let runner_uid = helper
        .system
        .user(&helper.layout.runner_user)
        .map(|(uid, _)| uid);
    tracing::info!("The view helper listens on {}", socket.display());
    loop {
        let (stream, _) = listener.accept().await?;
        let peer = stream.peer_cred().ok().map(|cred| cred.uid());
        if !(peer == Some(0) || (peer.is_some() && peer == runner_uid)) {
            continue;
        }
        let helper = helper.clone();
        tokio::spawn(async move {
            let (read, mut write) = stream.into_split();
            let mut line = String::new();
            let mut reader = BufReader::new(read.take(64 * 1024));
            if reader.read_line(&mut line).await.is_err() {
                return;
            }
            let answer = match serde_json::from_str::<Request>(line.trim()) {
                Ok(request) => helper.handle(request).await,
                Err(_) => Answer::error("not a request"),
            };
            let mut text = serde_json::to_string(&answer).unwrap_or_default();
            text.push('\n');
            let _ = write.write_all(text.as_bytes()).await;
        });
    }
}

/// Asks the helper once.
#[cfg(unix)]
pub async fn ask(socket: &Path, request: &Request, timeout: Duration) -> Result<Answer, String> {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    let asked = async {
        let mut stream = tokio::net::UnixStream::connect(socket).await.map_err(|e| {
            format!(
                "the view helper at {} doesn't answer ({e})",
                socket.display()
            )
        })?;
        let mut line = serde_json::to_string(request).map_err(|e| e.to_string())?;
        line.push('\n');
        stream
            .write_all(line.as_bytes())
            .await
            .map_err(|e| e.to_string())?;
        let mut answer = String::new();
        BufReader::new(stream)
            .read_line(&mut answer)
            .await
            .map_err(|e| e.to_string())?;
        serde_json::from_str::<Answer>(answer.trim())
            .map_err(|_| "the view helper's answer can't be read".to_string())
    };
    match tokio::time::timeout(timeout, asked).await {
        Ok(answer) => answer,
        Err(_) => Err(format!(
            "the view helper didn't answer within {} s",
            timeout.as_secs()
        )),
    }
}

/// `otterflo-runner view-helper [--data-dir <dir>]`.
#[cfg(unix)]
pub async fn main(args: &[String]) -> anyhow::Result<()> {
    let mut data_dir = PathBuf::from(crate::cli::layout::INSTALLED_DATA_DIR);
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        match arg.as_str() {
            "--data-dir" => {
                data_dir = PathBuf::from(
                    rest.next()
                        .ok_or_else(|| anyhow::anyhow!("--data-dir needs a folder"))?,
                )
            }
            other => anyhow::bail!("{other} isn't an option of view-helper"),
        }
    }
    let helper = Arc::new(Helper {
        layout: Layout::for_data_dir(&data_dir),
        system: Arc::new(Host),
    });
    serve(helper, Path::new(SOCKET)).await
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::collections::{HashMap, HashSet};
    use std::sync::Mutex;

    /// A machine the helper only records changes to.
    #[derive(Default)]
    pub struct FakeSystem {
        pub folders: Mutex<HashMap<PathBuf, (Ids, u32)>>,
        pub mounted: Mutex<HashSet<PathBuf>>,
        pub ran: Mutex<Vec<Vec<String>>>,
        pub started: Mutex<Vec<(String, Vec<String>)>>,
        pub logs: Mutex<HashMap<PathBuf, String>>,
        pub removed: Mutex<Vec<PathBuf>>,
        /// What a started daemon writes to its log.
        pub mounts: Mutex<bool>,
        /// A control request's output.
        pub control_output: Mutex<String>,
    }

    #[async_trait::async_trait]
    impl System for FakeSystem {
        fn user(&self, name: &str) -> Option<(u32, u32)> {
            match name {
                VIEW_USER => Some((997, 997)),
                RUNNER_USER => Some((998, 998)),
                _ => None,
            }
        }
        fn folder(&self, path: &Path, owner: (u32, u32), mode: u32) -> std::io::Result<()> {
            self.folders
                .lock()
                .unwrap()
                .insert(path.to_path_buf(), (owner, mode));
            Ok(())
        }
        fn is_mount_point(&self, path: &Path) -> bool {
            self.mounted.lock().unwrap().contains(path)
        }
        async fn run(
            &self,
            command: &[String],
            _timeout: Duration,
        ) -> std::io::Result<(i32, String)> {
            self.ran.lock().unwrap().push(command.to_vec());
            let mut mounted = self.mounted.lock().unwrap();
            match command.get(1).map(String::as_str) {
                Some("--bind") => {
                    mounted.insert(PathBuf::from(&command[2]));
                }
                Some("-l") => {
                    mounted.remove(Path::new(&command[2]));
                }
                // The daemon's control socket: it unmounts itself.
                Some("unmount") => mounted.retain(|p| !p.ends_with("mnt")),
                _ => {}
            }
            drop(mounted);
            Ok((0, self.control_output.lock().unwrap().clone()))
        }
        async fn start(&self, user: &str, command: &[String], log: &Path) -> std::io::Result<()> {
            self.started
                .lock()
                .unwrap()
                .push((user.into(), command.to_vec()));
            if *self.mounts.lock().unwrap() {
                self.logs
                    .lock()
                    .unwrap()
                    .insert(log.to_path_buf(), "{\"mounted\":\"/x\",\"ms\":3}\n".into());
                self.mounted
                    .lock()
                    .unwrap()
                    .insert(PathBuf::from(command.last().unwrap()));
            } else {
                self.logs
                    .lock()
                    .unwrap()
                    .insert(log.to_path_buf(), "error: no /dev/fuse\n".into());
            }
            Ok(())
        }
        fn read(&self, path: &Path) -> String {
            self.logs
                .lock()
                .unwrap()
                .get(path)
                .cloned()
                .unwrap_or_default()
        }
        fn remove_all(&self, path: &Path) -> std::io::Result<()> {
            self.removed.lock().unwrap().push(path.to_path_buf());
            Ok(())
        }
    }

    pub fn helper() -> (Helper, Arc<FakeSystem>) {
        let system = Arc::new(FakeSystem {
            mounts: Mutex::new(true),
            ..Default::default()
        });
        (
            Helper {
                layout: Layout::for_data_dir(Path::new("/var/lib/otterflo-runner")),
                system: system.clone(),
            },
            system,
        )
    }

    const KEY: &str = "5f0c3a1e-0000-4000-8000-000000000001";

    pub fn args() -> MountArgs {
        MountArgs {
            workspace_id: "4d3c2b1a-0000-4000-8000-000000000001".into(),
            storage_url: "http://127.0.0.1:4312/".into(),
            uid: 1000,
            gid: 1000,
            hide: vec![".claude".into(), ".mcp.json".into()],
            write_under: Some("/Marketing/Spring launch".into()),
            write_under_more: Vec::new(),
            holes: vec![Hole {
                path: "/Marketing/Spring launch/site".into(),
                mount: "4c1f8f4e-1111-4000-8000-000000000001".into(),
            }],
        }
    }

    #[tokio::test]
    async fn makes_views_a_shared_mount_and_each_keys_folders_with_their_owners() {
        let (helper, system) = helper();
        helper.setup().await.unwrap();
        let ran = system.ran.lock().unwrap().clone();
        assert_eq!(
            ran,
            vec![
                vec![
                    "mount",
                    "--bind",
                    "/var/lib/otterflo-runner/views",
                    "/var/lib/otterflo-runner/views"
                ],
                vec!["mount", "--make-shared", "/var/lib/otterflo-runner/views"],
            ]
        );
        assert_eq!(
            helper.handle(Request::Prepare { key: KEY.into() }).await,
            Answer::ok()
        );
        let folders = system.folders.lock().unwrap().clone();
        let at = |p: &str| folders[Path::new(p)];
        assert_eq!(at("/var/lib/otterflo-runner/views"), ((0, 0), 0o711));
        assert_eq!(
            at(&format!("/var/lib/otterflo-runner/views/{KEY}")),
            ((0, 0), 0o755)
        );
        assert_eq!(
            at(&format!("/var/lib/otterflo-runner/views/{KEY}/mnt")),
            ((997, 997), 0o700),
            "unmounted, EACCES for the agent"
        );
        assert_eq!(
            at(&format!("/run/otterflo-view/{KEY}")),
            ((998, 997), 0o2750)
        );
        assert_eq!(
            at(&format!("/run/otterflo-view/{KEY}/daemon")),
            ((997, 997), 0o700)
        );
        assert_eq!(
            at(&format!("/var/lib/otterflo-view/{KEY}/draft")),
            ((997, 997), 0o700)
        );
        assert_eq!(
            at(&format!("/var/lib/otterflo-view/{KEY}/repos")),
            ((997, 997), 0o700)
        );
        // Their parents, whatever umask made them: the daemon passes through.
        assert_eq!(at("/var/lib/otterflo-view"), ((0, 0), 0o711));
        assert_eq!(at("/run/otterflo-view"), ((0, 0), 0o711));
    }

    #[tokio::test]
    async fn starts_the_daemon_as_otterflo_view_from_fields_it_checks() {
        let (helper, system) = helper();
        let answer = helper
            .handle(Request::Mount {
                key: KEY.into(),
                mount: args(),
            })
            .await;
        assert_eq!(answer, Answer::ok());
        let started = system.started.lock().unwrap().clone();
        assert_eq!(started[0].0, "otterflo-view");
        let command = started[0].1.join(" ");
        assert_eq!(
            command,
            format!(
                "/usr/local/bin/otterflo-fuse mount --workspace 4d3c2b1a-0000-4000-8000-000000000001 --cache /var/lib/otterflo-view/{KEY}/cache --draft /var/lib/otterflo-view/{KEY}/draft --token-file /run/otterflo-view/{KEY}/token.json --storage-url http://127.0.0.1:4312/ --uid 1000 --gid 1000 --allow-other --hide .claude --hide .mcp.json --hole /Marketing/Spring launch/site=/var/lib/otterflo-view/{KEY}/repos/4c1f8f4e-1111-4000-8000-000000000001 --virtual AGENTS.md=/run/otterflo-view/{KEY}/map/AGENTS.md --virtual CLAUDE.md=/run/otterflo-view/{KEY}/map/CLAUDE.md --write-under /Marketing/Spring launch --control /run/otterflo-view/{KEY}/daemon/control.sock /var/lib/otterflo-runner/views/{KEY}/mnt"
            )
        );
        // Each repo's folder, the view's own, before the daemon starts.
        assert_eq!(
            system.folders.lock().unwrap()[&PathBuf::from(format!(
                "/var/lib/otterflo-view/{KEY}/repos/4c1f8f4e-1111-4000-8000-000000000001"
            ))],
            ((997, 997), 0o700)
        );
        // Mounted already: not a second daemon.
        let again = helper
            .handle(Request::Mount {
                key: KEY.into(),
                mount: args(),
            })
            .await;
        assert!(again.error.unwrap().contains("mounted already"));
    }

    #[tokio::test]
    async fn refuses_what_it_wasnt_built_for() {
        let (helper, system) = helper();
        let mount = |change: fn(&mut MountArgs)| {
            let mut args = args();
            change(&mut args);
            Request::Mount {
                key: KEY.into(),
                mount: args,
            }
        };
        let cases: Vec<(Request, &str)> = vec![
            (
                Request::Prepare {
                    key: "../etc".into(),
                },
                "not a key",
            ),
            (Request::Prepare { key: "a/b".into() }, "not a key"),
            (
                mount(|a| a.storage_url = "http://storage.example:4312/".into()),
                "loopback",
            ),
            (
                mount(|a| a.storage_url = "file:///etc/shadow".into()),
                "loopback",
            ),
            (mount(|a| a.uid = 0), "never root"),
            (mount(|a| a.gid = 997), "never root"),
            (mount(|a| a.hide = vec!["../x".into()]), "plain names"),
            (mount(|a| a.hide = vec!["a b".into()]), "plain names"),
            (
                mount(|a| a.write_under = Some("/Marketing/../Finance".into())),
                "absolute view path",
            ),
            (
                mount(|a| a.write_under_more = vec!["Marketing/copy".into()]),
                "writeUnderMore",
            ),
            (
                mount(|a| {
                    a.write_under = None;
                    a.write_under_more = vec!["/Marketing/copy".into()];
                }),
                "writeUnderMore",
            ),
            (
                mount(|a| a.workspace_id = "x; rm -rf /".into()),
                "workspace id",
            ),
            (
                Request::Control {
                    key: KEY.into(),
                    command: "discard-all".into(),
                    timeout_seconds: None,
                },
                "isn't one of",
            ),
            (
                mount(|a| a.holes[0].mount = "../../etc".into()),
                "repo mount's id",
            ),
            (mount(|a| a.holes[0].path = "/".into()), "below the top"),
            (
                mount(|a| a.holes[0].path = "/Marketing/../Finance".into()),
                "below the top",
            ),
            (
                Request::Hole {
                    key: KEY.into(),
                    hole: Hole {
                        path: "/Marketing/site".into(),
                        mount: "m/../../x".into(),
                    },
                },
                "repo mount's id",
            ),
        ];
        for (request, says) in cases {
            let answer = helper.handle(request.clone()).await;
            assert!(!answer.ok, "{request:?}");
            let error = answer.error.unwrap();
            assert!(error.contains(says), "{request:?}: {error}");
        }
        assert!(system.started.lock().unwrap().is_empty(), "started nothing");
    }

    /// A session's next run with a new repo: the folder is made on the host, then given to the
    /// daemon mounted already; with no daemon, it waits for the next mount.
    #[tokio::test]
    async fn gives_a_mounted_daemon_a_new_repo_folder_it_names_itself() {
        let (helper, system) = helper();
        let hole = Hole {
            path: "/Marketing/Spring launch/api".into(),
            mount: "4c1f8f4e-2222-4000-8000-000000000002".into(),
        };
        let early = helper
            .handle(Request::Hole {
                key: KEY.into(),
                hole: hole.clone(),
            })
            .await;
        assert!(early.error.unwrap().contains("isn't mounted"));
        helper
            .handle(Request::Mount {
                key: KEY.into(),
                mount: args(),
            })
            .await;
        *system.control_output.lock().unwrap() = "{\"ok\":true}\n".into();
        let answer = helper
            .handle(Request::Hole {
                key: KEY.into(),
                hole,
            })
            .await;
        assert!(answer.ok, "{answer:?}");
        let dir =
            format!("/var/lib/otterflo-view/{KEY}/repos/4c1f8f4e-2222-4000-8000-000000000002");
        assert_eq!(
            system.folders.lock().unwrap()[&PathBuf::from(&dir)],
            ((997, 997), 0o700)
        );
        assert_eq!(
            system.ran.lock().unwrap().last().unwrap().join(" "),
            format!(
                "/usr/local/bin/otterflo-fuse hole --control /run/otterflo-view/{KEY}/daemon/control.sock /Marketing/Spring launch/api {dir}"
            )
        );
    }

    #[tokio::test]
    async fn says_why_a_daemon_didnt_mount() {
        let (helper, system) = helper();
        *system.mounts.lock().unwrap() = false;
        tokio::time::pause();
        let answer = helper
            .handle(Request::Mount {
                key: KEY.into(),
                mount: args(),
            })
            .await;
        let error = answer.error.unwrap();
        assert!(
            error.contains("didn't mount: error: no /dev/fuse"),
            "{error}"
        );
    }

    #[tokio::test]
    async fn relays_a_control_request_and_unmounts_before_removing_anything() {
        let (helper, system) = helper();
        helper
            .handle(Request::Mount {
                key: KEY.into(),
                mount: args(),
            })
            .await;
        *system.control_output.lock().unwrap() = "{\"roots\":[]}\n".into();
        let answer = helper
            .handle(Request::Control {
                key: KEY.into(),
                command: "roots".into(),
                timeout_seconds: Some(5),
            })
            .await;
        assert_eq!(answer.output.as_deref(), Some("{\"roots\":[]}\n"));
        assert_eq!(
            system.ran.lock().unwrap().last().unwrap().join(" "),
            format!(
                "/usr/local/bin/otterflo-fuse roots --control /run/otterflo-view/{KEY}/daemon/control.sock"
            )
        );
        assert_eq!(
            helper.handle(Request::Remove { key: KEY.into() }).await,
            Answer::ok()
        );
        let mnt = PathBuf::from(format!("/var/lib/otterflo-runner/views/{KEY}/mnt"));
        assert!(!system.mounted.lock().unwrap().contains(&mnt));
        assert_eq!(
            *system.removed.lock().unwrap(),
            vec![
                PathBuf::from(format!("/var/lib/otterflo-runner/views/{KEY}")),
                PathBuf::from(format!("/var/lib/otterflo-view/{KEY}")),
                PathBuf::from(format!("/run/otterflo-view/{KEY}")),
            ]
        );
    }

    #[test]
    fn reads_users_and_mount_points() {
        assert_eq!(
            passwd_user(
                "root:x:0:0::/root:/bin/sh\notterflo-view:x:997:996::/:/usr/sbin/nologin\n",
                "otterflo-view"
            ),
            Some((997, 996))
        );
        assert_eq!(
            passwd_user("root:x:0:0::/root:/bin/sh\n", "otterflo-view"),
            None
        );
        let info = "36 35 98:0 / /var/lib/otterflo-runner/views rw,relatime shared:2 - ext4 /dev/vda rw\n37 36 0:44 / /var/lib/otterflo-runner/views/s\\0401/mnt rw - fuse.otterflo otterflo rw\n";
        assert!(in_mountinfo(
            info,
            Path::new("/var/lib/otterflo-runner/views")
        ));
        assert!(in_mountinfo(
            info,
            Path::new("/var/lib/otterflo-runner/views/s 1/mnt")
        ));
        assert!(!in_mountinfo(info, Path::new("/var/lib/otterflo-runner")));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn answers_on_its_socket_one_line_a_request() {
        let (helper, _) = helper();
        let dir = std::env::temp_dir().join(format!("otterflo-helper-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let socket = dir.join("helper.sock");
        let listener = tokio::net::UnixListener::bind(&socket).unwrap();
        let helper = Arc::new(helper);
        tokio::spawn(async move {
            use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
            while let Ok((stream, _)) = listener.accept().await {
                let (read, mut write) = stream.into_split();
                let mut line = String::new();
                BufReader::new(read).read_line(&mut line).await.unwrap();
                let answer = helper
                    .handle(serde_json::from_str(line.trim()).unwrap())
                    .await;
                write
                    .write_all(format!("{}\n", serde_json::to_string(&answer).unwrap()).as_bytes())
                    .await
                    .unwrap();
            }
        });
        let answer = ask(&socket, &Request::Hello, Duration::from_secs(5))
            .await
            .unwrap();
        assert!(answer.ok);
        assert_eq!(answer.version.as_deref(), Some(env!("CARGO_PKG_VERSION")));
        let error = ask(
            &dir.join("none.sock"),
            &Request::Hello,
            Duration::from_secs(5),
        )
        .await
        .unwrap_err();
        assert!(error.contains("doesn't answer"), "{error}");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
