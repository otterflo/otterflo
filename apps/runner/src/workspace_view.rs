//! The workspace view in a coding agent's sandbox (contracts/workspace-view.md, "Runs"), with
//! `WORKSPACE_VIEW=fuse`: the person's whole tree mounted at `/workspace` by `otterflo-fuse`,
//! read on demand, instead of a task run's folder copied in.
//!
//! - **Apart from the agent.** The daemon runs as the system user `otterflo-view`, started by
//!   the runner as root (the E2B lockdown pattern, `e2b.rs`), with the agent's uid and gid on
//!   every entry. Its cache, draft, token file and control socket are its own.
//! - **No storage credential in the sandbox.** Its token file holds a view token for the
//!   runner's storage proxy (`storage_proxy.rs`), renewed every 20 seconds.
//! - **Reads reported.** Every 2 seconds the runner asks the control socket for the share roots
//!   the view touched, and sends the new ones as `view.roots`. The same request says the daemon
//!   is alive; three misses in a row fail the run.
//! - **Save-back** is the daemon's, through its control socket.
//!
//! FUSE is in the coding agents' E2B templates (decided 2026-11-28), where `fuse` is the default;
//! Docker sandboxes always copy, with no device and no capability.

use crate::api::{Api, SharedWrites};
use crate::harness::{Callbacks, HarnessEvent, HarnessRun};
use crate::sandbox::{ExecOptions, ExecResult, Sandbox, command};
use crate::storage_proxy::{Renewed, StorageProxy};
use crate::workspace::{GENERATED_MARKER, SaveBackError, SaveResult};
use serde::Deserialize;
use std::collections::{BTreeSet, HashMap};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, LazyLock, Mutex, Weak};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

/// Where the view is mounted: the sandbox's workdir.
pub const MOUNTPOINT: &str = "/workspace";
/// The daemon's system user.
pub const VIEW_USER: &str = "otterflo-view";
/// The daemon's cache, draft and repo folders.
pub const STATE_DIR: &str = "/var/lib/otterflo-view";
/// The daemon's token file, control socket, log and map files.
pub const RUN_DIR: &str = "/run/otterflo-view";
pub const TOKEN_FILE: &str = "/run/otterflo-view/token.json";
pub const CONTROL: &str = "/run/otterflo-view/control.sock";
pub const LOG: &str = "/run/otterflo-view/daemon.log";
pub const MAP_DIR: &str = "/run/otterflo-view/map";
/// The daemon's binary, on the template's PATH.
pub const BINARY: &str = "otterflo-fuse";
/// How often the runner asks for the roots the view touched (and so whether it is alive).
pub const POLL_EVERY: Duration = Duration::from_secs(2);
/// How often the run's storage token is renewed, and the token file rewritten.
pub const RENEW_EVERY: Duration = Duration::from_secs(20);
/// Polls in a row without an answer after which the daemon counts as dead.
pub const MISSES: u32 = 3;
/// How long the runner waits for the daemon to mount.
const MOUNT_WAIT_SECONDS: u32 = 15;
/// How long one control request may take, save-back aside.
const CONTROL_TIMEOUT: Duration = Duration::from_secs(10);
/// Save-back may take minutes: big files, a slow storage.
const SAVE_TIMEOUT: Duration = Duration::from_secs(30 * 60);
/// Exit code of the setup script when the template lacks what FUSE needs.
const NO_FUSE_EXIT: i64 = 3;

/// Why a run fails when the daemon stops answering.
pub const DIED: &str = "The workspace view stopped working, so the agent could no longer read or save files. What it changed since the last save is lost.";

/// `WORKSPACE_VIEW`: how a coding agent's sandbox gets the workspace's files.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Mode {
    /// A task run's folder copied in, saved back at the end (contracts/agent-runs.md).
    #[default]
    Copy,
    /// The workspace view (contracts/workspace-view.md, "Runs").
    Fuse,
}

impl Mode {
    /// The default: `fuse` on E2B, whose templates have FUSE; `copy` on Docker.
    pub fn default_for(e2b: bool) -> Mode {
        if e2b { Mode::Fuse } else { Mode::Copy }
    }

    /// `copy` (also unset) or `fuse`.
    pub fn parse(value: Option<&str>) -> Result<Mode, String> {
        match value.map(|v| v.trim().to_lowercase()).as_deref() {
            None | Some("") | Some("copy") => Ok(Mode::Copy),
            Some("fuse") => Ok(Mode::Fuse),
            Some(_) => Err("WORKSPACE_VIEW: must be copy or fuse".into()),
        }
    }
}

/// What a run's view needs from the runner. Registered by run, like the run's repo checkouts
/// (`git_worktree::register`), for the harness to find.
#[derive(Clone)]
pub struct ViewRun {
    pub proxy: Arc<StorageProxy>,
    pub api: Arc<dyn Api>,
    pub run_id: String,
    pub workspace_id: String,
    /// The storage service as the runner reaches it.
    pub storage_url: String,
    /// A task run's folder, where its changes go. None: a chat run, which changes nothing
    /// through the view (its token has no `write`).
    pub write_under: Option<String>,
    /// A helper's `write` paths, inside its task's folder (contracts/agent-swarms.md, "Scope"):
    /// its changes go only there, and its `shared` files are read only in the view. Empty: all
    /// of `write_under`.
    pub write_scope: Vec<String>,
    /// Where `view.roots` goes: the run's segment.
    pub callbacks: Arc<dyn Callbacks>,
    /// A server's views, on its host (`host_view.rs`). None: the daemon runs in the sandbox
    /// (E2B).
    pub host: Option<Arc<crate::host_view::HostViews>>,
}

static VIEWS: LazyLock<Mutex<HashMap<String, ViewRun>>> = LazyLock::new(Default::default);

pub fn register(view: ViewRun) {
    VIEWS.lock().unwrap().insert(view.run_id.clone(), view);
}

/// The run's view, when it mounts one.
pub fn of_run(run_id: &str) -> Option<ViewRun> {
    VIEWS.lock().unwrap().get(run_id).cloned()
}

pub fn forget(run_id: &str) {
    VIEWS.lock().unwrap().remove(run_id);
}

impl ViewRun {
    /// Where the daemon lets changes go (`--write-under`, once for each): a helper's `write`
    /// paths, else the task run's folder, else nowhere (a chat run).
    pub fn writes(&self) -> Vec<String> {
        if self.write_scope.is_empty() {
            self.write_under.iter().cloned().collect()
        } else {
            self.write_scope.clone()
        }
    }
}

/// A path inside a run's folder, its folder's part spelled as the folder is. The workspace
/// compares names regardless of case, but the view's scope compares them as they are.
pub fn spelled_under(folder: Option<&str>, path: &str) -> String {
    let Some(folder) = folder
        .map(|f| f.trim_end_matches('/'))
        .filter(|f| !f.is_empty())
    else {
        return path.to_string();
    };
    match path.get(..folder.len()) {
        Some(head)
            if head.eq_ignore_ascii_case(folder)
                && (path.len() == folder.len() || path[folder.len()..].starts_with('/')) =>
        {
            format!("{folder}{}", &path[folder.len()..])
        }
        _ => path.to_string(),
    }
}

/// The agent's working folder in the view: a task run's folder under the mount, or the mount.
pub fn workdir_for(folder: Option<&str>) -> String {
    match folder
        .map(|f| f.trim_matches('/'))
        .filter(|f| !f.is_empty())
    {
        Some(folder) => format!("{MOUNTPOINT}/{folder}"),
        None => MOUNTPOINT.to_string(),
    }
}

/// How the daemon is mounted for a run.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MountSpec {
    pub workspace_id: String,
    /// The storage proxy, as the sandbox reaches it.
    pub storage_url: String,
    /// The agent's user.
    pub uid: u32,
    pub gid: u32,
    pub hide: Vec<String>,
    /// Repo folders: (view path, local folder).
    pub holes: Vec<(String, String)>,
    /// Where changes may go: a task run's folder, or a helper's `write` paths. Empty: nowhere.
    pub write_under: Vec<String>,
}

/// The local folder a repo mount's checkout lives in, behind its hole.
pub fn hole_dir(mount_id: &str) -> String {
    let name: String = mount_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect();
    format!("{STATE_DIR}/repos/{name}")
}

/// `otterflo-fuse mount …` for the spec (contracts/workspace-view.md, "The daemon").
pub fn mount_command(spec: &MountSpec) -> Vec<String> {
    let mut args = command(&[
        BINARY,
        "mount",
        "--workspace",
        &spec.workspace_id,
        "--cache",
        &format!("{STATE_DIR}/cache"),
        "--draft",
        &format!("{STATE_DIR}/draft"),
        "--token-file",
        TOKEN_FILE,
        "--storage-url",
        &spec.storage_url,
        "--uid",
        &spec.uid.to_string(),
        "--gid",
        &spec.gid.to_string(),
        "--allow-other",
    ]);
    for name in &spec.hide {
        args.extend(["--hide".to_string(), name.clone()]);
    }
    for (path, dir) in &spec.holes {
        args.extend(["--hole".to_string(), format!("{path}={dir}")]);
    }
    for name in ["AGENTS.md", "CLAUDE.md"] {
        args.extend(["--virtual".to_string(), format!("{name}={MAP_DIR}/{name}")]);
    }
    for folder in &spec.write_under {
        args.extend(["--write-under".to_string(), folder.clone()]);
    }
    args.extend([
        "--control".to_string(),
        CONTROL.to_string(),
        MOUNTPOINT.to_string(),
    ]);
    args
}

/// As root: checks the template has what FUSE needs, makes the daemon's user and folders, and
/// clears a dead daemon's mount. Exits `NO_FUSE_EXIT` saying what is missing.
fn setup_script() -> String {
    format!(
        r#"set -e
missing() {{ echo "$1" >&2; exit {NO_FUSE_EXIT}; }}
command -v {BINARY} >/dev/null 2>&1 || missing "no {BINARY} binary"
helper=$(command -v fusermount3 2>/dev/null) || missing "no fusermount3"
[ -u "$helper" ] || missing "fusermount3 is not setuid"
[ -c /dev/fuse ] || missing "no /dev/fuse"
grep -qs '^user_allow_other' /etc/fuse.conf || missing "no user_allow_other in /etc/fuse.conf"
id -u {VIEW_USER} >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin {VIEW_USER}
install -d -o {VIEW_USER} -g {VIEW_USER} -m 0700 {STATE_DIR} {STATE_DIR}/cache {STATE_DIR}/draft {STATE_DIR}/repos {RUN_DIR}
install -d -o root -g {VIEW_USER} -m 0750 {MAP_DIR}
if grep -qs ' {MOUNTPOINT} ' /proc/mounts; then umount -l {MOUNTPOINT} || true; fi
mkdir -p {MOUNTPOINT}
chown {VIEW_USER}:{VIEW_USER} {MOUNTPOINT}
chmod 0755 {MOUNTPOINT}
"#
    )
}

/// As root, before a new daemon mounts: what the sandbox's own disk has at each repo folder's
/// path under the mount point (a dependency cache's files, in a sandbox made from its snapshot)
/// moves into the folder's local folder, when that is empty, and becomes the daemon's user's, who
/// reads and writes repo folders. Arguments: view path, local folder, view path, local folder…
/// Symbolic links are moved and owned as they are, never followed.
fn adopt_script() -> String {
    format!(
        r#"set -u
while [ "$#" -ge 2 ]; do
  from="{MOUNTPOINT}$1"; to="$2"; shift 2
  [ -d "$from" ] && [ ! -L "$from" ] || continue
  [ -d "$to" ] && [ -z "$(ls -A -- "$to" 2>/dev/null)" ] || continue
  [ -n "$(ls -A -- "$from" 2>/dev/null)" ] || continue
  find "$from" -mindepth 1 -maxdepth 1 -exec mv -t "$to" -- {{}} + || continue
  chown -R -h {VIEW_USER}:{VIEW_USER} "$to" && echo "adopted $from"
done
exit 0
"#
    )
}

/// As root: starts the daemon as its user, detached, and waits for its `mounted` line.
fn start_script() -> String {
    format!(
        r#": > {LOG}
setsid -f runuser -u {VIEW_USER} -- "$@" > {LOG} 2>&1 < /dev/null
i=0
while [ "$i" -lt {tries} ]; do
  grep -qs '"mounted"' {LOG} && exit 0
  sleep 0.2
  i=$((i + 1))
done
tail -c 1500 {LOG} >&2
exit 1
"#,
        tries = MOUNT_WAIT_SECONDS * 5
    )
}

/// As root: replaces a file whole (written beside it, then renamed), owned as `owner` with
/// `mode`, from stdin.
fn replace_script(owner: &str, mode: &str) -> String {
    format!(
        r#"set -e
umask 077
cat > "$1.new"
chown {owner} "$1.new"
chmod {mode} "$1.new"
mv -f "$1.new" "$1"
"#
    )
}

fn root_options(timeout: Duration, stdin: Option<Vec<u8>>) -> ExecOptions {
    ExecOptions {
        cwd: Some("/".into()),
        timeout: Some(timeout),
        stdin,
        ..Default::default()
    }
}

fn said(result: &ExecResult) -> String {
    let text = format!("{}\n{}", result.stdout_text(), result.stderr);
    let text = text.trim();
    let tail: String = text
        .chars()
        .rev()
        .take(600)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    tail.trim().to_string()
}

/// Where a run's view daemon runs, and what the runner does there: in an E2B sandbox, as root
/// in it ([`InSandbox`]); on a server, on its host through the view helper
/// (`host_view::HostPlace`).
#[async_trait::async_trait]
pub trait ViewPlace: Send + Sync {
    /// One control request (`otterflo-fuse <op> --control …`), and its JSON answer.
    async fn control(&self, args: &[&str], timeout: Duration) -> Result<serde_json::Value, String>;
    /// The daemon's user and folders, before a new daemon mounts. Err says what is missing.
    async fn setup(&self) -> Result<(), String>;
    /// The daemon's token file (`{ token }`, or empty: not signed in).
    async fn write_token(&self, token: Option<&str>) -> Result<(), String>;
    /// The view's virtual files; the ones not given are removed.
    async fn write_map(&self, files: Vec<(&'static str, String)>) -> Result<(), String>;
    /// The run's repo folders: made, a dependency cache's files taken in by a new daemon
    /// (`fresh`), or given to the daemon already mounted.
    async fn holes(
        &self,
        holes: &[(String, String)],
        fresh: bool,
        run_id: &str,
    ) -> Result<(), String>;
    /// Starts the daemon with the spec, and waits until it mounted.
    async fn start(&self, spec: &MountSpec) -> Result<(), String>;
}

/// The daemon in the run's own sandbox, as root there (E2B).
pub struct InSandbox(pub Arc<dyn Sandbox>);

#[async_trait::async_trait]
impl ViewPlace for InSandbox {
    async fn control(&self, args: &[&str], timeout: Duration) -> Result<serde_json::Value, String> {
        control(self.0.as_ref(), args, timeout).await
    }

    async fn setup(&self) -> Result<(), String> {
        let setup = self
            .0
            .exec_root(
                &command(&["sh", "-c", &setup_script()]),
                root_options(Duration::from_secs(60), None),
            )
            .await
            .map_err(|e| e.message)?;
        if setup.exit_code == NO_FUSE_EXIT {
            return Err(format!(
                "This sandbox can't mount the workspace view: its template has no FUSE ({}). WORKSPACE_VIEW=fuse needs a template with it (contracts/workspace-view.md, \"Runs\").",
                said(&setup)
            ));
        }
        if setup.exit_code != 0 {
            return Err(format!(
                "The workspace view could not be set up: {}",
                said(&setup)
            ));
        }
        Ok(())
    }

    async fn write_token(&self, token: Option<&str>) -> Result<(), String> {
        write_token(self.0.as_ref(), token).await
    }

    async fn write_map(&self, files: Vec<(&'static str, String)>) -> Result<(), String> {
        write_map(self.0.as_ref(), files).await
    }

    async fn holes(
        &self,
        holes: &[(String, String)],
        fresh: bool,
        run_id: &str,
    ) -> Result<(), String> {
        let sandbox = self.0.as_ref();
        if holes.is_empty() {
            return Ok(());
        }
        let mut make = command(&[
            "install", "-d", "-o", VIEW_USER, "-g", VIEW_USER, "-m", "0700",
        ]);
        make.extend(holes.iter().map(|(_, dir)| dir.clone()));
        sandbox
            .exec_root(&make, root_options(CONTROL_TIMEOUT, None))
            .await
            .map_err(|e| e.message)?;
        if fresh {
            // A dependency cache's files, which the mount would cover (contracts/workspace-view.md,
            // "Repo folders").
            let mut adopt = command(&["sh", "-c", &adopt_script(), "sh"]);
            for (path, dir) in holes {
                adopt.extend([path.clone(), dir.clone()]);
            }
            match sandbox
                .exec_root(&adopt, root_options(Duration::from_secs(300), None))
                .await
            {
                Ok(done) => {
                    for line in done
                        .stdout_text()
                        .lines()
                        .filter(|l| l.starts_with("adopted "))
                    {
                        tracing::info!("Run {run_id}: the workspace view {line}");
                    }
                }
                Err(error) => tracing::warn!(
                    "Run {run_id}: a dependency cache's files could not be moved into the view's repo folders: {}",
                    error.message
                ),
            }
            return Ok(());
        }
        // The session's daemon: its new repos become holes; those it has stay.
        for (path, dir) in holes {
            let answer = control(sandbox, &["hole", path, dir], CONTROL_TIMEOUT).await?;
            if let Some(error) = answer.get("error").and_then(|e| e.as_str())
                && !error.contains("exists")
            {
                return Err(format!(
                    "The repo folder {path} could not be set up: {error}"
                ));
            }
        }
        Ok(())
    }

    async fn start(&self, spec: &MountSpec) -> Result<(), String> {
        let mut start = command(&["sh", "-c", &start_script(), "sh"]);
        start.extend(mount_command(spec));
        let started = self
            .0
            .exec_root(
                &start,
                root_options(Duration::from_secs(MOUNT_WAIT_SECONDS as u64 + 15), None),
            )
            .await
            .map_err(|e| e.message)?;
        if started.exit_code != 0 {
            return Err(format!(
                "The workspace view did not mount: {}",
                said(&started)
            ));
        }
        Ok(())
    }
}

/// The answer a control request printed: its last JSON line.
pub fn control_answer(text: &str) -> Option<serde_json::Value> {
    text.lines()
        .rev()
        .find_map(|line| serde_json::from_str::<serde_json::Value>(line.trim()).ok())
}

/// Writes the daemon's token file (`{ token }`, or empty: not signed in).
async fn write_token(sandbox: &dyn Sandbox, view_token: Option<&str>) -> Result<(), String> {
    let body = match view_token {
        Some(token) => serde_json::json!({ "token": token })
            .to_string()
            .into_bytes(),
        None => Vec::new(),
    };
    let script = replace_script(&format!("{VIEW_USER}:{VIEW_USER}"), "0600");
    let result = sandbox
        .exec_root(
            &command(&["sh", "-c", &script, "sh", TOKEN_FILE]),
            root_options(CONTROL_TIMEOUT, Some(body)),
        )
        .await
        .map_err(|e| e.message)?;
    if result.exit_code != 0 {
        return Err(format!(
            "The workspace view's token could not be written: {}",
            said(&result)
        ));
    }
    Ok(())
}

/// The view's virtual AGENTS.md and CLAUDE.md for a run: its generated files
/// (contracts/agents-anywhere.md, "In a run"), else, from an API before them, the workspace map;
/// none when the context's `agentFiles` is null. `.otterflo/MAP.md` can't be one: virtual files
/// are the view's root's only.
pub fn virtual_files(run: &HarnessRun) -> Vec<(&'static str, String)> {
    match (&run.agent_files, &run.workspace_map) {
        (Some(Some(files)), _) => ["AGENTS.md", "CLAUDE.md"]
            .into_iter()
            .filter_map(|name| {
                files
                    .files
                    .iter()
                    .find(|file| file.path.trim_start_matches('/') == name)
                    .map(|file| (name, file.content.clone()))
            })
            .collect(),
        (None, Some(map)) => vec![
            ("AGENTS.md", format!("{GENERATED_MARKER}\n{map}")),
            (
                "CLAUDE.md",
                format!(
                    "{GENERATED_MARKER}\nRead AGENTS.md: it has the map of the workspace this run works in.\n\n@AGENTS.md\n"
                ),
            ),
        ],
        _ => Vec::new(),
    }
}

/// Writes the view's virtual files, and removes the ones the run has none of.
async fn write_map(
    sandbox: &dyn Sandbox,
    files: Vec<(&'static str, String)>,
) -> Result<(), String> {
    let gone: Vec<String> = ["AGENTS.md", "CLAUDE.md"]
        .into_iter()
        .filter(|name| !files.iter().any(|(written, _)| written == name))
        .map(|name| format!("{MAP_DIR}/{name}"))
        .collect();
    if !gone.is_empty() {
        let mut rm = command(&["rm", "-f"]);
        rm.extend(gone);
        let _ = sandbox
            .exec_root(&rm, root_options(CONTROL_TIMEOUT, None))
            .await;
    }
    let script = replace_script(&format!("root:{VIEW_USER}"), "0640");
    for (name, text) in files {
        let result = sandbox
            .exec_root(
                &command(&["sh", "-c", &script, "sh", &format!("{MAP_DIR}/{name}")]),
                root_options(CONTROL_TIMEOUT, Some(text.into_bytes())),
            )
            .await
            .map_err(|e| e.message)?;
        if result.exit_code != 0 {
            return Err(format!(
                "The workspace map could not be written: {}",
                said(&result)
            ));
        }
    }
    Ok(())
}

/// One control request (`otterflo-fuse <op> --control …`, as root), and its JSON answer.
async fn control(
    sandbox: &dyn Sandbox,
    args: &[&str],
    timeout: Duration,
) -> Result<serde_json::Value, String> {
    let mut cmd = command(&[BINARY]);
    cmd.extend(args.iter().take(1).map(|a| a.to_string()));
    cmd.extend(["--control".to_string(), CONTROL.to_string()]);
    cmd.extend(args.iter().skip(1).map(|a| a.to_string()));
    let result = sandbox
        .exec_root(&cmd, root_options(timeout, None))
        .await
        .map_err(|e| e.message)?;
    let answer = control_answer(&result.stdout_text());
    match answer {
        Some(answer) => Ok(answer),
        None => Err(format!(
            "the view's control socket didn't answer (exit {}): {}",
            result.exit_code,
            said(&result)
        )),
    }
}

/// The agent's user's uid and gid.
async fn agent_ids(sandbox: &dyn Sandbox) -> Result<(u32, u32), String> {
    let result = sandbox
        .exec(
            &command(&["sh", "-c", "id -u; id -g"]),
            ExecOptions {
                cwd: Some("/".into()),
                timeout: Some(CONTROL_TIMEOUT),
                ..Default::default()
            },
        )
        .await
        .map_err(|e| e.message)?;
    let ids: Vec<u32> = result
        .stdout_text()
        .split_whitespace()
        .filter_map(|n| n.parse().ok())
        .collect();
    match ids.as_slice() {
        [uid, gid] if result.exit_code == 0 => Ok((*uid, *gid)),
        _ => Err(format!(
            "The agent's user could not be found in the sandbox: {}",
            said(&result)
        )),
    }
}

/// The daemon's save-back answer (contracts/workspace-view.md, "Save-back").
#[derive(Deserialize, Default)]
struct SaveAnswer {
    #[serde(default)]
    saved: Vec<String>,
    #[serde(default)]
    created: Vec<String>,
    #[serde(default)]
    deleted: Vec<String>,
    #[serde(default)]
    conflicts: Vec<(String, String)>,
    #[serde(default)]
    skipped: Vec<(String, String)>,
    /// What the run's summary says about the save, such as an icon line kept as people set it.
    /// None from a daemon older than them.
    #[serde(default)]
    notes: Vec<String>,
    #[serde(default)]
    error: Option<String>,
}

/// What storage says when a token can't write where a file goes (`403 forbidden`). The daemon's
/// save-back answer passes on these words for a skipped file, without storage's code.
const REFUSED_WRITES: [&str; 3] = [
    "You can't change this team folder",
    "This token can't upload",
    "You can view this shared item, not change it",
];

/// Whether the daemon skipped a file because storage refused the write (`REFUSED_WRITES`).
fn refused_write(reason: &str) -> bool {
    let reason = reason.trim().trim_end_matches('.');
    REFUSED_WRITES
        .iter()
        .any(|refusal| reason.eq_ignore_ascii_case(refusal))
}

/// The daemon's save-back answer as the run's.
#[allow(clippy::result_large_err)]
pub fn save_result(answer: &serde_json::Value) -> Result<SaveResult, SaveBackError> {
    let parsed: SaveAnswer = serde_json::from_value(answer.clone()).map_err(|_| SaveBackError {
        message: "The workspace view gave a save-back answer the runner can't read.".into(),
        partial: SaveResult::default(),
    })?;
    let refused = parsed
        .skipped
        .iter()
        .filter(|(_, reason)| refused_write(reason))
        .map(|(path, _)| path.clone())
        .collect();
    let result = SaveResult {
        saved: parsed.saved,
        created: parsed.created,
        deleted: parsed.deleted,
        conflicts: parsed.conflicts,
        skipped: parsed.skipped,
        notes: parsed.notes,
        refused,
    };
    match parsed.error.filter(|e| !e.trim().is_empty()) {
        Some(error) => Err(SaveBackError {
            message: format!("{}.", error.trim().trim_end_matches('.')),
            partial: result,
        }),
        None => Ok(result),
    }
}

/// Save-back saved nothing: the run's storage token couldn't be had. The files stay in the draft.
fn not_renewed(why: &str) -> SaveBackError {
    SaveBackError {
        message: format!(
            "The run could not get a current storage token to save its files: {}.",
            why.trim().trim_end_matches('.')
        ),
        partial: SaveResult::default(),
    }
}

/// A run's mounted view.
pub struct Mounted {
    sandbox: Arc<dyn Sandbox>,
    /// Where its daemon runs.
    place: Arc<dyn ViewPlace>,
    run: ViewRun,
    /// The roots already sent for this run.
    reported: Mutex<BTreeSet<String>>,
    misses: AtomicU32,
    /// The background loops (renewing the token, asking for roots).
    loops: CancellationToken,
    /// Set once the daemon stopped answering.
    died: CancellationToken,
    /// One roots request at a time.
    asking: tokio::sync::Mutex<()>,
    /// What the API said, with the storage token save-back asked for, about the run's writes to
    /// places others can read.
    shared_writes: Mutex<Option<SharedWrites>>,
}

impl Mounted {
    /// Resolves once the daemon stopped answering.
    pub async fn died(&self) {
        self.died.cancelled().await
    }

    pub fn is_dead(&self) -> bool {
        self.died.is_cancelled()
    }

    /// Asks the daemon for the roots the view touched, and sends the new ones as `view.roots`.
    /// Err: it didn't answer (counted; `MISSES` in a row and it counts as dead).
    pub async fn report(&self) -> Result<(), String> {
        let _one = self.asking.lock().await;
        match self.place.control(&["roots"], CONTROL_TIMEOUT).await {
            Ok(answer) if answer.get("roots").is_some() => {
                self.misses.store(0, Ordering::SeqCst);
                let roots: Vec<String> = answer["roots"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|r| r.as_str().map(str::to_string))
                    .collect();
                self.send(roots);
                Ok(())
            }
            Ok(answer) => Err(self.missed(format!("unexpected answer {answer}"))),
            Err(error) => Err(self.missed(error)),
        }
    }

    fn missed(&self, why: String) -> String {
        let misses = self.misses.fetch_add(1, Ordering::SeqCst) + 1;
        if misses >= MISSES && !self.died.is_cancelled() {
            tracing::warn!(
                "Run {}: the workspace view stopped answering ({why})",
                self.run.run_id
            );
            self.died.cancel();
        }
        why
    }

    /// Sends the roots not sent yet, at most 500 to an event.
    fn send(&self, roots: Vec<String>) {
        let fresh: Vec<String> = {
            let mut reported = self.reported.lock().unwrap();
            roots
                .into_iter()
                .filter(|root| uuid::Uuid::parse_str(root).is_ok() && reported.insert(root.clone()))
                .collect()
        };
        for batch in fresh.chunks(500) {
            self.run
                .callbacks
                .event(HarnessEvent::ViewRoots(batch.to_vec()));
        }
    }

    /// Saves the draft back: the agent's processes stopped first, the last roots reported, and
    /// the run's storage token on the proxy asked for again, so the save writes with a token
    /// minted after everything the run did. The loop's last one may be from before the run used
    /// its person's own account, and could still write where others can read.
    #[allow(clippy::result_large_err)]
    pub async fn save_back(&self) -> Result<SaveResult, SaveBackError> {
        self.loops.cancel();
        crate::workspace::freeze_sandbox(self.sandbox.as_ref()).await;
        let reported = self.report().await;
        if self.is_dead() || reported.is_err() {
            return Err(SaveBackError {
                message: "The workspace view stopped working before the files were saved.".into(),
                partial: SaveResult::default(),
            });
        }
        if let Err(why) = self.renew_to_save(false).await {
            return Err(not_renewed(&why));
        }
        self.save().await
    }

    /// Saves what the draft still holds after a person allowed the run's writes to places others
    /// can read: with a storage token asked for now, which writes there, on the proxy and in the
    /// daemon's token file (its last view token may have run out while the card waited). The
    /// daemon tries only what it hasn't saved: what the first save-back saved is settled.
    #[allow(clippy::result_large_err)]
    pub async fn save_again(&self) -> Result<SaveResult, SaveBackError> {
        if let Err(why) = self.renew_to_save(true).await {
            return Err(not_renewed(&why));
        }
        self.save().await
    }

    /// What the API said, with the storage token save-back asked for, about the run's writes to
    /// places others can read: present while they wait for its person's OK.
    pub fn shared_writes(&self) -> Option<SharedWrites> {
        self.shared_writes.lock().unwrap().clone()
    }

    /// Asks the API for the run's storage token now and puts it on the proxy, noting what the API
    /// said with it; `write_file`: the daemon's token file gets a view token from it too. Err: no
    /// token to save with.
    async fn renew_to_save(&self, write_file: bool) -> Result<(), String> {
        let run = &self.run;
        let fresh = match run.api.storage_token(&run.run_id).await {
            Ok(fresh) => fresh,
            Err(error) => {
                if !error.transient() {
                    run.proxy.refused(&run.run_id);
                }
                return Err(error.message);
            }
        };
        *self.shared_writes.lock().unwrap() = fresh.shared_writes.clone();
        match run.proxy.renewed(&run.run_id, &fresh) {
            Renewed::Token(view) if write_file => self.place.write_token(Some(&view)).await,
            Renewed::Token(_) => Ok(()),
            Renewed::Refused(why) | Renewed::Unreachable(why) => Err(why),
        }
    }

    /// One save-back by the daemon, as the run's.
    #[allow(clippy::result_large_err)]
    async fn save(&self) -> Result<SaveResult, SaveBackError> {
        match self.place.control(&["save-back"], SAVE_TIMEOUT).await {
            Ok(answer) => save_result(&answer),
            Err(error) => Err(SaveBackError {
                message: format!("The workspace view could not save the files: {error}."),
                partial: SaveResult::default(),
            }),
        }
    }

    /// Ends the run's access: its loops stop, its view tokens stop working on the proxy, and
    /// the token file is emptied, so nothing left running reads more until the next run.
    pub async fn close(&self) {
        self.loops.cancel();
        self.run.proxy.close(&self.run.run_id);
        if let Err(error) = self.place.write_token(None).await {
            tracing::warn!(
                "Run {}: the workspace view's token file could not be emptied: {error}",
                self.run.run_id
            );
        }
    }
}

/// The storage proxy, when the runner mounts views: `WORKSPACE_VIEW=fuse` with E2B sandboxes
/// and `STORAGE_PROXY_PUBLIC_URL`. Otherwise runs copy, and a `fuse` that can't work says why.
pub async fn storage_proxy(
    config: &crate::config::Config,
    var: &dyn Fn(&str) -> Option<String>,
) -> anyhow::Result<Option<Arc<StorageProxy>>> {
    if config.workspace_view != Mode::Fuse {
        return Ok(None);
    }
    let Some(e2b) = &config.e2b else {
        tracing::warn!(
            "WORKSPACE_VIEW=fuse is for E2B sandboxes: Docker sandboxes get no FUSE device, so runs copy their folder in"
        );
        return Ok(None);
    };
    let reach = crate::storage_proxy::Reach::E2b {
        public_url: e2b
            .public
            .as_ref()
            .and_then(|urls| urls.storage_proxy.as_deref()),
    };
    match crate::storage_proxy::StorageProxyOptions::from_vars(var, &config.proxy_host, reach) {
        Ok(Some(options)) => {
            tracing::info!(
                "WORKSPACE_VIEW=fuse: coding agents' runs on E2B mount the workspace view"
            );
            Ok(Some(Arc::new(StorageProxy::start(options).await?)))
        }
        Ok(None) => {
            tracing::warn!(
                "The workspace view is off: STORAGE_PROXY_PORT=0 turns its storage proxy off, so runs copy their folder in"
            );
            Ok(None)
        }
        Err(problem) => {
            tracing::warn!(
                "The workspace view is off ({problem}), so runs copy their folder in. WORKSPACE_VIEW=copy says so without this warning"
            );
            Ok(None)
        }
    }
}

/// The repo holes for a run: each checkout's path in the view, onto its local folder.
fn holes_of(run_id: &str, folder: Option<&str>) -> Vec<(String, String)> {
    let folder = folder.unwrap_or("/").trim_end_matches('/');
    crate::git_worktree::of_run(run_id)
        .iter()
        .map(|checkout| {
            let path = match checkout.relative.trim_matches('/') {
                "" if folder.is_empty() => "/".to_string(),
                "" => folder.to_string(),
                relative => format!("{folder}/{relative}"),
            };
            (path, hole_dir(&checkout.mount_id))
        })
        .collect()
}

/// The key a run's view goes by on a server: its session's, else its own.
pub fn key_of(run: &HarnessRun) -> String {
    run.session
        .as_ref()
        .map(|session| session.reference.id.clone())
        .unwrap_or_else(|| run.run_id.clone())
}

/// Mounts the run's view in its sandbox, or on a server's host (or finds the session's daemon
/// mounted already), with the run's token, map and repo holes, and starts its loops. Err says,
/// plainly, why the run can't have its view.
pub async fn mount(
    sandbox: Arc<dyn Sandbox>,
    view: ViewRun,
    harness: &str,
    run: &HarnessRun,
) -> Result<Arc<Mounted>, String> {
    let place: Arc<dyn ViewPlace> = match &view.host {
        Some(host) => Arc::new(host.place(&key_of(run))),
        None => Arc::new(InSandbox(sandbox.clone())),
    };
    view.proxy
        .open(&view.run_id, &view.workspace_id, &view.storage_url);
    if let Err(error) = prepare(place.as_ref(), sandbox.as_ref(), &view, harness, run).await {
        view.proxy.close(&view.run_id);
        return Err(error);
    }
    let mounted = Arc::new(Mounted {
        sandbox,
        place,
        run: view,
        reported: Mutex::new(BTreeSet::new()),
        misses: AtomicU32::new(0),
        loops: CancellationToken::new(),
        died: CancellationToken::new(),
        asking: tokio::sync::Mutex::new(()),
        shared_writes: Mutex::new(None),
    });
    spawn_loops(&mounted);
    Ok(mounted)
}

/// The view token, the daemon (started, or the session's), the map and the holes.
async fn prepare(
    place: &dyn ViewPlace,
    sandbox: &dyn Sandbox,
    view: &ViewRun,
    harness: &str,
    run: &HarnessRun,
) -> Result<(), String> {
    let token = match view.proxy.renew(view.api.as_ref(), &view.run_id).await {
        Renewed::Token(token) => token,
        Renewed::Refused(why) | Renewed::Unreachable(why) => {
            return Err(format!("The run can't open the workspace: {why}"));
        }
    };
    let alive = place
        .control(&["status"], CONTROL_TIMEOUT)
        .await
        .is_ok_and(|answer| answer.get("error").is_none());
    let holes = holes_of(&view.run_id, view.write_under.as_deref());
    if !alive {
        place.setup().await?;
    }
    place.write_token(Some(&token)).await?;
    place.write_map(virtual_files(run)).await?;
    place.holes(&holes, !alive, &view.run_id).await?;
    if alive {
        return Ok(());
    }
    let (uid, gid) = agent_ids(sandbox).await?;
    let spec = MountSpec {
        workspace_id: view.workspace_id.clone(),
        // Under the sandbox's own name when it has one (run_hosts.rs).
        storage_url: crate::run_hosts::relabel(&view.run_id, view.proxy.url()),
        uid,
        gid,
        // Never shown from storage, nor saved: what copy mode hides too.
        hide: otterflo_save_rules::hidden_for(harness)
            .iter()
            .map(|name| name.to_string())
            .collect(),
        holes,
        write_under: view.writes(),
    };
    place.start(&spec).await?;
    tracing::info!("Run {}: the workspace view is mounted", view.run_id);
    Ok(())
}

/// Renews the run's storage token every `RENEW_EVERY`, and asks for touched roots every
/// `POLL_EVERY`, until the run closes its view.
fn spawn_loops(mounted: &Arc<Mounted>) {
    let weak: Weak<Mounted> = Arc::downgrade(mounted);
    let stop = mounted.loops.clone();
    tokio::spawn(async move {
        let mut poll = tokio::time::interval(POLL_EVERY);
        let mut renew = tokio::time::interval(RENEW_EVERY);
        poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        renew.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        // Both fire at once first: the token was just written, the roots are worth asking.
        renew.tick().await;
        let mut renewing = true;
        loop {
            tokio::select! {
                _ = stop.cancelled() => return,
                _ = poll.tick() => {
                    let Some(mounted) = weak.upgrade() else { return };
                    if mounted.is_dead() {
                        return;
                    }
                    let _ = mounted.report().await;
                }
                _ = renew.tick(), if renewing => {
                    let Some(mounted) = weak.upgrade() else { return };
                    let run = &mounted.run;
                    match run.proxy.renew(run.api.as_ref(), &run.run_id).await {
                        Renewed::Token(token) => {
                            if !stop.is_cancelled()
                                && let Err(error) = mounted.place.write_token(Some(&token)).await
                            {
                                tracing::warn!("Run {}: {error}", run.run_id);
                            }
                        }
                        Renewed::Refused(why) => {
                            tracing::info!(
                                "Run {}: its access to the workspace ended ({why}); the view refuses everything now",
                                run.run_id
                            );
                            let _ = mounted.place.write_token(None).await;
                            renewing = false;
                        }
                        Renewed::Unreachable(why) => {
                            tracing::warn!(
                                "Run {}: its storage token could not be renewed ({why}); the last one stands",
                                run.run_id
                            );
                        }
                    }
                }
            }
        }
    });
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::api::{ApiError, ExpiredApproval, StorageToken};
    use crate::harness::{ApprovalDecision, ApprovalRequest};
    use crate::protocol::RunContext;
    use crate::sandbox::testing::{FakeSandbox, ROOT};
    use crate::storage_proxy::StorageProxyOptions;
    use async_trait::async_trait;
    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use serde_json::{Value, json};

    pub const MARKETING: &str = "7a1c2d3e-0000-4000-8000-00000000000a";
    pub const FINANCE: &str = "7a1c2d3e-0000-4000-8000-00000000000b";

    /// What the fake daemon in a fake sandbox does and saw.
    #[derive(Default)]
    pub struct Daemon {
        pub alive: bool,
        pub no_fuse: bool,
        /// Stops answering its control socket.
        pub dead: bool,
        pub roots: Vec<String>,
        pub save: Option<Value>,
        /// Answers for the next save-backs, in order, before `save`.
        pub saves_next: std::collections::VecDeque<Value>,
        /// The token file as each save-back found it.
        pub tokens_at_save: Vec<Vec<u8>>,
        /// Files written as root, by path.
        pub files: HashMap<String, Vec<u8>>,
        /// The mount command, once started.
        pub mounted: Option<Vec<String>>,
        pub setups: usize,
        pub holes: Vec<(String, String)>,
        pub saves: usize,
        pub frozen: usize,
        /// The view paths and local folders a new daemon's mount took a cache's files into.
        pub adopted: Vec<Vec<String>>,
    }

    fn answer(exit_code: i64, stdout: impl Into<Vec<u8>>, stderr: &str) -> Option<ExecResult> {
        Some(ExecResult {
            exit_code,
            stdout: stdout.into(),
            stderr: stderr.into(),
            truncated: false,
        })
    }

    /// A fake sandbox whose root commands act as the view's setup and daemon would.
    pub fn sandbox_with(daemon: Arc<Mutex<Daemon>>) -> Arc<FakeSandbox> {
        let sandbox = FakeSandbox::new(MOUNTPOINT);
        fake_daemon(&sandbox, daemon);
        sandbox
    }

    pub fn fake_daemon(sandbox: &FakeSandbox, daemon: Arc<Mutex<Daemon>>) {
        *sandbox.on_exec.lock().unwrap() = Some(Box::new(move |cmd, options| {
            let mut d = daemon.lock().unwrap();
            let words: Vec<&str> = cmd.iter().map(String::as_str).collect();
            match words.as_slice() {
                ["sh", "-c", "id -u; id -g"] => answer(0, "1000\n1000\n", ""),
                ["sh", "-c", script] if script.contains("kill -STOP") => {
                    d.frozen += 1;
                    answer(0, "", "")
                }
                [ROOT, BINARY, op, "--control", CONTROL, rest @ ..] => {
                    if d.dead || !d.alive {
                        return answer(
                            1,
                            "",
                            "otterflo-fuse: /run/otterflo-view/control.sock: Connection refused",
                        );
                    }
                    match *op {
                        "status" => answer(0, json!({ "inodes": 3 }).to_string(), ""),
                        "roots" => {
                            let roots = std::mem::take(&mut d.roots);
                            answer(0, json!({ "roots": roots }).to_string(), "")
                        }
                        "save-back" => {
                            d.saves += 1;
                            let token = d.files.get(TOKEN_FILE).cloned().unwrap_or_default();
                            d.tokens_at_save.push(token);
                            let saved = d.saves_next.pop_front().or_else(|| d.save.clone()).unwrap_or_else(|| json!({ "saved": [], "created": [], "deleted": [], "conflicts": [], "skipped": [], "error": null }));
                            answer(0, saved.to_string(), "")
                        }
                        "hole" => {
                            d.holes.push((rest[0].to_string(), rest[1].to_string()));
                            answer(0, json!({ "ok": true }).to_string(), "")
                        }
                        _ => None,
                    }
                }
                [ROOT, "sh", "-c", script, ..] if script.contains("missing()") => {
                    d.setups += 1;
                    if d.no_fuse {
                        answer(NO_FUSE_EXIT, "", "no fusermount3")
                    } else {
                        answer(0, "", "")
                    }
                }
                [ROOT, "sh", "-c", script, "sh", mount @ ..]
                    if script.contains("setsid -f runuser") =>
                {
                    assert!(script.contains(&format!("runuser -u {VIEW_USER} --")));
                    d.mounted = Some(mount.iter().map(|s| s.to_string()).collect());
                    d.alive = true;
                    answer(0, "", "")
                }
                [ROOT, "sh", "-c", script, "sh", path] if script.contains("mv -f") => {
                    d.files
                        .insert(path.to_string(), options.stdin.clone().unwrap_or_default());
                    answer(0, "", "")
                }
                [ROOT, "sh", "-c", script, "sh", pairs @ ..] if script.contains("adopted") => {
                    assert!(d.mounted.is_none(), "before the mount covers them");
                    d.adopted
                        .push(pairs.iter().map(|s| s.to_string()).collect());
                    answer(0, format!("adopted {MOUNTPOINT}{}\n", pairs[0]), "")
                }
                [ROOT, "install", ..] | [ROOT, "rm", ..] => answer(0, "", ""),
                _ => None,
            }
        }));
    }

    /// A storage token as the API mints them, for `roots`.
    pub fn storage_token(roots: Value) -> StorageToken {
        let body = URL_SAFE_NO_PAD.encode(
            json!({ "sub": "u-1", "ws": "ws-1", "roots": roots, "run": "run-1", "exp": chrono::Utc::now().timestamp() + 600 }).to_string(),
        );
        StorageToken {
            token: format!("eyJhbGciOiJFZERTQSJ9.{body}.c2ln"),
            expires_at: String::new(),
            shared_writes: None,
        }
    }

    pub struct TokenApi {
        pub answer: Mutex<Result<StorageToken, ApiError>>,
        pub asked: AtomicU32,
    }

    impl TokenApi {
        pub fn new() -> Arc<TokenApi> {
            Arc::new(TokenApi {
                answer: Mutex::new(Ok(storage_token(json!({
                    MARKETING: ["list", "read", "write"],
                    FINANCE: ["list", "read"],
                })))),
                asked: AtomicU32::new(0),
            })
        }
    }

    #[async_trait]
    impl Api for TokenApi {
        async fn context(&self, _run_id: &str) -> Result<RunContext, ApiError> {
            unreachable!()
        }
        async fn storage_token(&self, _run_id: &str) -> Result<StorageToken, ApiError> {
            self.asked.fetch_add(1, Ordering::SeqCst);
            self.answer.lock().unwrap().clone()
        }
        async fn expire_approval(
            &self,
            _run_id: &str,
            _approval_id: &str,
        ) -> Result<ExpiredApproval, ApiError> {
            unreachable!()
        }
    }

    #[derive(Default)]
    pub struct Heard {
        pub events: Mutex<Vec<HarnessEvent>>,
    }

    impl Heard {
        pub fn roots(&self) -> Vec<Vec<String>> {
            self.events
                .lock()
                .unwrap()
                .iter()
                .filter_map(|event| match event {
                    HarnessEvent::ViewRoots(roots) => Some(roots.clone()),
                    _ => None,
                })
                .collect()
        }
    }

    #[async_trait]
    impl Callbacks for Heard {
        fn event(&self, event: HarnessEvent) {
            self.events.lock().unwrap().push(event);
        }
        async fn request_approval(&self, _request: ApprovalRequest) -> Option<ApprovalDecision> {
            None
        }
    }

    /// The run's person, Sam Taylor: answers each card as told (None: the run stopped first),
    /// and what the answer does to the API's next token happens before the run hears it.
    pub struct Person {
        pub answer: Option<ApprovalDecision>,
        pub asked: Mutex<Vec<ApprovalRequest>>,
        pub then: Box<dyn Fn() + Send + Sync>,
    }

    impl Person {
        pub fn answering(
            answer: Option<ApprovalDecision>,
            then: impl Fn() + Send + Sync + 'static,
        ) -> Person {
            Person {
                answer,
                asked: Mutex::new(Vec::new()),
                then: Box::new(then),
            }
        }

        pub fn allowing(then: impl Fn() + Send + Sync + 'static) -> Person {
            Person::answering(
                Some(ApprovalDecision {
                    decision: crate::protocol::Decision::AllowOnce,
                    message: None,
                    expired: false,
                }),
                then,
            )
        }

        pub fn asked(&self) -> Vec<ApprovalRequest> {
            self.asked.lock().unwrap().clone()
        }
    }

    #[async_trait]
    impl Callbacks for Person {
        fn event(&self, _event: HarnessEvent) {}
        async fn request_approval(&self, request: ApprovalRequest) -> Option<ApprovalDecision> {
            self.asked.lock().unwrap().push(request);
            (self.then)();
            self.answer.clone()
        }
        fn person_name(&self) -> Option<String> {
            Some("Sam Taylor".into())
        }
    }

    /// The `sharedWrites` the API sends with a run's tokens once it used its person's own Gmail.
    pub fn sam_taylors_gmail() -> SharedWrites {
        SharedWrites {
            title: "Save Claude Code's changes in Sales?".into(),
            details: "This run read Sam Taylor's own Gmail (sam@acme.example). Saving its changes in /Sales would show that to everyone who can open it.".into(),
        }
    }

    pub async fn proxy() -> Arc<StorageProxy> {
        Arc::new(
            StorageProxy::start(StorageProxyOptions {
                host: "127.0.0.1".into(),
                port: 0,
                public_url: "https://storage-proxy.otterflo.example".into(),
            })
            .await
            .unwrap(),
        )
    }

    pub fn view_run(
        proxy: Arc<StorageProxy>,
        api: Arc<TokenApi>,
        heard: Arc<Heard>,
        folder: Option<&str>,
    ) -> ViewRun {
        ViewRun {
            proxy,
            api,
            run_id: "run-1".into(),
            workspace_id: "ws-1".into(),
            storage_url: "http://storage:4303".into(),
            write_under: folder.map(str::to_string),
            write_scope: Vec::new(),
            callbacks: heard,
            host: None,
        }
    }

    pub fn harness_run(folder: Option<&str>, map: Option<&str>) -> HarnessRun {
        let mut run = crate::agents::tests::run(
            crate::agents::tests::model("anthropic", "m", None, None),
            crate::rules::Rules::new(),
        );
        run.run_id = "run-1".into();
        run.workdir = workdir_for(folder);
        run.workspace_map = map.map(str::to_string);
        run
    }

    #[test]
    fn the_views_virtual_files_are_the_runs_own_else_the_map() {
        let mut run = harness_run(Some("/Engineering"), Some("# Map\n"));
        let last_lines = |files: Vec<(&'static str, String)>| {
            files
                .into_iter()
                .map(|(name, text)| (name, text.lines().last().unwrap_or("").to_string()))
                .collect::<Vec<_>>()
        };
        assert_eq!(
            last_lines(virtual_files(&run)),
            vec![
                ("AGENTS.md", "# Map".to_string()),
                ("CLAUDE.md", "@AGENTS.md".to_string())
            ]
        );
        run.agent_files = Some(Some(crate::protocol::AgentFiles {
            generation: 1,
            files: vec![
                crate::protocol::AgentFile {
                    path: "AGENTS.md".into(),
                    content: "# For this run".into(),
                },
                crate::protocol::AgentFile {
                    path: "CLAUDE.md".into(),
                    content: "@AGENTS.md".into(),
                },
                crate::protocol::AgentFile {
                    path: ".otterflo/MAP.md".into(),
                    content: "# Map".into(),
                },
            ],
        }));
        assert_eq!(
            virtual_files(&run),
            vec![
                ("AGENTS.md", "# For this run".to_string()),
                ("CLAUDE.md", "@AGENTS.md".to_string())
            ]
        );
        run.agent_files = Some(None);
        assert!(virtual_files(&run).is_empty());
    }

    fn token_roots(file: &[u8]) -> Value {
        let file: Value = serde_json::from_slice(file).unwrap();
        let token = file["token"].as_str().unwrap();
        let body = token.split('.').nth(1).unwrap();
        let claims: Value = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(body).unwrap()).unwrap();
        assert_eq!(claims["aud"], crate::storage_proxy::AUDIENCE);
        claims["roots"].clone()
    }

    #[test]
    fn reads_the_setting_and_puts_a_task_runs_agent_in_its_folder() {
        assert_eq!(Mode::parse(None), Ok(Mode::Copy));
        assert_eq!(Mode::parse(Some(" Copy ")), Ok(Mode::Copy));
        assert_eq!(Mode::parse(Some("fuse")), Ok(Mode::Fuse));
        assert!(Mode::parse(Some("lazy")).is_err());
        assert_eq!(
            workdir_for(Some("/Marketing/Spring launch")),
            "/workspace/Marketing/Spring launch"
        );
        assert_eq!(workdir_for(None), "/workspace");
        assert_eq!(workdir_for(Some("/")), "/workspace");
        assert_eq!(hole_dir("../m-1"), "/var/lib/otterflo-view/repos/m-1");
    }

    #[test]
    fn mounts_with_the_agents_owner_the_proxy_and_the_runs_folder() {
        let spec = MountSpec {
            workspace_id: "ws-1".into(),
            storage_url: "https://storage-proxy.otterflo.example".into(),
            uid: 1000,
            gid: 1000,
            hide: vec![".claude".into(), ".mcp.json".into()],
            holes: vec![(
                "/Engineering/api".into(),
                "/var/lib/otterflo-view/repos/m-1".into(),
            )],
            write_under: vec!["/Engineering".into()],
        };
        let line = mount_command(&spec).join(" ");
        assert_eq!(
            line,
            "otterflo-fuse mount --workspace ws-1 --cache /var/lib/otterflo-view/cache --draft /var/lib/otterflo-view/draft --token-file /run/otterflo-view/token.json --storage-url https://storage-proxy.otterflo.example --uid 1000 --gid 1000 --allow-other --hide .claude --hide .mcp.json --hole /Engineering/api=/var/lib/otterflo-view/repos/m-1 --virtual AGENTS.md=/run/otterflo-view/map/AGENTS.md --virtual CLAUDE.md=/run/otterflo-view/map/CLAUDE.md --write-under /Engineering --control /run/otterflo-view/control.sock /workspace"
        );
        assert!(!line.contains("--token-url") && !line.contains("--api-url"));
    }

    /// contracts/agent-swarms.md, "Scope": a helper's view lets changes go only to its `write`
    /// paths, each one `--write-under`, spelled as its folder is; its `shared` files, outside
    /// them, are read only.
    #[tokio::test]
    async fn a_helpers_view_writes_only_under_its_scopes_paths() {
        assert_eq!(
            spelled_under(
                Some("/Marketing/Spring launch"),
                "/marketing/spring LAUNCH/copy"
            ),
            "/Marketing/Spring launch/copy"
        );
        assert_eq!(
            spelled_under(
                Some("/Marketing/Spring launch"),
                "/Marketing/Spring launchpad"
            ),
            "/Marketing/Spring launchpad"
        );
        assert_eq!(spelled_under(None, "/a/b"), "/a/b");
        let daemon = Arc::new(Mutex::new(Daemon::default()));
        let sandbox = sandbox_with(daemon.clone());
        let (shared, api, heard) = (proxy().await, TokenApi::new(), Arc::new(Heard::default()));
        let mut view = view_run(shared.clone(), api, heard, Some("/Marketing/Spring launch"));
        view.write_scope = vec![
            "/Marketing/Spring launch/copy".into(),
            "/Marketing/Spring launch/sections/2-pricing.md".into(),
        ];
        assert_eq!(view.writes(), view.write_scope);
        let run = harness_run(Some("/Marketing/Spring launch"), None);
        let mounted = mount(sandbox.clone(), view, "opencode", &run)
            .await
            .unwrap();
        let line = daemon.lock().unwrap().mounted.as_ref().unwrap().join(" ");
        assert!(
            line.contains("--write-under /Marketing/Spring launch/copy --write-under /Marketing/Spring launch/sections/2-pricing.md --control"),
            "{line}"
        );
        assert!(
            !line.contains("--write-under /Marketing/Spring launch --"),
            "{line}"
        );
        mounted.close().await;
        // A run that isn't a helper: its folder, as before; a chat run: nowhere.
        let plain = view_run(
            shared.clone(),
            TokenApi::new(),
            Arc::new(Heard::default()),
            Some("/Marketing"),
        );
        assert_eq!(plain.writes(), ["/Marketing"]);
        let chat = view_run(shared, TokenApi::new(), Arc::new(Heard::default()), None);
        assert!(chat.writes().is_empty());
    }

    #[tokio::test]
    async fn mounts_the_view_reports_new_roots_once_saves_back_and_closes() {
        let daemon = Arc::new(Mutex::new(Daemon::default()));
        let sandbox = sandbox_with(daemon.clone());
        let (proxy, api, heard) = (proxy().await, TokenApi::new(), Arc::new(Heard::default()));
        let view = view_run(
            proxy.clone(),
            api.clone(),
            heard.clone(),
            Some("/Marketing/Spring launch"),
        );
        let run = harness_run(Some("/Marketing/Spring launch"), Some("# Map"));
        let mounted = mount(sandbox.clone(), view, "claude-code", &run)
            .await
            .unwrap();
        {
            let d = daemon.lock().unwrap();
            assert_eq!(d.setups, 1);
            let line = d.mounted.as_ref().unwrap().join(" ");
            assert!(line.contains("--uid 1000 --gid 1000"), "{line}");
            assert!(line.contains("--storage-url https://storage-proxy.otterflo.example"));
            assert!(line.contains("--write-under /Marketing/Spring launch"));
            assert!(line.contains("--hide .claude --hide .mcp.json"));
            // The view token carries the run's roots; no storage token is written anywhere.
            let file = &d.files[TOKEN_FILE];
            assert_eq!(
                token_roots(file),
                json!({ MARKETING: ["list", "read", "write"], FINANCE: ["list", "read"] })
            );
            let storage = storage_token(json!({})).token;
            let stored_prefix = storage.split('.').next().unwrap();
            assert!(!String::from_utf8_lossy(file).contains(stored_prefix));
            let agents =
                String::from_utf8(d.files[&format!("{MAP_DIR}/AGENTS.md")].clone()).unwrap();
            assert!(agents.starts_with(GENERATED_MARKER) && agents.ends_with("# Map"));
            assert!(d.files.contains_key(&format!("{MAP_DIR}/CLAUDE.md")));
        }
        assert!(proxy.is_open("run-1"));

        // New roots go out once; one already sent doesn't again.
        daemon.lock().unwrap().roots = vec![FINANCE.into(), MARKETING.into()];
        mounted.report().await.unwrap();
        daemon.lock().unwrap().roots = vec![FINANCE.into(), "not-a-root".into()];
        mounted.report().await.unwrap();
        assert_eq!(
            heard.roots(),
            [vec![FINANCE.to_string(), MARKETING.to_string()]]
        );

        daemon.lock().unwrap().save = Some(json!({
            "saved": ["/Marketing/Spring launch/plan.md"], "created": ["/Marketing/Spring launch/new.md"],
            "deleted": [], "conflicts": [["/Marketing/Spring launch/brief.md", "Someone saved version 7 during the run."]],
            "skipped": [], "error": null
        }));
        let saved = mounted.save_back().await.unwrap();
        assert_eq!(saved.saved, ["/Marketing/Spring launch/plan.md"]);
        assert_eq!(saved.created, ["/Marketing/Spring launch/new.md"]);
        assert_eq!(saved.conflicts[0].0, "/Marketing/Spring launch/brief.md");
        assert!(
            daemon.lock().unwrap().frozen >= 1,
            "the agent's processes stop first"
        );

        mounted.close().await;
        assert!(!proxy.is_open("run-1"));
        assert!(
            daemon.lock().unwrap().files[TOKEN_FILE].is_empty(),
            "nothing reads after the run"
        );
    }

    #[tokio::test]
    async fn uses_the_sessions_mounted_daemon_with_a_new_token_and_its_new_repo_holes() {
        let daemon = Arc::new(Mutex::new(Daemon {
            alive: true,
            ..Default::default()
        }));
        let sandbox = sandbox_with(daemon.clone());
        let (proxy, api, heard) = (proxy().await, TokenApi::new(), Arc::new(Heard::default()));
        // A run id of its own: other tests' runs check nothing out.
        crate::git_worktree::register(
            "run-holes",
            vec![crate::git_worktree::Checkout {
                mount_id: "m-1".into(),
                relative: "api".into(),
                repo: "acme/api".into(),
                base_branch: "main".into(),
                branch: "otterflo/ENG-1-fix".into(),
                branch_made: true,
                report: Default::default(),
                url: "https://git.otterflo.example/acme/api.git".into(),
                token: "ofg_test".into(),
                author_name: "Alex Morgan".into(),
                author_email: "alex@acme.example".into(),
                commit_message: String::new(),
                sparse: false,
                server: None,
            }],
        );
        let view = ViewRun {
            run_id: "run-holes".into(),
            ..view_run(proxy, api, heard, Some("/Engineering"))
        };
        let mounted = mount(
            sandbox,
            view,
            "opencode",
            &harness_run(Some("/Engineering"), None),
        )
        .await;
        crate::git_worktree::forget("run-holes");
        let mounted = mounted.unwrap();
        {
            let d = daemon.lock().unwrap();
            assert_eq!(d.setups, 0, "already set up");
            assert!(d.mounted.is_none(), "already mounted");
            assert!(!d.files[TOKEN_FILE].is_empty());
            assert_eq!(
                d.holes,
                [(
                    "/Engineering/api".to_string(),
                    "/var/lib/otterflo-view/repos/m-1".to_string()
                )]
            );
            // The session's repo folders keep what they have: nothing is moved into them.
            assert!(d.adopted.is_empty());
        }
        mounted.close().await;
    }

    /// contracts/builtin-agent.md, "Sandbox": a chat run's view is read only (no `--write-under`,
    /// and its token has no `write`), and the built-in agent's checkouts are repo folders in it,
    /// passed through to their worktrees whatever the token says, at the paths its run file names.
    #[tokio::test]
    async fn a_built_in_chats_read_only_view_has_its_checkouts_as_repo_folders_where_its_run_file_says()
     {
        let daemon = Arc::new(Mutex::new(Daemon::default()));
        let sandbox = sandbox_with(daemon.clone());
        let (proxy, api, heard) = (proxy().await, TokenApi::new(), Arc::new(Heard::default()));
        // A chat's checkout is relative to `/`: its repo's whole workspace path.
        crate::git_worktree::register(
            "run-chat-holes",
            vec![crate::git_worktree::Checkout {
                mount_id: "m-3".into(),
                ..crate::git_worktree::tests::checkout("Engineering/api")
            }],
        );
        let view = ViewRun {
            run_id: "run-chat-holes".into(),
            ..view_run(proxy, api, heard, None)
        };
        let run = harness_run(None, None);
        let mounted = mount(sandbox, view, crate::protocol::BUILT_IN_HARNESS, &run).await;
        let listed = crate::git_worktree::run_file_repos(
            &crate::git_worktree::of_run("run-chat-holes"),
            &run.workdir,
            crate::rules::Rule::Allowed,
        );
        crate::git_worktree::forget("run-chat-holes");
        let mounted = mounted.unwrap();
        {
            let d = daemon.lock().unwrap();
            let line = d.mounted.as_ref().unwrap().join(" ");
            assert!(
                line.contains("--hole /Engineering/api=/var/lib/otterflo-view/repos/m-3"),
                "{line}"
            );
            assert!(!line.contains("--write-under"), "{line}");
        }
        // Where the hole is under the mount is where the agent is told its checkout is.
        assert_eq!(run.workdir, MOUNTPOINT);
        assert_eq!(listed[0]["path"], format!("{MOUNTPOINT}/Engineering/api"));
        mounted.close().await;
    }

    #[tokio::test]
    async fn a_new_daemon_takes_a_caches_files_into_its_repo_folders_before_it_mounts() {
        let daemon = Arc::new(Mutex::new(Daemon::default()));
        let sandbox = sandbox_with(daemon.clone());
        let (proxy, api, heard) = (proxy().await, TokenApi::new(), Arc::new(Heard::default()));
        crate::git_worktree::register(
            "run-adopt",
            vec![crate::git_worktree::Checkout {
                mount_id: "m-2".into(),
                relative: "api".into(),
                repo: "acme/api".into(),
                base_branch: "main".into(),
                branch: "otterflo/ENG-2-fix".into(),
                branch_made: true,
                report: Default::default(),
                url: "https://git.otterflo.example/acme/api.git".into(),
                token: "ofg_test".into(),
                author_name: "Alex Morgan".into(),
                author_email: "alex@acme.example".into(),
                commit_message: String::new(),
                sparse: false,
                server: None,
            }],
        );
        let view = ViewRun {
            run_id: "run-adopt".into(),
            ..view_run(proxy, api, heard, Some("/Engineering"))
        };
        let mounted = mount(
            sandbox,
            view,
            "opencode",
            &harness_run(Some("/Engineering"), None),
        )
        .await;
        crate::git_worktree::forget("run-adopt");
        let mounted = mounted.unwrap();
        let (adopted, was_mounted) = {
            let d = daemon.lock().unwrap();
            (d.adopted.clone(), d.mounted.is_some())
        };
        assert_eq!(
            adopted,
            [vec![
                "/Engineering/api".to_string(),
                "/var/lib/otterflo-view/repos/m-2".to_string()
            ]]
        );
        assert!(was_mounted);
        mounted.close().await;
        // The script moves only into an empty folder, never follows a link, and hands the files
        // to the daemon's user without following links either.
        let script = adopt_script();
        assert!(script.contains("[ ! -L \"$from\" ]"));
        assert!(script.contains("[ -z \"$(ls -A -- \"$to\""));
        assert!(script.contains("chown -R -h otterflo-view:otterflo-view"));
    }

    #[tokio::test]
    async fn fails_plainly_when_the_template_has_no_fuse_and_lets_nothing_in() {
        let daemon = Arc::new(Mutex::new(Daemon {
            no_fuse: true,
            ..Default::default()
        }));
        let sandbox = sandbox_with(daemon.clone());
        let (proxy, api, heard) = (proxy().await, TokenApi::new(), Arc::new(Heard::default()));
        let view = view_run(proxy.clone(), api, heard, None);
        let error = match mount(sandbox, view, "opencode", &harness_run(None, None)).await {
            Ok(_) => panic!("it mounted"),
            Err(error) => error,
        };
        assert!(
            error.starts_with("This sandbox can't mount the workspace view: its template has no FUSE (no fusermount3)"),
            "{error}"
        );
        assert!(!proxy.is_open("run-1"));
        assert!(daemon.lock().unwrap().mounted.is_none());
    }

    #[tokio::test]
    async fn a_run_the_api_refuses_gets_no_view() {
        let daemon = Arc::new(Mutex::new(Daemon::default()));
        let (proxy, api, heard) = (proxy().await, TokenApi::new(), Arc::new(Heard::default()));
        *api.answer.lock().unwrap() = Err(ApiError {
            status: 403,
            message: "Alex Morgan can no longer reach /Marketing.".into(),
        });
        let view = view_run(proxy.clone(), api, heard, Some("/Marketing"));
        let error = match mount(
            sandbox_with(daemon.clone()),
            view,
            "opencode",
            &harness_run(Some("/Marketing"), None),
        )
        .await
        {
            Ok(_) => panic!("it mounted"),
            Err(error) => error,
        };
        assert_eq!(
            error,
            "The run can't open the workspace: Alex Morgan can no longer reach /Marketing."
        );
        assert!(!proxy.is_open("run-1"));
        assert_eq!(daemon.lock().unwrap().setups, 0);
    }

    #[tokio::test]
    async fn a_daemon_that_stops_answering_is_dead_after_three_misses_and_saves_nothing() {
        let daemon = Arc::new(Mutex::new(Daemon::default()));
        let (proxy, api, heard) = (proxy().await, TokenApi::new(), Arc::new(Heard::default()));
        let view = view_run(proxy, api, heard, Some("/Marketing"));
        let mounted = mount(
            sandbox_with(daemon.clone()),
            view,
            "opencode",
            &harness_run(Some("/Marketing"), None),
        )
        .await
        .unwrap();
        daemon.lock().unwrap().dead = true;
        for _ in 0..MISSES {
            let _ = mounted.report().await;
        }
        assert!(mounted.is_dead());
        tokio::time::timeout(Duration::from_secs(1), mounted.died())
            .await
            .unwrap();
        let error = mounted.save_back().await.unwrap_err();
        assert_eq!(
            error.message,
            "The workspace view stopped working before the files were saved."
        );
        assert_eq!(daemon.lock().unwrap().saves, 0);
        mounted.close().await;
    }

    #[test]
    fn reads_the_daemons_save_back_answer_and_keeps_what_it_did_before_an_error() {
        let ok = save_result(&json!({
            "saved": ["/Marketing/tasks/MKT-1 Launch.md"], "created": [], "deleted": ["/Marketing/old.md"],
            "conflicts": [], "skipped": [["/plan.md", "Files go inside a team folder."]],
            "notes": ["Icons are set by people in Otterflo, so the icon line was kept as it was in /Marketing/tasks/MKT-1 Launch.md."],
            "error": null
        }))
        .unwrap();
        assert_eq!(ok.deleted, ["/Marketing/old.md"]);
        assert_eq!(ok.skipped[0].1, "Files go inside a team folder.");
        assert_eq!(
            ok.notes,
            [
                "Icons are set by people in Otterflo, so the icon line was kept as it was in /Marketing/tasks/MKT-1 Launch.md."
            ]
        );
        // A daemon from before notes: none.
        let older = save_result(&json!({ "saved": [], "skipped": [] })).unwrap();
        assert!(older.notes.is_empty());
        let stopped = save_result(&json!({
            "saved": ["/Marketing/plan.md"], "created": [], "deleted": [], "conflicts": [], "skipped": [],
            "error": "the storage service can't be reached"
        }))
        .unwrap_err();
        assert_eq!(stopped.message, "the storage service can't be reached.");
        assert_eq!(stopped.partial.saved, ["/Marketing/plan.md"]);
        assert!(save_result(&json!({ "saved": "nope" })).is_err());
    }

    /// The daemon's answer has storage's words for a write storage refused, not its code: those
    /// files are named in `refused`, and no other skipped file is (a refused rename isn't asked
    /// about: no new content goes where others read).
    #[test]
    fn names_the_writes_storage_refused_in_the_daemons_answer() {
        let saved = save_result(&json!({
            "skipped": [
                ["/Sales/plan.md", "You can't change this team folder"],
                ["/Sales/notes/calls.md", "This token can't upload"],
                ["/Sales/Rate card.md", "You can view this shared item, not change it."],
                ["/Sales/link", "Symbolic links are not saved."],
                ["/Sales/Brief.md", "Saved as /Sales/brief.md, but not renamed: You can't change this team folder"],
            ],
        }))
        .unwrap();
        assert_eq!(
            saved.refused,
            [
                "/Sales/plan.md",
                "/Sales/notes/calls.md",
                "/Sales/Rate card.md"
            ]
        );
        assert_eq!(saved.skipped.len(), 5);
    }

    /// A storage service that answers every request and keeps each one's Authorization header.
    async fn recording_storage() -> (String, Arc<Mutex<Vec<String>>>) {
        let seen: Arc<Mutex<Vec<String>>> = Arc::default();
        let log = seen.clone();
        let app = axum::Router::new().fallback(move |headers: axum::http::HeaderMap| {
            let log = log.clone();
            async move {
                let auth = headers
                    .get("authorization")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .to_string();
                log.lock().unwrap().push(auth);
                axum::Json(json!({ "nodes": [] }))
            }
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (url, seen)
    }

    /// The Authorization the proxy sends storage for a request with the token file's view token.
    async fn sent_through(proxy: &StorageProxy, file: &[u8], seen: &Mutex<Vec<String>>) -> String {
        let view: Value = serde_json::from_slice(file).unwrap();
        let status = reqwest::Client::new()
            .get(format!("{}/v1/tree", proxy.local_url()))
            .bearer_auth(view["token"].as_str().unwrap())
            .send()
            .await
            .unwrap()
            .status();
        assert_eq!(status, 200);
        seen.lock().unwrap().pop().unwrap()
    }

    /// Save-back asks the API for the run's token right then (one call) and puts it on the proxy,
    /// noting the API's `sharedWrites`; after the person's OK, `save_again` asks again, puts the
    /// new token on the proxy and, as a view token, in the daemon's token file, and the daemon
    /// saves again.
    #[tokio::test]
    async fn save_back_saves_with_a_token_asked_for_then_and_save_again_with_the_next() {
        let (storage_url, seen) = recording_storage().await;
        let daemon = Arc::new(Mutex::new(Daemon::default()));
        let (proxy, api, heard) = (proxy().await, TokenApi::new(), Arc::new(Heard::default()));
        let view = ViewRun {
            storage_url,
            ..view_run(proxy.clone(), api.clone(), heard, Some("/Marketing"))
        };
        let mounted = mount(
            sandbox_with(daemon.clone()),
            view,
            "opencode",
            &harness_run(Some("/Marketing"), None),
        )
        .await
        .unwrap();
        // The run reads its person's own Gmail: the API's tokens can't write now, and say why.
        let read_only = StorageToken {
            shared_writes: Some(sam_taylors_gmail()),
            ..storage_token(json!({ MARKETING: ["list", "read"] }))
        };
        *api.answer.lock().unwrap() = Ok(read_only.clone());
        daemon.lock().unwrap().saves_next.push_back(
            json!({ "skipped": [["/Marketing/plan.md", "You can't change this team folder"]] }),
        );
        let asked = api.asked.load(Ordering::SeqCst);
        let first = mounted.save_back().await.unwrap();
        assert_eq!(first.refused, ["/Marketing/plan.md"]);
        assert_eq!(api.asked.load(Ordering::SeqCst), asked + 1);
        assert_eq!(mounted.shared_writes(), Some(sam_taylors_gmail()));
        let file = daemon.lock().unwrap().files[TOKEN_FILE].clone();
        assert_eq!(
            sent_through(&proxy, &file, &seen).await,
            format!("Bearer {}", read_only.token)
        );

        // Allowed: the API's next token writes.
        let writes = storage_token(json!({ MARKETING: ["list", "read", "write"] }));
        *api.answer.lock().unwrap() = Ok(writes.clone());
        daemon
            .lock()
            .unwrap()
            .saves_next
            .push_back(json!({ "saved": ["/Marketing/plan.md"] }));
        let again = mounted.save_again().await.unwrap();
        assert_eq!(again.saved, ["/Marketing/plan.md"]);
        assert!(again.refused.is_empty());
        assert_eq!(mounted.shared_writes(), None);
        let file = {
            let d = daemon.lock().unwrap();
            assert_eq!(d.saves, 2);
            let file = d.files[TOKEN_FILE].clone();
            assert_eq!(
                d.tokens_at_save[1], file,
                "written before the second save-back"
            );
            file
        };
        assert_eq!(
            token_roots(&file),
            json!({ MARKETING: ["list", "read", "write"] })
        );
        assert_eq!(
            sent_through(&proxy, &file, &seen).await,
            format!("Bearer {}", writes.token)
        );
        mounted.close().await;
    }

    /// Without a token to save with, the view saves nothing: the files stay in its draft.
    #[tokio::test]
    async fn saves_nothing_when_the_runs_token_cant_be_had_at_save_time() {
        let daemon = Arc::new(Mutex::new(Daemon::default()));
        let (proxy, api, heard) = (proxy().await, TokenApi::new(), Arc::new(Heard::default()));
        let view = view_run(proxy, api.clone(), heard, Some("/Marketing"));
        let mounted = mount(
            sandbox_with(daemon.clone()),
            view,
            "opencode",
            &harness_run(Some("/Marketing"), None),
        )
        .await
        .unwrap();
        *api.answer.lock().unwrap() = Err(ApiError {
            status: 0,
            message: "The API at http://api:4302 is not reachable.".into(),
        });
        let error = mounted.save_back().await.unwrap_err();
        assert_eq!(
            error.message,
            "The run could not get a current storage token to save its files: The API at http://api:4302 is not reachable."
        );
        assert_eq!(daemon.lock().unwrap().saves, 0);
        mounted.close().await;
    }

    /// A view run that used its person's own account: the daemon's first save-back is refused,
    /// one `save_shared` card names those files, the person allows, and the daemon saves them
    /// with the token minted after the OK. The two save-backs read as one.
    #[tokio::test]
    async fn a_view_run_asks_before_saving_where_others_can_read_and_saves_again_once_allowed() {
        use crate::harness::{Outcome, SAVE_SHARED, Status, run_in_sandbox};
        use crate::sandbox::testing::FakeProvider;
        let refused = json!({
            "deleted": ["/Sales/old.md"],
            "skipped": [
                ["/Sales/plan.md", "You can't change this team folder"],
                ["/Sales/notes/calls.md", "This token can't upload"],
                ["/Sales/link", "Symbolic links are not saved."],
            ],
        });
        let saved = json!({
            "saved": ["/Sales/plan.md"],
            "created": ["/Sales/notes/calls.md"],
            "deleted": ["/Sales/old.md"],
            "skipped": [["/Sales/link", "Symbolic links are not saved."]],
        });
        let daemon = Arc::new(Mutex::new(Daemon {
            saves_next: [refused, saved].into(),
            ..Default::default()
        }));
        let provider = FakeProvider::default();
        let configured = daemon.clone();
        *provider.configure.lock().unwrap() =
            Box::new(move |sandbox| fake_daemon(sandbox, configured.clone()));
        let (proxy, api, heard) = (proxy().await, TokenApi::new(), Arc::new(Heard::default()));
        register(ViewRun {
            run_id: "run-asks".into(),
            ..view_run(proxy.clone(), api.clone(), heard, Some("/Sales"))
        });
        let run = run_with_view("run-asks", "/Sales");
        let allowed = api.clone();
        let person = Person::allowing(move || {
            *allowed.answer.lock().unwrap() = Ok(storage_token(
                json!({ MARKETING: ["list", "read", "write"] }),
            ));
        });
        let reading = api.clone();
        let result = run_in_sandbox(
            &provider,
            "otterflo-sandbox:test",
            "opencode",
            &run,
            &person,
            &CancellationToken::new(),
            || Ok(()),
            Box::new(move |_sandbox| {
                Box::pin(async move {
                    // The run reads its person's own Gmail: the API's tokens can't write now.
                    *reading.answer.lock().unwrap() = Ok(StorageToken {
                        shared_writes: Some(sam_taylors_gmail()),
                        ..storage_token(json!({ MARKETING: ["list", "read"] }))
                    });
                    Ok(Outcome {
                        status: Status::Finished,
                        summary: "Planned.".into(),
                        notes: Vec::new(),
                    })
                })
            }),
        )
        .await;
        forget("run-asks");
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        assert_eq!(
            result.changed_files,
            ["/Sales/notes/calls.md", "/Sales/plan.md"]
        );
        assert_eq!(
            result.skipped,
            [(
                "/Sales/link".to_string(),
                "Symbolic links are not saved.".to_string()
            )]
        );
        assert_eq!(result.deleted, ["/Sales/old.md"]);
        let asked = person.asked();
        assert_eq!(asked.len(), 1);
        assert_eq!(asked[0].tool, SAVE_SHARED);
        assert_eq!(asked[0].title, "Save Claude Code's changes in Sales?");
        assert_eq!(
            asked[0].input,
            json!({ "files": ["/Sales/notes/calls.md", "/Sales/plan.md"], "fileCount": 2 })
        );
        let d = daemon.lock().unwrap();
        assert_eq!(d.saves, 2);
        // The second save-back found the view token of the token minted after the OK.
        assert_eq!(
            token_roots(&d.tokens_at_save[1]),
            json!({ MARKETING: ["list", "read", "write"] })
        );
        drop(d);
        assert!(!proxy.is_open("run-asks"));
    }

    fn run_with_view(run_id: &str, folder: &str) -> HarnessRun {
        let mut run = harness_run(Some(folder), Some("# Map"));
        run.run_id = run_id.into();
        run.files = Some(crate::harness::HarnessFiles {
            storage_url: "http://storage:4303".into(),
            folder: folder.into(),
            tokens: crate::storage::testing::tokens(&["unused-storage-token"]),
            retry: crate::workspace::DEFAULT_RETRY,
        });
        run
    }

    #[tokio::test]
    async fn a_run_with_the_view_works_in_its_folder_and_saves_through_the_daemon() {
        use crate::harness::{Outcome, Status, run_in_sandbox};
        use crate::sandbox::testing::FakeProvider;
        let daemon = Arc::new(Mutex::new(Daemon {
            save: Some(
                json!({ "saved": ["/Marketing/Spring launch/plan.md"], "created": [], "deleted": [], "conflicts": [], "skipped": [], "error": null }),
            ),
            ..Default::default()
        }));
        let provider = FakeProvider::default();
        let configured = daemon.clone();
        *provider.configure.lock().unwrap() =
            Box::new(move |sandbox| fake_daemon(sandbox, configured.clone()));
        let (proxy, api, heard) = (proxy().await, TokenApi::new(), Arc::new(Heard::default()));
        register(ViewRun {
            run_id: "run-view".into(),
            ..view_run(proxy.clone(), api, heard, Some("/Marketing/Spring launch"))
        });
        let run = run_with_view("run-view", "/Marketing/Spring launch");
        let result = run_in_sandbox(
            &provider,
            "otterflo-sandbox:test",
            "opencode",
            &run,
            &crate::workspace_view::tests::Heard::default(),
            &CancellationToken::new(),
            || Ok(()),
            Box::new(|sandbox| {
                Box::pin(async move {
                    assert_eq!(sandbox.workdir(), MOUNTPOINT);
                    Ok(Outcome {
                        status: Status::Finished,
                        summary: "Planned.".into(),
                        notes: Vec::new(),
                    })
                })
            }),
        )
        .await;
        forget("run-view");
        assert_eq!(result.status, Status::Finished, "{}", result.summary);
        assert_eq!(result.changed_files, ["/Marketing/Spring launch/plan.md"]);
        let created = provider.created.lock().unwrap()[0].0.clone();
        assert_eq!(created.workdir.as_deref(), Some(MOUNTPOINT));
        let d = daemon.lock().unwrap();
        assert!(d.mounted.is_some());
        assert_eq!(d.saves, 1);
        // The map is the view's virtual files: nothing was written into the view itself.
        assert!(d.files.contains_key(&format!("{MAP_DIR}/AGENTS.md")));
        drop(d);
        assert!(!proxy.is_open("run-view"));
    }

    #[tokio::test(start_paused = true)]
    async fn a_daemon_that_dies_during_the_run_fails_it_saying_so() {
        use crate::harness::{Status, run_in_sandbox};
        use crate::sandbox::testing::FakeProvider;
        let daemon = Arc::new(Mutex::new(Daemon::default()));
        let provider = FakeProvider::default();
        let configured = daemon.clone();
        *provider.configure.lock().unwrap() =
            Box::new(move |sandbox| fake_daemon(sandbox, configured.clone()));
        let (proxy, api, heard) = (proxy().await, TokenApi::new(), Arc::new(Heard::default()));
        register(ViewRun {
            run_id: "run-dies".into(),
            ..view_run(proxy, api, heard, Some("/Marketing"))
        });
        let run = run_with_view("run-dies", "/Marketing");
        let dying = daemon.clone();
        let result = run_in_sandbox(
            &provider,
            "otterflo-sandbox:test",
            "opencode",
            &run,
            &crate::workspace_view::tests::Heard::default(),
            &CancellationToken::new(),
            || Ok(()),
            Box::new(move |_sandbox| {
                Box::pin(async move {
                    dying.lock().unwrap().dead = true;
                    tokio::time::sleep(Duration::from_secs(3600)).await;
                    unreachable!("the agent is stopped first");
                })
            }),
        )
        .await;
        forget("run-dies");
        assert_eq!(result.status, Status::Failed);
        assert_eq!(result.summary, format!("The run failed: {DIED}"));
        assert!(
            result.save_error.as_deref().is_some_and(|e| e
                .starts_with("The workspace view stopped working before the files were saved.")),
            "{:?}",
            result.save_error
        );
    }
}
