//! Sandboxes as Docker containers, one per run, through the Docker Engine API (bollard). Each
//! sandbox can get a network of its own, made with it and removed with it, where it reaches
//! the MCP gateway and the runner's model proxy by name and nothing else. Ported from
//! packages/sandbox (`docker/provider.ts`).
//!
//! The runner needs the Docker socket, which is root on the Docker host: run it on a machine set
//! aside for it (docs/development.md, "The Docker socket").

use crate::sandbox::{
    CreateOptions, DEFAULT_LIMITS, ErrorCode, ExecOptions, ExecResult, Limits, Sandbox,
    SandboxError, SandboxFile, SandboxNetwork, SandboxProcess, SandboxProvider,
};
use crate::text::from_sandbox;
use async_trait::async_trait;
use bytes::Bytes;
use futures::{Stream, StreamExt};
use std::collections::{BTreeMap, HashMap};
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tokio::io::{AsyncWrite, AsyncWriteExt};
use tokio::sync::{Mutex as AsyncMutex, mpsc, oneshot};

/// Label on every sandbox container and network, for finding and cleaning them up.
pub const SANDBOX_LABEL: &str = "dev.otterflo.sandbox";
/// Label on a sandbox's own network, next to the sandbox's labels.
pub const RUN_NETWORK_LABEL: &str = "dev.otterflo.sandbox.network";
pub const DEFAULT_EGRESS_NETWORK: &str = "otterflo-sandbox-egress";
pub const DEFAULT_RUN_SUBNETS: &str = "10.213.0.0/16";
/// Each run network is a /28: the bridge, the sandbox and the containers that join it.
const RUN_SUBNET_PREFIX: u32 = 28;
const SUBNET_ATTEMPTS: usize = 16;
pub const DEFAULT_MAX_OUTPUT_BYTES: usize = 10 * 1024 * 1024;
const TIMEOUT_EXIT_CODE: i64 = 124;
/// Output chunks of a process waiting to be read. Past that, reading pauses.
const PROCESS_BUFFER: usize = 64;

// --- What the provider needs from Docker -------------------------------------------------------

#[derive(Clone, Debug, PartialEq)]
pub struct NetworkSpec {
    pub name: String,
    pub internal: bool,
    pub subnet: Option<String>,
    pub labels: BTreeMap<String, String>,
    /// Traffic between the containers on it.
    pub icc: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NetworkCreated {
    Created,
    /// Another network has that subnet.
    Overlaps,
    /// A network with that name exists.
    Exists,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Connected {
    Yes,
    NoSuchContainer,
    Failed(u16),
}

#[derive(Clone, Debug, PartialEq)]
pub struct ContainerSpec {
    pub image: String,
    pub cmd: Option<Vec<String>>,
    pub env: Vec<String>,
    pub labels: BTreeMap<String, String>,
    pub network_mode: String,
    pub extra_hosts: Vec<String>,
    pub memory: i64,
    pub nano_cpus: i64,
    pub pids_limit: i64,
    pub init: bool,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ContainerInfo {
    pub id: String,
    pub name: String,
    pub workdir: String,
    /// IP address by network name.
    pub networks: HashMap<String, String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Found {
    pub name: String,
    /// When it was made, in ms since the epoch.
    pub created_ms: i64,
    pub labels: BTreeMap<String, String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ExecSpec {
    pub cmd: Vec<String>,
    pub env: Vec<String>,
    pub workdir: String,
    pub attach_stdin: bool,
}

pub enum Output {
    Stdout(Bytes),
    Stderr(Bytes),
}

pub type OutputStream = Pin<Box<dyn Stream<Item = Result<Output, SandboxError>> + Send>>;

pub struct ExecStream {
    pub id: String,
    pub input: Pin<Box<dyn AsyncWrite + Send>>,
    pub output: OutputStream,
}

/// The Docker Engine operations the provider uses.
#[async_trait]
pub trait Engine: Send + Sync {
    /// Where it talks to Docker, for messages.
    fn address(&self) -> String;
    async fn ping(&self) -> bool;
    async fn image_exists(&self, image: &str) -> Result<bool, SandboxError>;
    async fn pull(&self, image: &str) -> Result<(), SandboxError>;
    async fn network_exists(&self, name: &str) -> Result<bool, SandboxError>;
    async fn create_network(&self, spec: &NetworkSpec) -> Result<NetworkCreated, SandboxError>;
    async fn connect(
        &self,
        network: &str,
        container: &str,
        alias: Option<&str>,
    ) -> Result<Connected, SandboxError>;
    async fn disconnect(&self, network: &str, container: &str) -> Result<(), SandboxError>;
    /// The containers on a network; None when there is no such network.
    async fn network_containers(&self, name: &str) -> Result<Option<Vec<String>>, SandboxError>;
    /// Removes a network; one that isn't there is fine.
    async fn remove_network(&self, name: &str) -> Result<(), SandboxError>;
    async fn list_networks(&self, labels: &[String]) -> Result<Vec<Found>, SandboxError>;
    async fn create_container(
        &self,
        name: &str,
        spec: &ContainerSpec,
    ) -> Result<String, SandboxError>;
    async fn start_container(&self, id: &str) -> Result<(), SandboxError>;
    async fn inspect_container(&self, id: &str) -> Result<ContainerInfo, SandboxError>;
    /// Removes a container with its volumes, stopping it first. False: it wasn't there.
    async fn remove_container(&self, id: &str) -> Result<bool, SandboxError>;
    /// Containers with every label given (`key=value`), running or not.
    async fn list_containers(&self, labels: &[String]) -> Result<Vec<Found>, SandboxError>;
    async fn exec(&self, container: &str, spec: &ExecSpec) -> Result<ExecStream, SandboxError>;
    /// An exec's exit code, once it has ended.
    async fn exec_exit_code(&self, exec_id: &str) -> Result<Option<i64>, SandboxError>;
    /// Unpacks a tar archive at `/`.
    async fn upload(&self, container: &str, tar: Vec<u8>) -> Result<(), SandboxError>;
    /// A tar archive of a path; None when there is nothing there.
    async fn download(&self, container: &str, path: &str) -> Result<Option<Vec<u8>>, SandboxError>;
}

// --- The provider ------------------------------------------------------------------------------

/// A network per sandbox, and who else is on it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RunNetworks {
    /// Containers (by name or id) that join each sandbox's network, with the name the sandbox
    /// reaches them by: the MCP gateway and the runner's model proxy. Nothing else is on it.
    pub attach: Vec<(String, String)>,
    /// Where each network's /28 comes from.
    pub subnets: String,
}

#[derive(Clone, Debug)]
pub struct ProviderOptions {
    /// Image used when `create` names none (tests).
    pub image: Option<String>,
    /// Pull an image that is not on the machine. The sandbox images are built here, never pulled.
    pub pull: bool,
    pub limits: Limits,
    /// The bridge network for egress, created when missing with traffic between containers off.
    pub egress_network: String,
    pub run_networks: Option<RunNetworks>,
    /// Extra /etc/hosts entries, such as host.docker.internal:host-gateway on Linux.
    pub extra_hosts: Vec<String>,
    pub name_prefix: String,
    /// Output kept per stream for each exec.
    pub max_output_bytes: usize,
    /// The container's main command. The sandbox images keep running on their own.
    pub command: Option<Vec<String>>,
    /// Run Docker's init as PID 1, for images without one.
    pub init: bool,
}

impl Default for ProviderOptions {
    fn default() -> Self {
        ProviderOptions {
            image: None,
            pull: false,
            limits: DEFAULT_LIMITS,
            egress_network: DEFAULT_EGRESS_NETWORK.into(),
            run_networks: None,
            extra_hosts: Vec::new(),
            name_prefix: "otterflo-sandbox-".into(),
            max_output_bytes: DEFAULT_MAX_OUTPUT_BYTES,
            command: None,
            init: false,
        }
    }
}

pub struct DockerProvider {
    pub engine: Arc<dyn Engine>,
    options: ProviderOptions,
    egress_ready: AsyncMutex<bool>,
}

fn label_filters(labels: &BTreeMap<String, String>) -> Vec<String> {
    std::iter::once(format!("{SANDBOX_LABEL}=1"))
        .chain(labels.iter().map(|(key, value)| format!("{key}={value}")))
        .collect()
}

fn image_missing(image: &str) -> SandboxError {
    SandboxError::new(
        ErrorCode::ImageMissing,
        format!(
            "The sandbox image {image} is not on this machine. Build it with `make sandbox-image` (see packages/sandbox)."
        ),
    )
}

impl DockerProvider {
    pub fn new(engine: Arc<dyn Engine>, options: ProviderOptions) -> Self {
        DockerProvider {
            engine,
            options,
            egress_ready: AsyncMutex::new(false),
        }
    }

    pub fn run_networks(&self) -> Option<&RunNetworks> {
        self.options.run_networks.as_ref()
    }

    pub async fn has_image(&self, image: &str) -> Result<bool, SandboxError> {
        self.engine.image_exists(image).await
    }

    /// Removes the sandboxes that carry all of `labels`, such as every sandbox a runner started
    /// or the one of a run, and their networks. Returns how many sandboxes were removed.
    pub async fn remove_where(
        &self,
        labels: &BTreeMap<String, String>,
    ) -> Result<usize, SandboxError> {
        if labels.is_empty() {
            return Err(SandboxError::new(
                ErrorCode::Invalid,
                "Name at least one label, so this never removes every sandbox.",
            ));
        }
        self.remove(labels, |_| true).await
    }

    /// Removes sandboxes made longer ago than `older_than`, and their networks.
    pub async fn remove_stale(&self, older_than: Duration) -> Result<usize, SandboxError> {
        let cutoff = chrono::Utc::now().timestamp_millis() - older_than.as_millis() as i64;
        self.remove(&BTreeMap::new(), move |created| created <= cutoff)
            .await
    }

    async fn remove(
        &self,
        labels: &BTreeMap<String, String>,
        keep: impl Fn(i64) -> bool,
    ) -> Result<usize, SandboxError> {
        let filters = label_filters(labels);
        let mut removed = 0;
        for container in self.engine.list_containers(&filters).await? {
            if keep(container.created_ms)
                && self.engine.remove_container(&container.name).await.is_ok()
            {
                removed += 1;
            }
        }
        // Run networks carry the same labels. The egress network has only the sandbox label, so it stays.
        if self.options.run_networks.is_some() {
            for network in self.engine.list_networks(&filters).await? {
                if network.labels.get(RUN_NETWORK_LABEL).map(String::as_str) == Some("1")
                    && keep(network.created_ms)
                {
                    let _ = remove_network(self.engine.as_ref(), &network.name).await;
                }
            }
        }
        Ok(removed)
    }

    async fn ensure_image(&self, image: &str) -> Result<(), SandboxError> {
        if self.engine.image_exists(image).await? {
            return Ok(());
        }
        if !self.options.pull {
            return Err(image_missing(image));
        }
        self.engine
            .pull(image)
            .await
            .map_err(|_| image_missing(image))
    }

    async fn ensure_egress_network(&self) -> Result<String, SandboxError> {
        let name = self.options.egress_network.clone();
        let mut ready = self.egress_ready.lock().await;
        if !*ready {
            if !self.engine.network_exists(&name).await? {
                let spec = NetworkSpec {
                    name: name.clone(),
                    internal: false,
                    subnet: None,
                    labels: BTreeMap::from([(SANDBOX_LABEL.to_string(), "1".to_string())]),
                    icc: false,
                };
                // Exists: another runner created it first.
                match self.engine.create_network(&spec).await? {
                    NetworkCreated::Created | NetworkCreated::Exists => {}
                    NetworkCreated::Overlaps => {
                        return Err(SandboxError::new(
                            ErrorCode::DockerError,
                            format!("Docker could not create the network {name}."),
                        ));
                    }
                }
            }
            *ready = true;
        }
        Ok(name)
    }

    /// Makes a sandbox's own network and attaches the gateway and the runner to it.
    async fn create_run_network(
        &self,
        name: &str,
        labels: &BTreeMap<String, String>,
        run_networks: &RunNetworks,
    ) -> Result<(), SandboxError> {
        let pool = SubnetPool::parse(&run_networks.subnets)?;
        let mut labels = labels.clone();
        labels.insert(RUN_NETWORK_LABEL.into(), "1".into());
        let mut created = false;
        for _ in 0..SUBNET_ATTEMPTS {
            let spec = NetworkSpec {
                name: name.into(),
                internal: true,
                subnet: Some(pool.pick()),
                labels: labels.clone(),
                icc: true,
            };
            match self.engine.create_network(&spec).await? {
                NetworkCreated::Created => {
                    created = true;
                    break;
                }
                // Another network has that subnet: try another one.
                NetworkCreated::Overlaps => continue,
                NetworkCreated::Exists => {
                    return Err(SandboxError::new(
                        ErrorCode::DockerError,
                        format!("Docker could not create the sandbox network {name}: it exists."),
                    ));
                }
            }
        }
        if !created {
            return Err(SandboxError::new(
                ErrorCode::NoNetwork,
                format!(
                    "Docker found no free subnet for the sandbox network in {}.",
                    run_networks.subnets
                ),
            ));
        }
        for (container, alias) in &run_networks.attach {
            let why = match self.engine.connect(name, container, Some(alias)).await {
                Ok(Connected::Yes) => continue,
                Ok(Connected::NoSuchContainer) => "it is not running".to_string(),
                Ok(Connected::Failed(status)) => format!("Docker answered {status}"),
                Err(error) => error.message,
            };
            let _ = remove_network(self.engine.as_ref(), name).await;
            return Err(SandboxError::new(
                ErrorCode::NoNetwork,
                format!(
                    "Could not attach {container} to the sandbox network ({why}). Sandboxes reach it as {alias}."
                ),
            ));
        }
        Ok(())
    }
}

/// Disconnects whatever is still on a network, then removes it.
async fn remove_network(engine: &dyn Engine, name: &str) -> Result<(), SandboxError> {
    let Some(containers) = engine.network_containers(name).await? else {
        return Ok(());
    };
    for container in containers {
        let _ = engine.disconnect(name, &container).await;
    }
    engine.remove_network(name).await
}

fn random_u32() -> u32 {
    let mut bytes = [0u8; 4];
    aws_lc_rs::rand::fill(&mut bytes).expect("the system's random source works");
    u32::from_le_bytes(bytes)
}

#[async_trait]
impl SandboxProvider for DockerProvider {
    async fn create(&self, options: CreateOptions) -> Result<Arc<dyn Sandbox>, SandboxError> {
        let image = if options.image.is_empty() {
            self.options.image.clone().unwrap_or_default()
        } else {
            options.image.clone()
        };
        if image.is_empty() {
            return Err(SandboxError::new(
                ErrorCode::Invalid,
                "No sandbox image was given.",
            ));
        }
        let network = options.network.unwrap_or(SandboxNetwork::Egress);
        let run_networks = self.options.run_networks.clone();
        if network == SandboxNetwork::Internal && run_networks.is_none() {
            return Err(SandboxError::new(
                ErrorCode::NoNetwork,
                "There is no internal sandbox network on this server. Set SANDBOX_NETWORK=per-run, or use network \"egress\".",
            ));
        }
        let limits = options.limits.unwrap_or(self.options.limits);
        let id = uuid::Uuid::new_v4().to_string();
        let name = format!("{}{}", self.options.name_prefix, &id[..13]);
        let mut labels = options.labels.clone();
        labels.insert(SANDBOX_LABEL.into(), "1".into());

        self.ensure_image(&image).await?;
        let egress = if network == SandboxNetwork::Egress {
            Some(self.ensure_egress_network().await?)
        } else {
            None
        };
        // The sandbox's own network, named like the sandbox, with the gateway and the runner on it.
        let run_network = match (&run_networks, network) {
            (Some(run_networks), SandboxNetwork::Internal | SandboxNetwork::Egress) => {
                self.create_run_network(&name, &labels, run_networks)
                    .await?;
                Some(name.clone())
            }
            _ => None,
        };
        let network_mode = egress
            .clone()
            .or_else(|| run_network.clone())
            .unwrap_or_else(|| "none".into());
        let memory = (limits.memory_mb * 1024 * 1024) as i64;
        let mut container_labels = labels.clone();
        container_labels.insert(
            "dev.otterflo.sandbox.created".into(),
            chrono::Utc::now().to_rfc3339(),
        );
        let spec = ContainerSpec {
            image: image.clone(),
            cmd: self.options.command.clone(),
            env: options
                .env
                .iter()
                .map(|(key, value)| format!("{key}={value}"))
                .collect(),
            labels: container_labels,
            network_mode,
            extra_hosts: if network == SandboxNetwork::None {
                Vec::new()
            } else {
                self.options.extra_hosts.clone()
            },
            memory,
            nano_cpus: (limits.cpus * 1e9).round() as i64,
            pids_limit: limits.pids,
            init: self.options.init,
        };
        let remove_run_network = || async {
            if let Some(run_network) = &run_network {
                let _ = remove_network(self.engine.as_ref(), run_network).await;
            }
        };
        let container = match self.engine.create_container(&name, &spec).await {
            Ok(container) => container,
            Err(error) => {
                remove_run_network().await;
                return Err(error);
            }
        };
        let started = async {
            // An egress sandbox also joins its own network, for the MCP gateway and the model proxy.
            if let (Some(_), Some(run_network)) = (&egress, &run_network) {
                match self.engine.connect(run_network, &container, None).await? {
                    Connected::Yes => {}
                    _ => {
                        return Err(SandboxError::new(
                            ErrorCode::NoNetwork,
                            "The sandbox could not join its own network.",
                        ));
                    }
                }
            }
            self.engine.start_container(&container).await?;
            let info = self.engine.inspect_container(&container).await?;
            let workdir = options
                .workdir
                .clone()
                .filter(|w| !w.is_empty())
                .or_else(|| Some(info.workdir.clone()).filter(|w| !w.is_empty()));
            let sandbox = DockerSandbox {
                engine: self.engine.clone(),
                id: info.id.clone(),
                name: name.clone(),
                workdir: workdir.unwrap_or_else(|| "/".into()),
                run_network: run_network.clone(),
                max_output_bytes: self.options.max_output_bytes,
                owner: std::sync::Mutex::new((0, 0)),
                stopped: AtomicBool::new(false),
            };
            sandbox.prepare().await?;
            Ok::<DockerSandbox, SandboxError>(sandbox)
        }
        .await;
        match started {
            Ok(sandbox) => Ok(Arc::new(sandbox)),
            Err(error) => {
                let _ = self.engine.remove_container(&container).await;
                remove_run_network().await;
                Err(error)
            }
        }
    }
}

// --- One sandbox -------------------------------------------------------------------------------

pub struct DockerSandbox {
    engine: Arc<dyn Engine>,
    id: String,
    pub name: String,
    workdir: String,
    run_network: Option<String>,
    max_output_bytes: usize,
    owner: std::sync::Mutex<(u64, u64)>,
    stopped: AtomicBool,
}

/// What an exec wrote, kept up to a limit per stream.
struct Collected {
    stdout: Vec<u8>,
    stderr: Vec<u8>,
    truncated: bool,
}

async fn collect(mut output: OutputStream, max: usize) -> Collected {
    let mut collected = Collected {
        stdout: Vec::new(),
        stderr: Vec::new(),
        truncated: false,
    };
    while let Some(frame) = output.next().await {
        let (target, bytes) = match frame {
            Ok(Output::Stdout(bytes)) => (&mut collected.stdout, bytes),
            Ok(Output::Stderr(bytes)) => (&mut collected.stderr, bytes),
            Err(_) => break,
        };
        let room = max.saturating_sub(target.len());
        if bytes.len() > room {
            collected.truncated = true;
        }
        target.extend_from_slice(&bytes[..bytes.len().min(room)]);
    }
    collected
}

fn resolve(workdir: &str, path: &str) -> String {
    let joined = if path.starts_with('/') {
        path.to_string()
    } else {
        format!("{}/{path}", workdir.trim_end_matches('/'))
    };
    let mut parts: Vec<&str> = Vec::new();
    for part in joined.split('/') {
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

fn tar_of(entries: &[(String, &[u8], u32, u64, u64)]) -> Result<Vec<u8>, SandboxError> {
    let mut builder = tar::Builder::new(Vec::new());
    for (path, content, mode, uid, gid) in entries {
        let mut header = tar::Header::new_gnu();
        header.set_size(content.len() as u64);
        header.set_mode(*mode);
        header.set_uid(*uid);
        header.set_gid(*gid);
        header.set_mtime(chrono::Utc::now().timestamp().max(0) as u64);
        header.set_entry_type(tar::EntryType::Regular);
        builder
            .append_data(&mut header, path.trim_start_matches('/'), *content)
            .map_err(|error| {
                SandboxError::new(
                    ErrorCode::Invalid,
                    format!("Could not pack {path}: {error}"),
                )
            })?;
    }
    builder.into_inner().map_err(|error| {
        SandboxError::new(
            ErrorCode::Invalid,
            format!("Could not pack the files: {error}"),
        )
    })
}

impl DockerSandbox {
    fn assert_running(&self) -> Result<(), SandboxError> {
        if self.stopped.load(Ordering::SeqCst) {
            return Err(SandboxError::new(
                ErrorCode::Invalid,
                "The sandbox has stopped.",
            ));
        }
        Ok(())
    }

    /// Learns the sandbox user's ids and makes sure the workdir exists.
    async fn prepare(&self) -> Result<(), SandboxError> {
        let command = crate::sandbox::command(&[
            "sh",
            "-c",
            "id -u && id -g && mkdir -p -- \"$1\"",
            "sh",
            &self.workdir,
        ]);
        let result = self
            .exec(
                &command,
                ExecOptions {
                    cwd: Some("/".into()),
                    ..Default::default()
                },
            )
            .await?;
        if result.exit_code != 0 {
            return Err(SandboxError::new(
                ErrorCode::DockerError,
                format!(
                    "The sandbox could not create its workdir {}: {}",
                    self.workdir,
                    result.stderr.trim()
                ),
            ));
        }
        let ids: Vec<u64> = result
            .stdout_text()
            .split_whitespace()
            .filter_map(|n| n.parse().ok())
            .collect();
        *self.owner.lock().unwrap() = (
            ids.first().copied().unwrap_or(0),
            ids.get(1).copied().unwrap_or(0),
        );
        Ok(())
    }

    async fn exit_code(engine: &dyn Engine, exec_id: &str) -> i64 {
        for _ in 0..50 {
            if let Ok(Some(code)) = engine.exec_exit_code(exec_id).await {
                return code;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        -1
    }
}

#[async_trait]
impl Sandbox for DockerSandbox {
    fn id(&self) -> &str {
        &self.id
    }

    fn workdir(&self) -> &str {
        &self.workdir
    }

    async fn exec(
        &self,
        command: &[String],
        options: ExecOptions,
    ) -> Result<ExecResult, SandboxError> {
        if command.is_empty() {
            return Err(SandboxError::new(
                ErrorCode::Invalid,
                "The command is empty.",
            ));
        }
        self.assert_running()?;
        let seconds = options
            .timeout
            .map(|t| t.as_millis().div_ceil(1000).max(1) as u64);
        // Docker can't kill an exec, so `timeout` stops it inside the sandbox.
        let cmd: Vec<String> = match seconds {
            Some(s) => [
                "timeout".to_string(),
                "-k".into(),
                "5".into(),
                s.to_string(),
            ]
            .into_iter()
            .chain(command.iter().cloned())
            .collect(),
            None => command.to_vec(),
        };
        let spec = ExecSpec {
            cmd,
            env: options
                .env
                .iter()
                .map(|(key, value)| format!("{key}={value}"))
                .collect(),
            workdir: options.cwd.clone().unwrap_or_else(|| self.workdir.clone()),
            attach_stdin: options.stdin.is_some(),
        };
        let started = tokio::time::Instant::now();
        let stream = self.engine.exec(&self.id, &spec).await?;
        let ExecStream {
            id: exec_id,
            mut input,
            output,
        } = stream;
        let write = async {
            if let Some(stdin) = &options.stdin {
                let _ = input.write_all(stdin).await;
                let _ = input.shutdown().await;
            }
        };
        let read = collect(output, self.max_output_bytes);
        // A safety net in case `timeout` is missing from the image or the stream never ends.
        let both = async { tokio::join!(write, read).1 };
        let collected = match seconds {
            Some(s) => tokio::time::timeout(Duration::from_secs(s + 10), both)
                .await
                .ok(),
            None => Some(both.await),
        };
        let timed_out = collected.is_none();
        let collected = collected.unwrap_or(Collected {
            stdout: Vec::new(),
            stderr: Vec::new(),
            truncated: false,
        });
        let mut exit_code = if timed_out {
            TIMEOUT_EXIT_CODE
        } else {
            Self::exit_code(self.engine.as_ref(), &exec_id).await
        };
        let mut stderr = from_sandbox(&collected.stderr);
        if let Some(s) = seconds {
            // GNU timeout exits 124; BusyBox's passes the signal on (143, or 137 after -k).
            let ran_out = started.elapsed() + Duration::from_millis(250) >= Duration::from_secs(s);
            if exit_code == TIMEOUT_EXIT_CODE || (ran_out && (exit_code == 143 || exit_code == 137))
            {
                exit_code = TIMEOUT_EXIT_CODE;
                if !stderr.is_empty() && !stderr.ends_with('\n') {
                    stderr.push('\n');
                }
                stderr.push_str(&format!("Stopped after {s} seconds."));
            }
        }
        if collected.truncated {
            if !stderr.is_empty() && !stderr.ends_with('\n') {
                stderr.push('\n');
            }
            stderr.push_str(&format!(
                "Output was cut at {} bytes.",
                self.max_output_bytes
            ));
        }
        Ok(ExecResult {
            exit_code,
            stdout: collected.stdout,
            stderr,
        })
    }

    async fn spawn(
        &self,
        command: &[String],
        cwd: Option<&str>,
        env: &BTreeMap<String, String>,
    ) -> Result<SandboxProcess, SandboxError> {
        if command.is_empty() {
            return Err(SandboxError::new(
                ErrorCode::Invalid,
                "The command is empty.",
            ));
        }
        self.assert_running()?;
        let spec = ExecSpec {
            cmd: command.to_vec(),
            env: env
                .iter()
                .map(|(key, value)| format!("{key}={value}"))
                .collect(),
            workdir: cwd
                .map(str::to_string)
                .unwrap_or_else(|| self.workdir.clone()),
            attach_stdin: true,
        };
        let ExecStream {
            id: exec_id,
            input,
            mut output,
        } = self.engine.exec(&self.id, &spec).await?;
        let (stdout_tx, stdout) = mpsc::channel::<Bytes>(PROCESS_BUFFER);
        let (stderr_tx, stderr) = mpsc::channel::<Bytes>(PROCESS_BUFFER);
        let (exited, exit) = oneshot::channel::<i64>();
        let engine = self.engine.clone();
        tokio::spawn(async move {
            while let Some(frame) = output.next().await {
                match frame {
                    // Reading waits while the stdout chunks before it are unread.
                    Ok(Output::Stdout(bytes)) => {
                        if stdout_tx.send(bytes).await.is_err() {
                            break;
                        }
                    }
                    // Stderr is for messages only: when nobody keeps up with it, it is dropped.
                    Ok(Output::Stderr(bytes)) => {
                        let _ = stderr_tx.try_send(bytes);
                    }
                    Err(_) => break,
                }
            }
            drop(stdout_tx);
            drop(stderr_tx);
            let _ = exited.send(DockerSandbox::exit_code(engine.as_ref(), &exec_id).await);
        });
        Ok(SandboxProcess {
            stdin: input,
            stdout,
            stderr,
            exit: Box::pin(async move { exit.await.unwrap_or(-1) }),
        })
    }

    async fn write_files(&self, files: Vec<SandboxFile>) -> Result<(), SandboxError> {
        if files.is_empty() {
            return Ok(());
        }
        self.assert_running()?;
        let (uid, gid) = *self.owner.lock().unwrap();
        let mut folders: Vec<String> = Vec::new();
        let mut entries = Vec::new();
        for file in &files {
            let path = resolve(&self.workdir, &file.path);
            if path == "/" {
                return Err(SandboxError::new(
                    ErrorCode::Invalid,
                    "A file needs a name.",
                ));
            }
            let parent = path
                .rsplit_once('/')
                .map(|(head, _)| if head.is_empty() { "/" } else { head })
                .unwrap_or("/")
                .to_string();
            if !file.read_only && !folders.contains(&parent) {
                folders.push(parent);
            }
            let mode = file
                .mode
                .unwrap_or(if file.read_only { 0o640 } else { 0o644 });
            entries.push((
                path,
                file.content.as_slice(),
                mode,
                if file.read_only { 0 } else { uid },
                gid,
            ));
        }
        if !folders.is_empty() {
            let mut command = crate::sandbox::command(&["mkdir", "-p", "--"]);
            command.extend(folders);
            let made = self
                .exec(
                    &command,
                    ExecOptions {
                        cwd: Some("/".into()),
                        ..Default::default()
                    },
                )
                .await?;
            if made.exit_code != 0 {
                return Err(SandboxError::new(
                    ErrorCode::Invalid,
                    format!(
                        "Could not create folders in the sandbox: {}",
                        made.stderr.trim()
                    ),
                ));
            }
        }
        // Docker unpacks the archive itself, so it can write files the sandbox user can't change.
        let mut batch = Vec::new();
        let mut size = 0;
        for entry in entries {
            if !batch.is_empty() && size + entry.1.len() > 64 * 1024 * 1024 {
                self.engine.upload(&self.id, tar_of(&batch)?).await?;
                batch.clear();
                size = 0;
            }
            size += entry.1.len();
            batch.push(entry);
        }
        if !batch.is_empty() {
            self.engine.upload(&self.id, tar_of(&batch)?).await?;
        }
        Ok(())
    }

    async fn read_file(&self, path: &str) -> Result<Vec<u8>, SandboxError> {
        self.assert_running()?;
        let absolute = resolve(&self.workdir, path);
        let Some(archive) = self.engine.download(&self.id, &absolute).await? else {
            return Err(SandboxError::new(
                ErrorCode::NotFound,
                format!("No file at {absolute} in the sandbox."),
            ));
        };
        let mut reader = tar::Archive::new(archive.as_slice());
        let entries = reader.entries().map_err(|_| {
            SandboxError::new(ErrorCode::Invalid, format!("{absolute} could not be read."))
        })?;
        for entry in entries {
            let mut entry = entry.map_err(|_| {
                SandboxError::new(ErrorCode::Invalid, format!("{absolute} could not be read."))
            })?;
            if entry.header().entry_type().is_file() {
                let mut content = Vec::new();
                std::io::Read::read_to_end(&mut entry, &mut content).map_err(|_| {
                    SandboxError::new(ErrorCode::Invalid, format!("{absolute} could not be read."))
                })?;
                return Ok(content);
            }
        }
        Err(SandboxError::new(
            ErrorCode::Invalid,
            format!("{absolute} is not a file."),
        ))
    }

    async fn stop(&self) -> Result<(), SandboxError> {
        if self.stopped.swap(true, Ordering::SeqCst) {
            return Ok(());
        }
        if let Err(error) = self.engine.remove_container(&self.id).await {
            self.stopped.store(false, Ordering::SeqCst);
            return Err(SandboxError::new(
                ErrorCode::DockerError,
                format!(
                    "Docker could not remove the sandbox {}: {}",
                    self.name, error.message
                ),
            ));
        }
        if let Some(network) = &self.run_network {
            remove_network(self.engine.as_ref(), network).await?;
        }
        Ok(())
    }
}

// --- Subnets -----------------------------------------------------------------------------------

/// Random /28 subnets inside an IPv4 range such as `10.213.0.0/16`.
#[derive(Clone, Copy, Debug)]
pub struct SubnetPool {
    start: u32,
    blocks: u32,
}

impl SubnetPool {
    pub fn parse(cidr: &str) -> Result<SubnetPool, SandboxError> {
        let invalid = || {
            SandboxError::new(
                ErrorCode::Invalid,
                format!(
                    "{cidr} is not an IPv4 range of /8 to /{RUN_SUBNET_PREFIX}, such as {DEFAULT_RUN_SUBNETS}."
                ),
            )
        };
        let (address, prefix) = cidr.trim().split_once('/').ok_or_else(invalid)?;
        let address: std::net::Ipv4Addr = address.parse().map_err(|_| invalid())?;
        let prefix: u32 = prefix.parse().map_err(|_| invalid())?;
        if !(8..=RUN_SUBNET_PREFIX).contains(&prefix) {
            return Err(invalid());
        }
        let mask = u32::MAX << (32 - prefix);
        Ok(SubnetPool {
            start: u32::from(address) & mask,
            blocks: 1 << (RUN_SUBNET_PREFIX - prefix),
        })
    }

    pub fn pick(&self) -> String {
        let block = random_u32() % self.blocks;
        let address =
            std::net::Ipv4Addr::from(self.start + block * (1 << (32 - RUN_SUBNET_PREFIX)));
        format!("{address}/{RUN_SUBNET_PREFIX}")
    }
}

// --- Docker through bollard --------------------------------------------------------------------

pub struct BollardEngine {
    docker: bollard::Docker,
    address: String,
}

/// Where Docker listens: `DOCKER_HOST` (`unix://…` or `tcp://…`), else the first usual socket
/// that exists (Docker Desktop, OrbStack, Colima and rootless Docker put it elsewhere).
pub fn docker_address(docker_host: Option<&str>) -> String {
    if let Some(host) = docker_host.map(str::trim).filter(|h| !h.is_empty()) {
        return host.to_string();
    }
    let home = std::env::var("HOME").unwrap_or_default();
    let candidates = [
        "/var/run/docker.sock".to_string(),
        format!("{home}/.docker/run/docker.sock"),
        format!("{home}/.orbstack/run/docker.sock"),
        format!("{home}/.colima/default/docker.sock"),
        std::env::var("XDG_RUNTIME_DIR")
            .map(|dir| format!("{dir}/docker.sock"))
            .unwrap_or_default(),
    ];
    for candidate in candidates.iter().filter(|c| !c.is_empty()) {
        if std::path::Path::new(candidate).exists() {
            return format!("unix://{candidate}");
        }
    }
    "unix:///var/run/docker.sock".into()
}

impl BollardEngine {
    pub fn connect(address: &str) -> anyhow::Result<BollardEngine> {
        let docker = if let Some(path) = address.strip_prefix("unix://") {
            bollard::Docker::connect_with_unix(path, 300, bollard::API_DEFAULT_VERSION)?
        } else {
            let http = address.replacen("tcp://", "http://", 1);
            bollard::Docker::connect_with_http(&http, 300, bollard::API_DEFAULT_VERSION)?
        };
        Ok(BollardEngine {
            docker,
            address: address.to_string(),
        })
    }

    fn error(&self, error: bollard::errors::Error) -> SandboxError {
        match error {
            bollard::errors::Error::DockerResponseServerError {
                status_code,
                message,
            } => {
                let code = if status_code == 404 {
                    ErrorCode::NotFound
                } else {
                    ErrorCode::DockerError
                };
                SandboxError::new(code, format!("Docker: {message}")).status(status_code)
            }
            _ => SandboxError::new(
                ErrorCode::DockerUnavailable,
                format!("Can't reach Docker at {}. Is Docker running?", self.address),
            ),
        }
    }
}

fn status_of(error: &bollard::errors::Error) -> Option<u16> {
    match error {
        bollard::errors::Error::DockerResponseServerError { status_code, .. } => Some(*status_code),
        _ => None,
    }
}

fn filters(labels: &[String]) -> HashMap<String, Vec<String>> {
    HashMap::from([("label".to_string(), labels.to_vec())])
}

fn created_ms(created: Option<&str>) -> i64 {
    created
        .and_then(|c| chrono::DateTime::parse_from_rfc3339(c).ok())
        .map(|c| c.timestamp_millis())
        .unwrap_or(0)
}

#[async_trait]
impl Engine for BollardEngine {
    fn address(&self) -> String {
        self.address.clone()
    }

    async fn ping(&self) -> bool {
        tokio::time::timeout(Duration::from_secs(2), self.docker.ping())
            .await
            .map(|r| r.is_ok())
            .unwrap_or(false)
    }

    async fn image_exists(&self, image: &str) -> Result<bool, SandboxError> {
        match self.docker.inspect_image(image).await {
            Ok(_) => Ok(true),
            Err(error) if status_of(&error) == Some(404) => Ok(false),
            Err(error) => Err(self.error(error)),
        }
    }

    async fn pull(&self, image: &str) -> Result<(), SandboxError> {
        let (name, tag) = match image.rsplit_once(':').filter(|(_, tag)| !tag.contains('/')) {
            Some((name, tag)) => (name.to_string(), tag.to_string()),
            None => (image.to_string(), "latest".to_string()),
        };
        let options = bollard::query_parameters::CreateImageOptionsBuilder::default()
            .from_image(&name)
            .tag(&tag)
            .build();
        let mut progress = self.docker.create_image(Some(options), None, None);
        while let Some(step) = progress.next().await {
            step.map_err(|error| self.error(error))?;
        }
        Ok(())
    }

    async fn network_exists(&self, name: &str) -> Result<bool, SandboxError> {
        match self
            .docker
            .inspect_network(
                name,
                None::<bollard::query_parameters::InspectNetworkOptions>,
            )
            .await
        {
            Ok(_) => Ok(true),
            Err(error) if status_of(&error) == Some(404) => Ok(false),
            Err(error) => Err(self.error(error)),
        }
    }

    async fn create_network(&self, spec: &NetworkSpec) -> Result<NetworkCreated, SandboxError> {
        use bollard::models::{Ipam, IpamConfig, NetworkCreateRequest};
        let request = NetworkCreateRequest {
            name: spec.name.clone(),
            driver: Some("bridge".into()),
            internal: Some(spec.internal),
            ipam: spec.subnet.as_ref().map(|subnet| Ipam {
                driver: Some("default".into()),
                config: Some(vec![IpamConfig {
                    subnet: Some(subnet.clone()),
                    ..Default::default()
                }]),
                options: None,
            }),
            labels: Some(spec.labels.clone().into_iter().collect()),
            options: Some(HashMap::from([(
                "com.docker.network.bridge.enable_icc".to_string(),
                spec.icc.to_string(),
            )])),
            ..Default::default()
        };
        match self.docker.create_network(request).await {
            Ok(_) => Ok(NetworkCreated::Created),
            Err(bollard::errors::Error::DockerResponseServerError {
                status_code: 409, ..
            }) => Ok(NetworkCreated::Exists),
            Err(bollard::errors::Error::DockerResponseServerError { message, .. })
                if message.to_lowercase().contains("overlap") =>
            {
                Ok(NetworkCreated::Overlaps)
            }
            Err(error) => Err(self.error(error)),
        }
    }

    async fn connect(
        &self,
        network: &str,
        container: &str,
        alias: Option<&str>,
    ) -> Result<Connected, SandboxError> {
        use bollard::models::{EndpointSettings, NetworkConnectRequest};
        let request = NetworkConnectRequest {
            container: container.into(),
            endpoint_config: Some(EndpointSettings {
                aliases: alias.map(|a| vec![a.to_string()]),
                ..Default::default()
            }),
        };
        match self.docker.connect_network(network, request).await {
            Ok(()) => Ok(Connected::Yes),
            Err(error) => match status_of(&error) {
                Some(404) => Ok(Connected::NoSuchContainer),
                Some(status) => Ok(Connected::Failed(status)),
                None => Err(self.error(error)),
            },
        }
    }

    async fn disconnect(&self, network: &str, container: &str) -> Result<(), SandboxError> {
        use bollard::models::NetworkDisconnectRequest;
        let request = NetworkDisconnectRequest {
            container: container.into(),
            force: Some(true),
        };
        match self.docker.disconnect_network(network, request).await {
            Ok(()) => Ok(()),
            Err(error) if status_of(&error) == Some(404) => Ok(()),
            Err(error) => Err(self.error(error)),
        }
    }

    async fn network_containers(&self, name: &str) -> Result<Option<Vec<String>>, SandboxError> {
        match self
            .docker
            .inspect_network(
                name,
                None::<bollard::query_parameters::InspectNetworkOptions>,
            )
            .await
        {
            Ok(network) => Ok(Some(
                network.containers.unwrap_or_default().into_keys().collect(),
            )),
            Err(error) if status_of(&error) == Some(404) => Ok(None),
            Err(error) => Err(self.error(error)),
        }
    }

    async fn remove_network(&self, name: &str) -> Result<(), SandboxError> {
        match self.docker.remove_network(name).await {
            Ok(()) => Ok(()),
            Err(error) if status_of(&error) == Some(404) => Ok(()),
            Err(error) => Err(self.error(error)),
        }
    }

    async fn list_networks(&self, labels: &[String]) -> Result<Vec<Found>, SandboxError> {
        let options = bollard::query_parameters::ListNetworksOptionsBuilder::default()
            .filters(&filters(labels))
            .build();
        let networks = self
            .docker
            .list_networks(Some(options))
            .await
            .map_err(|error| self.error(error))?;
        Ok(networks
            .into_iter()
            .map(|network| Found {
                name: network.name.unwrap_or_default(),
                created_ms: created_ms(network.created.as_deref()),
                labels: network.labels.unwrap_or_default().into_iter().collect(),
            })
            .collect())
    }

    async fn create_container(
        &self,
        name: &str,
        spec: &ContainerSpec,
    ) -> Result<String, SandboxError> {
        use bollard::models::{ContainerCreateBody, HostConfig};
        let body = ContainerCreateBody {
            image: Some(spec.image.clone()),
            cmd: spec.cmd.clone(),
            env: Some(spec.env.clone()),
            labels: Some(spec.labels.clone().into_iter().collect()),
            host_config: Some(HostConfig {
                network_mode: Some(spec.network_mode.clone()),
                extra_hosts: (!spec.extra_hosts.is_empty()).then(|| spec.extra_hosts.clone()),
                memory: Some(spec.memory),
                memory_swap: Some(spec.memory),
                nano_cpus: Some(spec.nano_cpus),
                pids_limit: Some(spec.pids_limit),
                cap_drop: Some(vec!["ALL".into()]),
                security_opt: Some(vec!["no-new-privileges:true".into()]),
                init: spec.init.then_some(true),
                ..Default::default()
            }),
            ..Default::default()
        };
        let options = bollard::query_parameters::CreateContainerOptionsBuilder::default()
            .name(name)
            .build();
        let created = self
            .docker
            .create_container(Some(options), body)
            .await
            .map_err(|error| self.error(error))?;
        Ok(created.id)
    }

    async fn start_container(&self, id: &str) -> Result<(), SandboxError> {
        self.docker
            .start_container(id, None::<bollard::query_parameters::StartContainerOptions>)
            .await
            .map_err(|error| self.error(error))
    }

    async fn inspect_container(&self, id: &str) -> Result<ContainerInfo, SandboxError> {
        let info = self
            .docker
            .inspect_container(
                id,
                None::<bollard::query_parameters::InspectContainerOptions>,
            )
            .await
            .map_err(|error| self.error(error))?;
        let networks = info
            .network_settings
            .and_then(|settings| settings.networks)
            .unwrap_or_default()
            .into_iter()
            .map(|(name, endpoint)| (name, endpoint.ip_address.unwrap_or_default()))
            .collect();
        Ok(ContainerInfo {
            id: info.id.unwrap_or_else(|| id.to_string()),
            name: info
                .name
                .unwrap_or_default()
                .trim_start_matches('/')
                .to_string(),
            workdir: info
                .config
                .and_then(|config| config.working_dir)
                .unwrap_or_default(),
            networks,
        })
    }

    async fn remove_container(&self, id: &str) -> Result<bool, SandboxError> {
        let options = bollard::query_parameters::RemoveContainerOptionsBuilder::default()
            .force(true)
            .v(true)
            .build();
        match self.docker.remove_container(id, Some(options)).await {
            Ok(()) => Ok(true),
            Err(error) if status_of(&error) == Some(404) => Ok(false),
            Err(error) => Err(self.error(error)),
        }
    }

    async fn list_containers(&self, labels: &[String]) -> Result<Vec<Found>, SandboxError> {
        let options = bollard::query_parameters::ListContainersOptionsBuilder::default()
            .all(true)
            .filters(&filters(labels))
            .build();
        let containers = self
            .docker
            .list_containers(Some(options))
            .await
            .map_err(|error| self.error(error))?;
        Ok(containers
            .into_iter()
            .map(|container| Found {
                name: container.id.unwrap_or_default(),
                created_ms: container.created.unwrap_or(0) * 1000,
                labels: container.labels.unwrap_or_default().into_iter().collect(),
            })
            .collect())
    }

    async fn exec(&self, container: &str, spec: &ExecSpec) -> Result<ExecStream, SandboxError> {
        use bollard::exec::{StartExecOptions, StartExecResults};
        use bollard::models::ExecConfig;
        let config = ExecConfig {
            attach_stdin: Some(spec.attach_stdin),
            attach_stdout: Some(true),
            attach_stderr: Some(true),
            tty: Some(false),
            env: Some(spec.env.clone()),
            cmd: Some(spec.cmd.clone()),
            working_dir: Some(spec.workdir.clone()),
            ..Default::default()
        };
        let exec = self
            .docker
            .create_exec(container, config)
            .await
            .map_err(|error| self.error(error))?;
        let started = self
            .docker
            .start_exec(
                &exec.id,
                Some(StartExecOptions {
                    detach: false,
                    tty: false,
                    output_capacity: None,
                }),
            )
            .await
            .map_err(|error| self.error(error))?;
        let StartExecResults::Attached { output, input } = started else {
            return Err(SandboxError::new(
                ErrorCode::DockerError,
                "Docker did not open a stream for the command.",
            ));
        };
        let address = self.address.clone();
        let output = output.map(move |frame| match frame {
            Ok(bollard::container::LogOutput::StdErr { message }) => Ok(Output::Stderr(message)),
            Ok(
                bollard::container::LogOutput::StdOut { message }
                | bollard::container::LogOutput::Console { message },
            ) => Ok(Output::Stdout(message)),
            Ok(bollard::container::LogOutput::StdIn { .. }) => Ok(Output::Stdout(Bytes::new())),
            Err(_) => Err(SandboxError::new(
                ErrorCode::DockerError,
                format!("Lost the connection to Docker at {address}."),
            )),
        });
        Ok(ExecStream {
            id: exec.id,
            input,
            output: Box::pin(output),
        })
    }

    async fn exec_exit_code(&self, exec_id: &str) -> Result<Option<i64>, SandboxError> {
        let info = self
            .docker
            .inspect_exec(exec_id)
            .await
            .map_err(|error| self.error(error))?;
        Ok(if info.running == Some(false) {
            info.exit_code
        } else {
            None
        })
    }

    async fn upload(&self, container: &str, tar: Vec<u8>) -> Result<(), SandboxError> {
        let options = bollard::query_parameters::UploadToContainerOptionsBuilder::default()
            .path("/")
            .build();
        self.docker
            .upload_to_container(
                container,
                Some(options),
                bollard::body_full(Bytes::from(tar)),
            )
            .await
            .map_err(|error| self.error(error))
    }

    async fn download(&self, container: &str, path: &str) -> Result<Option<Vec<u8>>, SandboxError> {
        let options = bollard::query_parameters::DownloadFromContainerOptionsBuilder::default()
            .path(path)
            .build();
        let mut stream = self
            .docker
            .download_from_container(container, Some(options));
        let mut archive = Vec::new();
        while let Some(chunk) = stream.next().await {
            match chunk {
                Ok(bytes) => archive.extend_from_slice(&bytes),
                Err(error) if status_of(&error) == Some(404) => return Ok(None),
                Err(error) => return Err(self.error(error)),
            }
        }
        Ok(Some(archive))
    }
}

#[cfg(test)]
pub mod testing {
    //! An in-memory Docker engine for tests: containers, files, networks and exec handlers.
    use super::*;
    use std::sync::Mutex;
    use tokio::io::AsyncReadExt;

    pub struct FakeContainer {
        pub id: String,
        pub name: String,
        pub spec: ContainerSpec,
        pub running: bool,
        /// Path → (content, mode, uid, gid).
        pub files: HashMap<String, (Vec<u8>, u32, u64, u64)>,
        /// Networks it joined after it was made.
        pub connected: Vec<String>,
    }

    pub struct FakeNetwork {
        pub spec: NetworkSpec,
        /// Container (id or name) → its alias there.
        pub endpoints: Vec<(String, Option<String>)>,
        pub created_ms: i64,
    }

    pub type ExecHandler =
        Box<dyn Fn(&ExecSpec, &[u8]) -> Option<(String, String, i64)> + Send + Sync>;

    #[derive(Default)]
    pub struct State {
        pub requests: Vec<String>,
        pub containers: Vec<FakeContainer>,
        pub networks: Vec<FakeNetwork>,
        /// Containers that exist outside the fake, such as the MCP gateway, by name.
        pub externals: Vec<String>,
        pub images: Vec<String>,
        pub pullable: Vec<String>,
        pub execs: HashMap<String, (ExecSpec, i64)>,
        next: usize,
    }

    pub struct FakeEngine {
        pub state: Arc<Mutex<State>>,
        pub on_exec: Arc<Mutex<Option<ExecHandler>>>,
    }

    impl FakeEngine {
        pub fn new() -> Arc<FakeEngine> {
            let state = State {
                images: vec!["otterflo-sandbox:test".into()],
                ..Default::default()
            };
            Arc::new(FakeEngine {
                state: Arc::new(Mutex::new(state)),
                on_exec: Arc::new(Mutex::new(None)),
            })
        }

        pub fn with<T>(&self, f: impl FnOnce(&mut State) -> T) -> T {
            f(&mut self.state.lock().unwrap())
        }

        fn log(&self, request: String) {
            self.state.lock().unwrap().requests.push(request);
        }
    }

    fn default_exec(spec: &ExecSpec) -> (String, String, i64) {
        let script = spec.cmd.join(" ");
        if script.contains("id -u && id -g") {
            return ("1000\n1000\n".into(), String::new(), 0);
        }
        (String::new(), String::new(), 0)
    }

    #[async_trait]
    impl Engine for FakeEngine {
        fn address(&self) -> String {
            "unix:///fake/docker.sock".into()
        }

        async fn ping(&self) -> bool {
            true
        }

        async fn image_exists(&self, image: &str) -> Result<bool, SandboxError> {
            Ok(self.with(|s| s.images.iter().any(|i| i == image)))
        }

        async fn pull(&self, image: &str) -> Result<(), SandboxError> {
            self.log(format!("pull {image}"));
            self.with(|s| {
                if s.pullable.iter().any(|i| i == image) {
                    s.images.push(image.into());
                    Ok(())
                } else {
                    Err(SandboxError::new(ErrorCode::NotFound, "pull access denied"))
                }
            })
        }

        async fn network_exists(&self, name: &str) -> Result<bool, SandboxError> {
            Ok(self.with(|s| s.networks.iter().any(|n| n.spec.name == name)))
        }

        async fn create_network(&self, spec: &NetworkSpec) -> Result<NetworkCreated, SandboxError> {
            self.log(format!("create network {}", spec.name));
            self.with(|s| {
                if s.networks.iter().any(|n| n.spec.name == spec.name) {
                    return Ok(NetworkCreated::Exists);
                }
                if spec.subnet.is_some() && s.networks.iter().any(|n| n.spec.subnet == spec.subnet)
                {
                    return Ok(NetworkCreated::Overlaps);
                }
                s.networks.push(FakeNetwork {
                    spec: spec.clone(),
                    endpoints: Vec::new(),
                    created_ms: chrono::Utc::now().timestamp_millis(),
                });
                Ok(NetworkCreated::Created)
            })
        }

        async fn connect(
            &self,
            network: &str,
            container: &str,
            alias: Option<&str>,
        ) -> Result<Connected, SandboxError> {
            self.log(format!("connect {network} {container}"));
            self.with(|s| {
                let known = s
                    .containers
                    .iter()
                    .any(|c| c.id == container || c.name == container)
                    || s.externals.iter().any(|e| e == container);
                if !known {
                    return Ok(Connected::NoSuchContainer);
                }
                let Some(net) = s.networks.iter_mut().find(|n| n.spec.name == network) else {
                    return Ok(Connected::Failed(404));
                };
                net.endpoints
                    .push((container.to_string(), alias.map(str::to_string)));
                if let Some(c) = s.containers.iter_mut().find(|c| c.id == container) {
                    c.connected.push(network.to_string());
                }
                Ok(Connected::Yes)
            })
        }

        async fn disconnect(&self, network: &str, container: &str) -> Result<(), SandboxError> {
            self.log(format!("disconnect {network} {container}"));
            self.with(|s| {
                if let Some(net) = s.networks.iter_mut().find(|n| n.spec.name == network) {
                    net.endpoints.retain(|(c, _)| c != container);
                }
            });
            Ok(())
        }

        async fn network_containers(
            &self,
            name: &str,
        ) -> Result<Option<Vec<String>>, SandboxError> {
            Ok(self.with(|s| {
                s.networks
                    .iter()
                    .find(|n| n.spec.name == name)
                    .map(|n| n.endpoints.iter().map(|(c, _)| c.clone()).collect())
            }))
        }

        async fn remove_network(&self, name: &str) -> Result<(), SandboxError> {
            self.log(format!("remove network {name}"));
            self.with(|s| {
                if let Some(net) = s.networks.iter().find(|n| n.spec.name == name)
                    && !net.endpoints.is_empty()
                {
                    return Err(SandboxError::new(
                        ErrorCode::DockerError,
                        format!("network {name} has active endpoints"),
                    )
                    .status(403));
                }
                s.networks.retain(|n| n.spec.name != name);
                Ok(())
            })
        }

        async fn list_networks(&self, labels: &[String]) -> Result<Vec<Found>, SandboxError> {
            Ok(self.with(|s| {
                s.networks
                    .iter()
                    .filter(|n| {
                        labels.iter().all(|l| {
                            l.split_once('=').is_some_and(|(k, v)| {
                                n.spec.labels.get(k).map(String::as_str) == Some(v)
                            })
                        })
                    })
                    .map(|n| Found {
                        name: n.spec.name.clone(),
                        created_ms: n.created_ms,
                        labels: n.spec.labels.clone(),
                    })
                    .collect()
            }))
        }

        async fn create_container(
            &self,
            name: &str,
            spec: &ContainerSpec,
        ) -> Result<String, SandboxError> {
            self.log(format!("create container {name}"));
            self.with(|s| {
                if !s.images.contains(&spec.image) {
                    return Err(SandboxError::new(
                        ErrorCode::NotFound,
                        format!("Docker: No such image: {}", spec.image),
                    )
                    .status(404));
                }
                s.next += 1;
                let id = format!("c{:011}", s.next);
                if let Some(net) = s
                    .networks
                    .iter_mut()
                    .find(|n| n.spec.name == spec.network_mode)
                {
                    net.endpoints.push((id.clone(), None));
                }
                s.containers.push(FakeContainer {
                    id: id.clone(),
                    name: name.into(),
                    spec: spec.clone(),
                    running: false,
                    files: HashMap::new(),
                    connected: Vec::new(),
                });
                Ok(id)
            })
        }

        async fn start_container(&self, id: &str) -> Result<(), SandboxError> {
            self.log(format!("start {id}"));
            self.with(|s| {
                if let Some(c) = s.containers.iter_mut().find(|c| c.id == id) {
                    c.running = true;
                }
            });
            Ok(())
        }

        async fn inspect_container(&self, id: &str) -> Result<ContainerInfo, SandboxError> {
            self.with(|s| {
                let index = s
                    .containers
                    .iter()
                    .position(|c| c.id == id)
                    .ok_or_else(|| SandboxError::new(ErrorCode::NotFound, "No such container"))?;
                let c = &s.containers[index];
                let joined = std::iter::once(c.spec.network_mode.clone())
                    .chain(c.connected.iter().cloned())
                    .filter(|n| n != "none");
                let networks = joined
                    .enumerate()
                    .map(|(i, name)| (name, format!("10.89.{i}.{}", index + 2)))
                    .collect();
                Ok(ContainerInfo {
                    id: c.id.clone(),
                    name: c.name.clone(),
                    workdir: "/workspace".into(),
                    networks,
                })
            })
        }

        async fn remove_container(&self, id: &str) -> Result<bool, SandboxError> {
            self.log(format!("remove container {id}"));
            Ok(self.with(|s| {
                let before = s.containers.len();
                s.containers.retain(|c| c.id != id && c.name != id);
                for net in &mut s.networks {
                    net.endpoints.retain(|(c, _)| c != id);
                }
                before != s.containers.len()
            }))
        }

        async fn list_containers(&self, labels: &[String]) -> Result<Vec<Found>, SandboxError> {
            Ok(self.with(|s| {
                s.containers
                    .iter()
                    .filter(|c| {
                        labels.iter().all(|l| {
                            l.split_once('=').is_some_and(|(k, v)| {
                                c.spec.labels.get(k).map(String::as_str) == Some(v)
                            })
                        })
                    })
                    .map(|c| Found {
                        name: c.id.clone(),
                        created_ms: 0,
                        labels: c.spec.labels.clone(),
                    })
                    .collect()
            }))
        }

        async fn exec(&self, container: &str, spec: &ExecSpec) -> Result<ExecStream, SandboxError> {
            let id = self.with(|s| {
                s.next += 1;
                let id = format!("e{}", s.next);
                s.execs.insert(id.clone(), (spec.clone(), -1));
                s.requests
                    .push(format!("exec {container} {}", spec.cmd.join(" ")));
                id
            });
            let (writer, mut reader) = tokio::io::duplex(1024 * 1024);
            let (frames, output) = mpsc::unbounded_channel::<Result<Output, SandboxError>>();
            let state = self.state.clone();
            let handler = self.on_exec.clone();
            let spec = spec.clone();
            let exec_id = id.clone();
            tokio::spawn(async move {
                let mut stdin = Vec::new();
                if spec.attach_stdin {
                    let _ = reader.read_to_end(&mut stdin).await;
                }
                let result = handler
                    .lock()
                    .unwrap()
                    .as_ref()
                    .and_then(|h| h(&spec, &stdin))
                    .unwrap_or_else(|| default_exec(&spec));
                if let Some(entry) = state.lock().unwrap().execs.get_mut(&exec_id) {
                    entry.1 = result.2;
                }
                if !result.0.is_empty() {
                    let _ = frames.send(Ok(Output::Stdout(Bytes::from(result.0))));
                }
                if !result.1.is_empty() {
                    let _ = frames.send(Ok(Output::Stderr(Bytes::from(result.1))));
                }
            });
            let stream = futures::stream::unfold(output, |mut output| async move {
                output.recv().await.map(|item| (item, output))
            });
            Ok(ExecStream {
                id,
                input: Box::pin(writer),
                output: Box::pin(stream),
            })
        }

        async fn exec_exit_code(&self, exec_id: &str) -> Result<Option<i64>, SandboxError> {
            Ok(self.with(|s| {
                s.execs
                    .get(exec_id)
                    .map(|(_, code)| *code)
                    .filter(|code| *code >= 0)
            }))
        }

        async fn upload(&self, container: &str, tar: Vec<u8>) -> Result<(), SandboxError> {
            self.log(format!("upload {container}"));
            let mut archive = tar::Archive::new(tar.as_slice());
            let mut files = Vec::new();
            for entry in archive.entries().unwrap() {
                let mut entry = entry.unwrap();
                let header = entry.header().clone();
                let path = format!("/{}", entry.path().unwrap().display());
                let mut content = Vec::new();
                std::io::Read::read_to_end(&mut entry, &mut content).unwrap();
                files.push((
                    path,
                    content,
                    header.mode().unwrap(),
                    header.uid().unwrap(),
                    header.gid().unwrap(),
                ));
            }
            self.with(|s| {
                let c = s.containers.iter_mut().find(|c| c.id == container).unwrap();
                for (path, content, mode, uid, gid) in files {
                    c.files.insert(path, (content, mode, uid, gid));
                }
            });
            Ok(())
        }

        async fn download(
            &self,
            container: &str,
            path: &str,
        ) -> Result<Option<Vec<u8>>, SandboxError> {
            let found = self.with(|s| {
                s.containers
                    .iter()
                    .find(|c| c.id == container)
                    .and_then(|c| c.files.get(path).cloned())
            });
            let Some((content, mode, _, _)) = found else {
                return Ok(None);
            };
            let name = path.rsplit('/').next().unwrap_or("file").to_string();
            Ok(Some(
                tar_of(&[(name, content.as_slice(), mode, 0, 0)]).unwrap(),
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::testing::FakeEngine;
    use super::*;
    use tokio::io::AsyncWriteExt;

    fn provider(engine: &Arc<FakeEngine>, run_networks: Option<RunNetworks>) -> DockerProvider {
        DockerProvider::new(
            engine.clone(),
            ProviderOptions {
                image: Some("otterflo-sandbox:test".into()),
                egress_network: "test-egress".into(),
                run_networks,
                ..Default::default()
            },
        )
    }

    fn per_run() -> RunNetworks {
        RunNetworks {
            attach: vec![
                (
                    "otterflo-mcp-gateway-1".into(),
                    "mcp.otterflo.internal".into(),
                ),
                (
                    "otterflo-runner-1".into(),
                    "models.otterflo.internal".into(),
                ),
            ],
            subnets: "10.213.0.0/16".into(),
        }
    }

    fn labels(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    fn with_externals(engine: &Arc<FakeEngine>) {
        engine.with(|s| {
            s.externals.extend([
                "otterflo-mcp-gateway-1".to_string(),
                "otterflo-runner-1".to_string(),
            ])
        });
    }

    #[tokio::test]
    async fn creates_a_locked_down_container_with_limits_and_labels() {
        let engine = FakeEngine::new();
        let sandbox = provider(&engine, None)
            .create(CreateOptions {
                network: Some(SandboxNetwork::Egress),
                env: labels(&[("LANG", "C.UTF-8")]),
                limits: Some(Limits {
                    memory_mb: 1024,
                    ..DEFAULT_LIMITS
                }),
                labels: labels(&[("dev.otterflo.run", "run-1")]),
                workdir: Some("/workspace/project".into()),
                ..Default::default()
            })
            .await
            .unwrap();
        engine.with(|s| {
            let c = &s.containers[0];
            assert!(c.name.starts_with("otterflo-sandbox-"));
            assert_eq!(c.spec.network_mode, "test-egress");
            assert_eq!(
                (c.spec.memory, c.spec.nano_cpus, c.spec.pids_limit),
                (1024 * 1024 * 1024, 2_000_000_000, 512)
            );
            assert_eq!(c.spec.env, ["LANG=C.UTF-8"]);
            assert_eq!(c.spec.labels.get("dev.otterflo.run").unwrap(), "run-1");
            assert_eq!(c.spec.labels.get(SANDBOX_LABEL).unwrap(), "1");
            assert!(c.running);
        });
        assert_eq!(sandbox.workdir(), "/workspace/project");
    }

    #[tokio::test]
    async fn creates_the_egress_network_once_with_traffic_between_sandboxes_off() {
        let engine = FakeEngine::new();
        let provider = provider(&engine, None);
        provider.create(CreateOptions::default()).await.unwrap();
        provider.create(CreateOptions::default()).await.unwrap();
        engine.with(|s| {
            let egress: Vec<_> = s
                .networks
                .iter()
                .filter(|n| n.spec.name == "test-egress")
                .collect();
            assert_eq!(egress.len(), 1);
            assert!(!egress[0].spec.icc && !egress[0].spec.internal);
            assert_eq!(
                s.requests
                    .iter()
                    .filter(|r| r.starts_with("create network"))
                    .count(),
                1
            );
        });
    }

    #[tokio::test]
    async fn uses_no_network_at_all_for_none() {
        let engine = FakeEngine::new();
        provider(&engine, None)
            .create(CreateOptions {
                network: Some(SandboxNetwork::None),
                ..Default::default()
            })
            .await
            .unwrap();
        engine.with(|s| assert_eq!(s.containers[0].spec.network_mode, "none"));
    }

    #[tokio::test]
    async fn gives_each_sandbox_a_network_of_its_own_with_the_gateway_and_the_runner_on_it() {
        let engine = FakeEngine::new();
        with_externals(&engine);
        let provider = provider(&engine, Some(per_run()));
        let sandbox = provider
            .create(CreateOptions {
                network: Some(SandboxNetwork::Internal),
                labels: labels(&[("dev.otterflo.run", "run-1")]),
                ..Default::default()
            })
            .await
            .unwrap();
        let name = engine.with(|s| {
            let c = &s.containers[0];
            // The network is named like the sandbox.
            assert_eq!(c.spec.network_mode, c.name);
            let network = s.networks.iter().find(|n| n.spec.name == c.name).unwrap();
            assert!(network.spec.internal && network.spec.icc);
            assert_eq!(
                network.spec.labels.get("dev.otterflo.run").unwrap(),
                "run-1"
            );
            assert_eq!(network.spec.labels.get(SANDBOX_LABEL).unwrap(), "1");
            assert_eq!(network.spec.labels.get(RUN_NETWORK_LABEL).unwrap(), "1");
            let subnet = network.spec.subnet.clone().unwrap();
            assert!(
                subnet.starts_with("10.213.") && subnet.ends_with("/28"),
                "{subnet}"
            );
            assert_eq!(
                network.endpoints,
                vec![
                    (
                        "otterflo-mcp-gateway-1".to_string(),
                        Some("mcp.otterflo.internal".to_string())
                    ),
                    (
                        "otterflo-runner-1".to_string(),
                        Some("models.otterflo.internal".to_string())
                    ),
                    (c.id.clone(), None),
                ]
            );
            c.name.clone()
        });
        // Another sandbox gets another network, so the two can't reach each other.
        provider
            .create(CreateOptions {
                network: Some(SandboxNetwork::Internal),
                ..Default::default()
            })
            .await
            .unwrap();
        engine.with(|s| {
            let modes: std::collections::HashSet<_> = s
                .containers
                .iter()
                .map(|c| c.spec.network_mode.clone())
                .collect();
            assert_eq!(modes.len(), 2);
        });
        // Stopping a sandbox removes its network, after taking the gateway and the runner off it.
        sandbox.stop().await.unwrap();
        engine.with(|s| {
            assert!(!s.networks.iter().any(|n| n.spec.name == name));
            assert_eq!(s.networks.len(), 1);
            assert!(
                s.requests
                    .iter()
                    .any(|r| r == &format!("disconnect {name} otterflo-runner-1"))
            );
        });
    }

    #[tokio::test]
    async fn joins_an_egress_sandbox_to_its_own_network_too_before_it_starts() {
        let engine = FakeEngine::new();
        with_externals(&engine);
        provider(&engine, Some(per_run()))
            .create(CreateOptions {
                network: Some(SandboxNetwork::Egress),
                ..Default::default()
            })
            .await
            .unwrap();
        engine.with(|s| {
            let c = &s.containers[0];
            assert_eq!(c.spec.network_mode, "test-egress");
            assert_eq!(c.connected, vec![c.name.clone()]);
            let joined = s
                .requests
                .iter()
                .rposition(|r| r == &format!("connect {} {}", c.name, c.id))
                .unwrap();
            let started = s
                .requests
                .iter()
                .position(|r| r.starts_with("start "))
                .unwrap();
            assert!(joined < started);
        });
    }

    #[tokio::test]
    async fn tries_another_subnet_when_one_is_taken() {
        let engine = FakeEngine::new();
        with_externals(&engine);
        engine.with(|s| {
            s.networks.push(testing::FakeNetwork {
                spec: NetworkSpec {
                    name: "someone-else".into(),
                    internal: false,
                    subnet: Some("10.213.0.0/28".into()),
                    labels: BTreeMap::new(),
                    icc: true,
                },
                endpoints: Vec::new(),
                created_ms: 0,
            })
        });
        let networks = RunNetworks {
            subnets: "10.213.0.0/27".into(),
            ..per_run()
        };
        provider(&engine, Some(networks))
            .create(CreateOptions {
                network: Some(SandboxNetwork::Internal),
                ..Default::default()
            })
            .await
            .unwrap();
        engine.with(|s| {
            let name = s.containers[0].name.clone();
            let network = s.networks.iter().find(|n| n.spec.name == name).unwrap();
            assert_eq!(network.spec.subnet.as_deref(), Some("10.213.0.16/28"));
        });
        assert_eq!(
            SubnetPool::parse("10.213.0.0/28").unwrap().pick(),
            "10.213.0.0/28"
        );
        let error = SubnetPool::parse("10.213.0.0/29").unwrap_err();
        assert!(error.message.contains("is not an IPv4 range"));
        assert!(SubnetPool::parse("not a range").is_err());
    }

    #[tokio::test]
    async fn picks_subnets_inside_the_range() {
        let pool = SubnetPool::parse("10.213.0.0/16").unwrap();
        for _ in 0..200 {
            let subnet = pool.pick();
            let (address, prefix) = subnet.split_once('/').unwrap();
            let address: std::net::Ipv4Addr = address.parse().unwrap();
            assert_eq!(prefix, "28");
            assert_eq!(address.octets()[..2], [10, 213]);
            assert_eq!(address.octets()[3] % 16, 0);
        }
    }

    #[tokio::test]
    async fn says_plainly_when_the_gateway_is_not_running_and_leaves_nothing_behind() {
        let engine = FakeEngine::new();
        engine.with(|s| s.externals.push("otterflo-runner-1".into()));
        let error = match provider(&engine, Some(per_run()))
            .create(CreateOptions {
                network: Some(SandboxNetwork::Internal),
                ..Default::default()
            })
            .await
        {
            Err(error) => error,
            Ok(_) => panic!("it made a sandbox without the gateway"),
        };
        assert_eq!(error.code, ErrorCode::NoNetwork);
        assert!(
            error.message.starts_with(
                "Could not attach otterflo-mcp-gateway-1 to the sandbox network (it is not running)"
            ),
            "{}",
            error.message
        );
        engine.with(|s| {
            assert!(s.containers.is_empty());
            assert!(s.networks.is_empty());
        });
    }

    #[tokio::test]
    async fn removes_the_networks_with_the_sandboxes_a_runner_left_behind() {
        let engine = FakeEngine::new();
        with_externals(&engine);
        let provider = provider(&engine, Some(per_run()));
        provider
            .create(CreateOptions {
                network: Some(SandboxNetwork::Internal),
                labels: labels(&[("dev.otterflo.runner", "runner-a")]),
                ..Default::default()
            })
            .await
            .unwrap();
        provider
            .create(CreateOptions {
                network: Some(SandboxNetwork::Egress),
                labels: labels(&[("dev.otterflo.runner", "runner-b")]),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(
            provider
                .remove_where(&labels(&[("dev.otterflo.runner", "runner-a")]))
                .await
                .unwrap(),
            1
        );
        // runner-b's network and the shared egress network stay.
        engine.with(|s| {
            let mut names: Vec<String> = s.networks.iter().map(|n| n.spec.name.clone()).collect();
            names.sort();
            let mut expected = vec![s.containers[0].name.clone(), "test-egress".to_string()];
            expected.sort();
            assert_eq!(names, expected);
        });
        let refused = provider.remove_where(&BTreeMap::new()).await.unwrap_err();
        assert_eq!(refused.code, ErrorCode::Invalid);
    }

    #[tokio::test]
    async fn offers_internal_only_with_a_network_per_sandbox() {
        let engine = FakeEngine::new();
        let error = match provider(&engine, None)
            .create(CreateOptions {
                network: Some(SandboxNetwork::Internal),
                ..Default::default()
            })
            .await
        {
            Err(error) => error,
            Ok(_) => panic!("internal without a network per sandbox"),
        };
        assert_eq!(error.code, ErrorCode::NoNetwork);
        assert!(error.message.contains("no internal sandbox network"));
        engine.with(|s| assert!(s.containers.is_empty()));
    }

    #[tokio::test]
    async fn knows_whether_an_image_is_here_and_never_pulls_ours() {
        let engine = FakeEngine::new();
        let ours = provider(&engine, None);
        assert!(ours.has_image("otterflo-sandbox:test").await.unwrap());
        assert!(
            !ours
                .has_image("otterflo-sandbox:opencode-9.9.9")
                .await
                .unwrap()
        );
        let error = match ours
            .create(CreateOptions {
                image: "otterflo-sandbox:opencode-9.9.9".into(),
                ..Default::default()
            })
            .await
        {
            Err(error) => error,
            Ok(_) => panic!("it made a sandbox without the image"),
        };
        assert_eq!(error.code, ErrorCode::ImageMissing);
        assert!(error.message.contains("make sandbox-image"));
        engine.with(|s| assert!(!s.requests.iter().any(|r| r.starts_with("pull"))));
        // A provider that may pull does.
        engine.with(|s| s.pullable.push("busybox:1.37.0".into()));
        let pulling = DockerProvider::new(
            engine.clone(),
            ProviderOptions {
                pull: true,
                egress_network: "test-egress".into(),
                ..Default::default()
            },
        );
        pulling
            .create(CreateOptions {
                image: "busybox:1.37.0".into(),
                ..Default::default()
            })
            .await
            .unwrap();
        engine.with(|s| assert!(s.requests.iter().any(|r| r == "pull busybox:1.37.0")));
    }

    #[tokio::test]
    async fn removes_the_container_when_it_fails_to_start_up() {
        let engine = FakeEngine::new();
        *engine.on_exec.lock().unwrap() = Some(Box::new(|_, _| {
            Some((String::new(), "mkdir: permission denied".into(), 1))
        }));
        let error = match provider(&engine, None)
            .create(CreateOptions {
                workdir: Some("/root/nope".into()),
                ..Default::default()
            })
            .await
        {
            Err(error) => error,
            Ok(_) => panic!("it made a sandbox it can't use"),
        };
        assert!(error.message.contains("could not create its workdir"));
        engine.with(|s| assert!(s.containers.is_empty()));
    }

    #[tokio::test]
    async fn runs_commands_with_cwd_env_and_stdin() {
        let engine = FakeEngine::new();
        let sandbox = provider(&engine, None)
            .create(CreateOptions::default())
            .await
            .unwrap();
        *engine.on_exec.lock().unwrap() = Some(Box::new(|spec, stdin| {
            (spec.cmd[0] == "cat").then(|| {
                (
                    format!(
                        "{} {} {}",
                        spec.workdir,
                        spec.env.join(","),
                        String::from_utf8_lossy(stdin)
                    ),
                    "warn".into(),
                    3,
                )
            })
        }));
        let result = sandbox
            .exec(
                &crate::sandbox::command(&["cat"]),
                ExecOptions {
                    cwd: Some("/tmp".into()),
                    env: labels(&[("NAME", "Priya")]),
                    stdin: Some(b"from stdin".to_vec()),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(
            result,
            ExecResult {
                exit_code: 3,
                stdout: "/tmp NAME=Priya from stdin".into(),
                stderr: "warn".into()
            }
        );
    }

    #[tokio::test]
    async fn wraps_commands_with_a_timeout_in_seconds() {
        let engine = FakeEngine::new();
        let sandbox = provider(&engine, None)
            .create(CreateOptions::default())
            .await
            .unwrap();
        let seen = Arc::new(std::sync::Mutex::new(Vec::new()));
        let record = seen.clone();
        *engine.on_exec.lock().unwrap() = Some(Box::new(move |spec, _| {
            (spec.cmd[0] == "timeout").then(|| {
                *record.lock().unwrap() = spec.cmd.clone();
                (String::new(), String::new(), 124)
            })
        }));
        let result = sandbox
            .exec(
                &crate::sandbox::command(&["sleep", "60"]),
                ExecOptions {
                    timeout: Some(Duration::from_millis(1500)),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(
            *seen.lock().unwrap(),
            ["timeout", "-k", "5", "2", "sleep", "60"]
        );
        assert_eq!(result.exit_code, 124);
        assert!(result.stderr.ends_with("Stopped after 2 seconds."));
    }

    #[tokio::test]
    async fn keeps_at_most_the_output_limit_of_each_stream() {
        let engine = FakeEngine::new();
        let sandbox = DockerProvider::new(
            engine.clone(),
            ProviderOptions {
                image: Some("otterflo-sandbox:test".into()),
                egress_network: "e".into(),
                max_output_bytes: 8,
                ..Default::default()
            },
        )
        .create(CreateOptions::default())
        .await
        .unwrap();
        *engine.on_exec.lock().unwrap() = Some(Box::new(|spec, _| {
            (spec.cmd[0] == "yes").then(|| ("y\n".repeat(100), String::new(), 0))
        }));
        let result = sandbox
            .exec(&crate::sandbox::command(&["yes"]), ExecOptions::default())
            .await
            .unwrap();
        assert_eq!(result.stdout, b"y\ny\ny\ny\n");
        assert_eq!(result.stderr, "Output was cut at 8 bytes.");
    }

    #[tokio::test]
    async fn writes_files_owned_by_the_sandbox_user_or_by_root_when_read_only() {
        let engine = FakeEngine::new();
        let sandbox = provider(&engine, None)
            .create(CreateOptions::default())
            .await
            .unwrap();
        sandbox
            .write_files(vec![
                SandboxFile::new("docs/plan.md", "# Plan"),
                SandboxFile::read_only("/etc/otterflo/opencode.json", "{}"),
            ])
            .await
            .unwrap();
        engine.with(|s| {
            let files = &s.containers[0].files;
            let plan = &files["/workspace/docs/plan.md"];
            assert_eq!((plan.1, plan.2, plan.3), (0o644, 1000, 1000));
            let config = &files["/etc/otterflo/opencode.json"];
            assert_eq!((config.1, config.2, config.3), (0o640, 0, 1000));
            assert!(
                s.requests
                    .iter()
                    .any(|r| r.ends_with("mkdir -p -- /workspace/docs"))
            );
            assert!(
                !s.requests
                    .iter()
                    .any(|r| r.contains("mkdir -p -- /workspace/docs /etc"))
            );
        });
        assert_eq!(sandbox.read_file("docs/plan.md").await.unwrap(), b"# Plan");
        let missing = sandbox.read_file("nope.txt").await.unwrap_err();
        assert_eq!(missing.code, ErrorCode::NotFound);
    }

    #[tokio::test]
    async fn starts_a_process_with_open_streams() {
        let engine = FakeEngine::new();
        let sandbox = provider(&engine, None)
            .create(CreateOptions::default())
            .await
            .unwrap();
        *engine.on_exec.lock().unwrap() = Some(Box::new(|spec, stdin| {
            (spec.cmd[0] == "opencode").then(|| {
                (
                    format!("echo: {}", String::from_utf8_lossy(stdin)),
                    "agent log".into(),
                    0,
                )
            })
        }));
        let mut process = sandbox
            .spawn(
                &crate::sandbox::command(&["opencode", "acp"]),
                None,
                &labels(&[("OPENCODE_CONFIG", "/etc/otterflo/opencode.json")]),
            )
            .await
            .unwrap();
        engine.with(|s| {
            let (spec, _) = s
                .execs
                .values()
                .find(|(spec, _)| spec.cmd[0] == "opencode")
                .unwrap();
            assert!(spec.attach_stdin);
            assert_eq!(spec.env, ["OPENCODE_CONFIG=/etc/otterflo/opencode.json"]);
            assert_eq!(spec.workdir, "/workspace");
        });
        process
            .stdin
            .write_all(b"{\"jsonrpc\":\"2.0\"}\n")
            .await
            .unwrap();
        process.stdin.shutdown().await.unwrap();
        let mut stdout = Vec::new();
        while let Some(chunk) = process.stdout.recv().await {
            stdout.extend_from_slice(&chunk);
        }
        let mut stderr = Vec::new();
        while let Some(chunk) = process.stderr.recv().await {
            stderr.extend_from_slice(&chunk);
        }
        assert_eq!(process.exit.await, 0);
        assert_eq!(
            String::from_utf8(stdout).unwrap(),
            "echo: {\"jsonrpc\":\"2.0\"}\n"
        );
        assert_eq!(String::from_utf8(stderr).unwrap(), "agent log");
    }

    #[tokio::test]
    async fn stops_by_removing_the_container_once() {
        let engine = FakeEngine::new();
        let sandbox = provider(&engine, None)
            .create(CreateOptions::default())
            .await
            .unwrap();
        sandbox.stop().await.unwrap();
        sandbox.stop().await.unwrap();
        engine.with(|s| {
            assert!(s.containers.is_empty());
            assert_eq!(
                s.requests
                    .iter()
                    .filter(|r| r.starts_with("remove container"))
                    .count(),
                1
            );
        });
        let error = sandbox
            .exec(&crate::sandbox::command(&["true"]), ExecOptions::default())
            .await
            .unwrap_err();
        assert!(error.message.contains("stopped"));
    }

    #[tokio::test]
    async fn removes_only_the_sandboxes_with_every_label_given() {
        let engine = FakeEngine::new();
        let provider = provider(&engine, None);
        for (runner, run) in [
            ("runner-a", "run-1"),
            ("runner-a", "run-2"),
            ("runner-b", "run-3"),
        ] {
            provider
                .create(CreateOptions {
                    labels: labels(&[("dev.otterflo.runner", runner), ("dev.otterflo.run", run)]),
                    ..Default::default()
                })
                .await
                .unwrap();
        }
        assert_eq!(
            provider
                .remove_where(&labels(&[("dev.otterflo.run", "run-2")]))
                .await
                .unwrap(),
            1
        );
        assert_eq!(
            provider
                .remove_where(&labels(&[("dev.otterflo.runner", "runner-a")]))
                .await
                .unwrap(),
            1
        );
        engine.with(|s| {
            let runs: Vec<&str> = s
                .containers
                .iter()
                .map(|c| c.spec.labels["dev.otterflo.run"].as_str())
                .collect();
            assert_eq!(runs, ["run-3"]);
        });
        assert_eq!(
            provider
                .remove_stale(Duration::from_secs(60))
                .await
                .unwrap(),
            1
        );
    }

    #[test]
    fn finds_docker_from_docker_host() {
        assert_eq!(
            docker_address(Some("unix:///run/user/1000/docker.sock")),
            "unix:///run/user/1000/docker.sock"
        );
        assert_eq!(
            docker_address(Some("tcp://10.0.0.5:2375")),
            "tcp://10.0.0.5:2375"
        );
        assert!(docker_address(None).starts_with("unix://"));
    }
}
