//! Sandboxes for runs, as contracts/agent-runs.md has them under "Agent kinds" and "Sessions":
//! one per session, paused between its runs, where the agent works on a copy of the run's
//! folder. `docker.rs` provides them.

use async_trait::async_trait;
use bytes::Bytes;
use std::collections::BTreeMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::AsyncWrite;
use tokio::sync::mpsc;

/// A sandbox's network.
/// - `None`: no network at all.
/// - `Internal`: only its own network, where it reaches the MCP gateway and the model proxy by
///   name, and nothing else.
/// - `Egress`: its own network plus the internet.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SandboxNetwork {
    None,
    Internal,
    Egress,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ErrorCode {
    DockerUnavailable,
    DockerError,
    ImageMissing,
    NotFound,
    Invalid,
    NoNetwork,
    /// A file is larger than the reader takes.
    TooLarge,
}

/// A sandbox operation that failed. The message is plain and safe to show.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
#[error("{message}")]
pub struct SandboxError {
    pub code: ErrorCode,
    pub message: String,
    /// The Docker Engine API's status, when there was one.
    pub status: Option<u16>,
}

impl SandboxError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            status: None,
        }
    }

    pub fn status(mut self, status: u16) -> Self {
        self.status = Some(status);
        self
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Limits {
    pub cpus: f64,
    pub memory_mb: u64,
    /// Most processes and threads at once.
    pub pids: i64,
}

pub const DEFAULT_LIMITS: Limits = Limits {
    cpus: 2.0,
    memory_mb: 2048,
    pids: 512,
};

#[derive(Clone, Debug, Default)]
pub struct CreateOptions {
    pub image: String,
    pub env: BTreeMap<String, String>,
    pub network: Option<SandboxNetwork>,
    /// The folder commands run in. Default: the image's working directory.
    pub workdir: Option<String>,
    pub limits: Option<Limits>,
    /// Labels to find the sandbox by, such as the run id.
    pub labels: BTreeMap<String, String>,
    /// Named volumes to mount: dependency caches (`dep_cache.rs`). Docker mounts them, one at a
    /// writable folder's path in place of its tmpfs; E2B has no volumes and leaves them out.
    pub volumes: Vec<VolumeMount>,
    /// Host folders to mount, with `rslave` propagation: a server's workspace view
    /// (`host_view.rs`). Docker only; E2B leaves them out.
    pub binds: Vec<BindMount>,
}

/// A host folder a Docker sandbox mounts. Mounts made later under it on the host reach the
/// sandbox (`rslave`), so a view's daemon started again is seen without a new sandbox.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct BindMount {
    pub source: String,
    pub target: String,
    pub read_only: bool,
}

/// A named volume a sandbox mounts, which outlives it (contracts/agent-runs.md, "Dependency
/// caches"). Made when missing, with `labels`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct VolumeMount {
    pub name: String,
    pub target: String,
    pub read_only: bool,
    pub labels: BTreeMap<String, String>,
}

#[derive(Clone, Debug, Default)]
pub struct ExecOptions {
    pub cwd: Option<String>,
    pub env: BTreeMap<String, String>,
    pub timeout: Option<Duration>,
    /// Written to the command's standard input, which is then closed.
    pub stdin: Option<Vec<u8>>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ExecResult {
    pub exit_code: i64,
    /// The bytes as the command wrote them, NUL-separated listings included. `stdout_text`
    /// decodes them for people.
    pub stdout: Vec<u8>,
    /// Safe text: invalid bytes replaced, NUL removed.
    pub stderr: String,
    /// The output was longer than the sandbox keeps, so it was cut.
    pub truncated: bool,
}

impl ExecResult {
    /// The output as safe text: invalid bytes replaced, NUL removed.
    pub fn stdout_text(&self) -> String {
        crate::text::from_sandbox(&self.stdout)
    }
}

#[derive(Clone, Debug)]
pub struct SandboxFile {
    /// Absolute, or relative to the sandbox's workdir.
    pub path: String,
    pub content: Vec<u8>,
    /// Permission bits. Default 0o644, or 0o640 for read-only files.
    pub mode: Option<u32>,
    /// The sandbox user can read the file but not change it.
    pub read_only: bool,
}

impl SandboxFile {
    pub fn new(path: impl Into<String>, content: impl Into<Vec<u8>>) -> Self {
        Self {
            path: path.into(),
            content: content.into(),
            mode: None,
            read_only: false,
        }
    }

    pub fn read_only(path: impl Into<String>, content: impl Into<Vec<u8>>) -> Self {
        Self {
            path: path.into(),
            content: content.into(),
            mode: None,
            read_only: true,
        }
    }
}

/// A process that keeps running, for agents that speak over stdio (ACP). Its output arrives in
/// chunks with backpressure, so a chatty process never makes the runner buffer without bound.
pub struct SandboxProcess {
    pub stdin: Pin<Box<dyn AsyncWrite + Send>>,
    pub stdout: mpsc::Receiver<Bytes>,
    pub stderr: mpsc::Receiver<Bytes>,
    /// Resolves with the exit code when the process ends (-1 when it is not known).
    pub exit: Pin<Box<dyn Future<Output = i64> + Send>>,
}

/// A process in a pseudo-terminal, for a person to type into: a cloud machine's sign-in
/// (contracts/agent-runs.md, "Signing in"). Its output is the terminal's bytes as they come.
pub struct SandboxTerminal {
    pub pid: u32,
    pub output: mpsc::Receiver<Bytes>,
    /// Resolves with the exit code when the process ends (-1 when it is not known).
    pub exit: Pin<Box<dyn Future<Output = i64> + Send>>,
    pub control: Arc<dyn TerminalControl>,
}

/// What a person does to a terminal.
#[async_trait]
pub trait TerminalControl: Send + Sync {
    /// Keystrokes, as typed.
    async fn input(&self, bytes: &[u8]) -> Result<(), SandboxError>;
    async fn resize(&self, cols: u32, rows: u32) -> Result<(), SandboxError>;
    /// Ends its process.
    async fn kill(&self) -> Result<(), SandboxError>;
}

#[async_trait]
pub trait Sandbox: Send + Sync {
    fn id(&self) -> &str;
    fn workdir(&self) -> &str;
    async fn exec(
        &self,
        command: &[String],
        options: ExecOptions,
    ) -> Result<ExecResult, SandboxError>;
    async fn spawn(
        &self,
        command: &[String],
        cwd: Option<&str>,
        env: &BTreeMap<String, String>,
    ) -> Result<SandboxProcess, SandboxError>;
    /// Runs a command as root, for the runner's own work in the sandbox, never the agent's: the
    /// workspace view's daemon (contracts/workspace-view.md, "Runs"). Docker sandboxes don't.
    async fn exec_root(
        &self,
        command: &[String],
        options: ExecOptions,
    ) -> Result<ExecResult, SandboxError> {
        let _ = (command, options);
        Err(SandboxError::new(
            ErrorCode::Invalid,
            "This sandbox doesn't run the runner's own commands as root.",
        ))
    }
    /// Writes files, creating missing folders.
    async fn write_files(&self, files: Vec<SandboxFile>) -> Result<(), SandboxError>;
    /// Reads one file of at most `max_bytes`. `NotFound` when it is missing, `TooLarge` when it
    /// is bigger, without reading the rest.
    async fn read_file(&self, path: &str, max_bytes: u64) -> Result<Vec<u8>, SandboxError>;
    /// Marks the sandbox as kept until `until_ms` (ms since the epoch), so the sweeps that clean
    /// up after a runner leave it alone until then.
    async fn keep_until(&self, until_ms: i64) -> Result<(), SandboxError>;
    /// Removes the sandbox and its network.
    async fn stop(&self) -> Result<(), SandboxError>;
    /// Why the provider itself ended the sandbox under a run, in plain words, when that is what
    /// happened: E2B's limit on how long a sandbox runs (`E2B_MAX_TIMEOUT_SECONDS`). None: as far
    /// as the runner can tell, it didn't.
    fn ended_by_provider(&self) -> Option<String> {
        None
    }
    /// The sandbox's own label for the run-token proxies' names (`run_hosts.rs`), when it has
    /// one: an E2B sandbox made with `RUN_HOST_NAMES=on`.
    fn host_label(&self) -> Option<String> {
        None
    }
    /// Pauses the sandbox between runs of its session (contracts/agent-runs.md, "Sessions"): its
    /// processes stop and it uses no CPU; its disk stays, and its memory too where the provider
    /// can (`ProviderCapabilities::memory_snapshot`). `SandboxProvider::connect` resumes it.
    /// Pausing a paused sandbox does nothing.
    async fn pause(&self) -> Result<(), SandboxError>;
    /// The memory the sandbox holds now, in bytes, for the paused cap (contracts/agent-runs.md,
    /// "Paused cap"). None: the provider can't tell, or holds it elsewhere (E2B).
    async fn memory_bytes(&self) -> Option<u64> {
        None
    }
}

/// What a provider's sandboxes can do between runs.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ProviderCapabilities {
    /// `Sandbox::pause` freezes the sandbox. Without it, a paused session's sandbox keeps running
    /// idle until its session ends.
    pub pause: bool,
    /// A paused sandbox keeps its memory (running processes) as well as its disk.
    pub memory_snapshot: bool,
}

#[async_trait]
pub trait SandboxProvider: Send + Sync {
    async fn create(&self, options: CreateOptions) -> Result<Arc<dyn Sandbox>, SandboxError>;
    /// Reattaches to a running or paused sandbox by its `Sandbox::id`, resuming it if paused.
    /// `NotFound` when it is gone (removed, stopped, or never one of this provider's sandboxes).
    async fn connect(&self, id: &str) -> Result<Arc<dyn Sandbox>, SandboxError>;
    fn capabilities(&self) -> ProviderCapabilities;
}

pub fn command(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|part| part.to_string()).collect()
}

#[cfg(test)]
pub mod testing {
    //! An in-memory sandbox for tests. It understands the few commands the runner runs (mkdir,
    //! find -printf, xargs sha256sum) and hands anything else to `on_exec`.
    use super::*;
    use std::collections::{HashMap, HashSet};
    use std::sync::Mutex;

    type ExecHandler = Box<dyn Fn(&[String], &ExecOptions) -> Option<ExecResult> + Send + Sync>;
    /// The first word of a command a fake sandbox ran as root (`exec_root`).
    pub const ROOT: &str = "[root]";
    type SpawnHandler =
        Box<dyn Fn(&[String], &BTreeMap<String, String>) -> SandboxProcess + Send + Sync>;
    /// A process started in a fake sandbox: its command, working directory and environment.
    pub type Spawned = (Vec<String>, Option<String>, BTreeMap<String, String>);
    type Configure = Box<dyn Fn(&FakeSandbox) + Send + Sync>;

    pub struct FakeSandbox {
        pub id: String,
        pub workdir: String,
        pub files: Mutex<HashMap<String, Vec<u8>>>,
        pub read_only: Mutex<HashSet<String>>,
        pub folders: Mutex<HashSet<String>>,
        pub spawns: Mutex<Vec<Spawned>>,
        pub stopped: Mutex<bool>,
        /// Paused between runs of its session.
        pub paused: Mutex<bool>,
        /// How often it was paused, and resumed by `connect`.
        pub pauses: Mutex<usize>,
        /// What `memory_bytes` says.
        pub memory: Mutex<Option<u64>>,
        pub resumes: Mutex<usize>,
        /// Until when it was kept, if it was.
        pub kept_until: Mutex<Option<i64>>,
        /// Every command it ran, in order.
        pub execs: Mutex<Vec<Vec<String>>>,
        pub on_exec: Mutex<Option<ExecHandler>>,
        pub on_spawn: Mutex<Option<SpawnHandler>>,
        /// What `ended_by_provider` says.
        pub ended_by: Mutex<Option<String>>,
    }

    impl FakeSandbox {
        pub fn new(workdir: &str) -> Arc<FakeSandbox> {
            Self::with_id("fake-sandbox", workdir)
        }

        pub fn with_id(id: &str, workdir: &str) -> Arc<FakeSandbox> {
            let sandbox = Arc::new(FakeSandbox {
                id: id.to_string(),
                workdir: workdir.to_string(),
                files: Mutex::default(),
                read_only: Mutex::default(),
                folders: Mutex::default(),
                spawns: Mutex::default(),
                stopped: Mutex::new(false),
                paused: Mutex::new(false),
                pauses: Mutex::new(0),
                memory: Mutex::new(None),
                resumes: Mutex::new(0),
                kept_until: Mutex::new(None),
                execs: Mutex::default(),
                on_exec: Mutex::new(None),
                on_spawn: Mutex::new(None),
                ended_by: Mutex::new(None),
            });
            sandbox.mkdir(workdir);
            sandbox
        }

        fn resolve(&self, path: &str) -> String {
            let joined = if path.starts_with('/') {
                path.to_string()
            } else {
                format!("{}/{path}", self.workdir.trim_end_matches('/'))
            };
            normalize(&joined)
        }

        fn mkdir(&self, path: &str) {
            let mut folders = self.folders.lock().unwrap();
            let mut current = normalize(path);
            while current != "/" && !current.is_empty() {
                folders.insert(current.clone());
                current = parent(&current);
            }
        }

        /// The text of a file.
        pub fn text(&self, path: &str) -> Option<String> {
            self.files
                .lock()
                .unwrap()
                .get(&self.resolve(path))
                .map(|b| String::from_utf8_lossy(b).into_owned())
        }

        /// Whether the sandbox has this folder.
        pub fn has_folder(&self, path: &str) -> bool {
            self.folders.lock().unwrap().contains(&self.resolve(path))
        }

        /// Writes a file as the agent would.
        pub fn put(&self, path: &str, content: &str) {
            let absolute = self.resolve(path);
            self.mkdir(&parent(&absolute));
            self.files
                .lock()
                .unwrap()
                .insert(absolute, content.as_bytes().to_vec());
        }

        pub fn remove(&self, path: &str) {
            self.files.lock().unwrap().remove(&self.resolve(path));
        }

        pub fn is_stopped(&self) -> bool {
            *self.stopped.lock().unwrap()
        }

        pub fn is_paused(&self) -> bool {
            *self.paused.lock().unwrap()
        }

        fn refuse(&self) -> Result<(), SandboxError> {
            if self.is_stopped() {
                return Err(SandboxError::new(
                    ErrorCode::Invalid,
                    "The sandbox has stopped.",
                ));
            }
            if self.is_paused() {
                return Err(SandboxError::new(
                    ErrorCode::Invalid,
                    "The sandbox is paused.",
                ));
            }
            Ok(())
        }

        fn find(&self, cwd: &str, args: &[String]) -> String {
            let mut prune = HashSet::new();
            for pair in args.windows(2) {
                if pair[0] == "-name" {
                    prune.insert(pair[1].clone());
                }
            }
            let mut records: Vec<String> = self
                .files
                .lock()
                .unwrap()
                .iter()
                .filter_map(|(path, content)| {
                    let relative = path.strip_prefix(&format!("{}/", cwd.trim_end_matches('/')))?;
                    if relative.split('/').any(|segment| prune.contains(segment)) {
                        return None;
                    }
                    Some(format!("{} {relative}\0", content.len()))
                })
                .collect();
            records.sort();
            records.concat()
        }
    }

    pub fn normalize(path: &str) -> String {
        let mut parts: Vec<&str> = Vec::new();
        for part in path.split('/') {
            match part {
                "" | "." => {}
                ".." => {
                    parts.pop();
                }
                other => parts.push(other),
            }
        }
        format!("/{}", parts.join("/"))
    }

    fn parent(path: &str) -> String {
        match path.rfind('/') {
            Some(0) | None => "/".into(),
            Some(i) => path[..i].to_string(),
        }
    }

    fn ok(stdout: impl Into<Vec<u8>>) -> ExecResult {
        ExecResult {
            exit_code: 0,
            stdout: stdout.into(),
            stderr: String::new(),
            truncated: false,
        }
    }

    #[async_trait]
    impl Sandbox for FakeSandbox {
        fn id(&self) -> &str {
            &self.id
        }
        fn ended_by_provider(&self) -> Option<String> {
            self.ended_by.lock().unwrap().clone()
        }

        /// As `exec`, recorded and handed to `on_exec` with `ROOT` in front of the command.
        async fn exec_root(
            &self,
            command: &[String],
            options: ExecOptions,
        ) -> Result<ExecResult, SandboxError> {
            let mut marked = vec![ROOT.to_string()];
            marked.extend(command.iter().cloned());
            self.exec(&marked, options).await
        }

        fn workdir(&self) -> &str {
            &self.workdir
        }

        async fn exec(
            &self,
            command: &[String],
            options: ExecOptions,
        ) -> Result<ExecResult, SandboxError> {
            self.refuse()?;
            self.execs.lock().unwrap().push(command.to_vec());
            if let Some(handler) = self.on_exec.lock().unwrap().as_ref()
                && let Some(result) = handler(command, &options)
            {
                return Ok(result);
            }
            let cwd = options.cwd.clone().unwrap_or_else(|| self.workdir.clone());
            let program = command.first().map(String::as_str).unwrap_or("");
            let args = &command[1.min(command.len())..];
            match program {
                // `rm -f`, and with `-r` a folder with what is in it.
                "rm" => {
                    let recursive = args
                        .iter()
                        .any(|a| a.starts_with('-') && !a.starts_with("--") && a.contains('r'));
                    let mut files = self.files.lock().unwrap();
                    let mut folders = self.folders.lock().unwrap();
                    for arg in args.iter().filter(|a| !a.starts_with('-')) {
                        let path = normalize(&format!("{cwd}/{arg}"));
                        files.remove(&path);
                        if recursive {
                            let inside = format!("{path}/");
                            files.retain(|key, _| !key.starts_with(&inside));
                            folders.retain(|key| *key != path && !key.starts_with(&inside));
                        }
                    }
                    Ok(ok(Vec::new()))
                }
                // `mv -T -- <from> <to>`: a file or a folder, with what is in it; refused when
                // `to` is there.
                "mv" => {
                    let paths: Vec<String> = args
                        .iter()
                        .filter(|a| !a.starts_with('-'))
                        .map(|a| normalize(&format!("{cwd}/{a}")))
                        .collect();
                    let [from, to] = paths.as_slice() else {
                        return Ok(ExecResult {
                            exit_code: 1,
                            ..ok(Vec::new())
                        });
                    };
                    let inside = |path: &str, folder: &str| {
                        path == folder || path.starts_with(&format!("{folder}/"))
                    };
                    let mut files = self.files.lock().unwrap();
                    let mut folders = self.folders.lock().unwrap();
                    let exists =
                        |files: &HashMap<String, Vec<u8>>, folders: &HashSet<String>, p: &str| {
                            files.contains_key(p) || folders.contains(p)
                        };
                    if !exists(&files, &folders, from) || exists(&files, &folders, to) {
                        return Ok(ExecResult {
                            exit_code: 1,
                            stderr: "mv: cannot move".into(),
                            ..ok(Vec::new())
                        });
                    }
                    let move_key = |key: &str| format!("{to}{}", &key[from.len()..]);
                    let moved: Vec<String> =
                        files.keys().filter(|k| inside(k, from)).cloned().collect();
                    for key in moved {
                        let content = files.remove(&key).unwrap();
                        files.insert(move_key(&key), content);
                    }
                    let moved: Vec<String> = folders
                        .iter()
                        .filter(|k| inside(k, from))
                        .cloned()
                        .collect();
                    for key in moved {
                        folders.remove(&key);
                        folders.insert(move_key(&key));
                    }
                    Ok(ok(Vec::new()))
                }
                // `rmdir --ignore-fail-on-non-empty -- <folders>`: each empty one goes.
                "rmdir" => {
                    let files = self.files.lock().unwrap();
                    let mut folders = self.folders.lock().unwrap();
                    for arg in args.iter().filter(|a| !a.starts_with('-')) {
                        let path = normalize(&format!("{cwd}/{arg}"));
                        let prefix = format!("{path}/");
                        let empty = !files.keys().any(|k| k.starts_with(&prefix))
                            && !folders.iter().any(|k| k.starts_with(&prefix));
                        if empty {
                            folders.remove(&path);
                        }
                    }
                    Ok(ok(Vec::new()))
                }
                "mkdir" => {
                    for arg in args.iter().filter(|a| !a.starts_with('-')) {
                        let path = if arg.starts_with('/') {
                            arg.clone()
                        } else {
                            format!("{cwd}/{arg}")
                        };
                        self.mkdir(&path);
                    }
                    Ok(ok(String::new()))
                }
                "find" if args.iter().any(|a| a == "-printf") => Ok(ok(self.find(&cwd, args))),
                "xargs" if args.iter().any(|a| a == "sha256sum") => {
                    let stdin =
                        String::from_utf8_lossy(options.stdin.as_deref().unwrap_or_default())
                            .into_owned();
                    let files = self.files.lock().unwrap();
                    let mut out = String::new();
                    let mut missing = false;
                    for path in stdin.split('\0').filter(|p| !p.is_empty()) {
                        // As sha256sum does, a file that isn't there is left out, and xargs exits 123.
                        let Some(content) = files.get(&normalize(&format!("{cwd}/{path}"))) else {
                            missing = true;
                            continue;
                        };
                        out.push_str(&format!("{}  {path}\0", crate::workspace::sha256(content)));
                    }
                    Ok(ExecResult {
                        exit_code: if missing { 123 } else { 0 },
                        ..ok(out)
                    })
                }
                _ => Ok(ExecResult {
                    exit_code: 127,
                    stdout: Vec::new(),
                    stderr: format!("{program}: not found"),
                    truncated: false,
                }),
            }
        }

        async fn spawn(
            &self,
            command: &[String],
            cwd: Option<&str>,
            env: &BTreeMap<String, String>,
        ) -> Result<SandboxProcess, SandboxError> {
            self.refuse()?;
            self.spawns.lock().unwrap().push((
                command.to_vec(),
                cwd.map(str::to_string),
                env.clone(),
            ));
            match self.on_spawn.lock().unwrap().as_ref() {
                Some(handler) => Ok(handler(command, env)),
                None => Err(SandboxError::new(
                    ErrorCode::Invalid,
                    "This fake sandbox has no process to start.",
                )),
            }
        }

        async fn write_files(&self, files: Vec<SandboxFile>) -> Result<(), SandboxError> {
            for file in files {
                let path = self.resolve(&file.path);
                self.mkdir(&parent(&path));
                if file.read_only {
                    self.read_only.lock().unwrap().insert(path.clone());
                }
                self.files.lock().unwrap().insert(path, file.content);
            }
            Ok(())
        }

        async fn read_file(&self, path: &str, max_bytes: u64) -> Result<Vec<u8>, SandboxError> {
            let content = self
                .files
                .lock()
                .unwrap()
                .get(&self.resolve(path))
                .cloned()
                .ok_or_else(|| {
                    SandboxError::new(
                        ErrorCode::NotFound,
                        format!("No file at {path} in the sandbox."),
                    )
                })?;
            if content.len() as u64 > max_bytes {
                return Err(SandboxError::new(
                    ErrorCode::TooLarge,
                    format!("Larger than {max_bytes} bytes."),
                ));
            }
            Ok(content)
        }

        async fn keep_until(&self, until_ms: i64) -> Result<(), SandboxError> {
            *self.kept_until.lock().unwrap() = Some(until_ms);
            Ok(())
        }

        async fn stop(&self) -> Result<(), SandboxError> {
            *self.stopped.lock().unwrap() = true;
            Ok(())
        }

        async fn pause(&self) -> Result<(), SandboxError> {
            if self.is_stopped() {
                return Err(SandboxError::new(
                    ErrorCode::NotFound,
                    "The sandbox is gone.",
                ));
            }
            let mut paused = self.paused.lock().unwrap();
            if !*paused {
                *paused = true;
                *self.pauses.lock().unwrap() += 1;
            }
            Ok(())
        }

        async fn memory_bytes(&self) -> Option<u64> {
            *self.memory.lock().unwrap()
        }
    }

    /// Hands out one FakeSandbox per session (or per run) and remembers the options it got.
    pub struct FakeProvider {
        pub created: Mutex<Vec<(CreateOptions, Arc<FakeSandbox>)>>,
        pub configure: Mutex<Configure>,
        pub capabilities: Mutex<ProviderCapabilities>,
        /// Ids `connect` was called with, in order.
        pub connects: Mutex<Vec<String>>,
    }

    impl Default for FakeProvider {
        fn default() -> Self {
            FakeProvider {
                created: Mutex::default(),
                configure: Mutex::new(Box::new(|_| {})),
                capabilities: Mutex::new(ProviderCapabilities {
                    pause: true,
                    memory_snapshot: false,
                }),
                connects: Mutex::default(),
            }
        }
    }

    impl FakeProvider {
        pub fn sandbox(&self) -> Arc<FakeSandbox> {
            self.created
                .lock()
                .unwrap()
                .first()
                .expect("a sandbox was created")
                .1
                .clone()
        }
    }

    #[async_trait]
    impl SandboxProvider for FakeProvider {
        async fn create(&self, options: CreateOptions) -> Result<Arc<dyn Sandbox>, SandboxError> {
            let mut created = self.created.lock().unwrap();
            // The first is "fake-sandbox", as tests of one run expect; later ones are numbered.
            let id = match created.len() {
                0 => "fake-sandbox".to_string(),
                n => format!("fake-sandbox-{}", n + 1),
            };
            let sandbox =
                FakeSandbox::with_id(&id, options.workdir.as_deref().unwrap_or("/workspace"));
            (self.configure.lock().unwrap())(&sandbox);
            created.push((options, sandbox.clone()));
            Ok(sandbox)
        }

        async fn connect(&self, id: &str) -> Result<Arc<dyn Sandbox>, SandboxError> {
            self.connects.lock().unwrap().push(id.to_string());
            let found = self
                .created
                .lock()
                .unwrap()
                .iter()
                .map(|(_, sandbox)| sandbox.clone())
                .find(|sandbox| sandbox.id == id && !sandbox.is_stopped());
            let Some(sandbox) = found else {
                return Err(SandboxError::new(
                    ErrorCode::NotFound,
                    format!("No sandbox {id}."),
                ));
            };
            let mut paused = sandbox.paused.lock().unwrap();
            if *paused {
                *paused = false;
                *sandbox.resumes.lock().unwrap() += 1;
            }
            drop(paused);
            Ok(sandbox)
        }

        fn capabilities(&self) -> ProviderCapabilities {
            *self.capabilities.lock().unwrap()
        }
    }
}
