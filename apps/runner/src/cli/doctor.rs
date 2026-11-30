//! `otterflo-runner doctor` (contracts/run-locations.md, "Health"): checks what a runner on a
//! server needs and says, in plain English, what is wrong and how to fix it:
//!
//! - Docker (Engine 24 or later, and that the runner's user may use it) and the sandboxes'
//!   runtime (`SANDBOX_RUNTIME`: `runc`, or gVisor's `runsc`, registered and able to run);
//! - the workspace view (`/dev/fuse`, `fusermount3`, `user_allow_other`, the `otterflo-view`
//!   user), or copy mode;
//! - outbound HTTPS to the API and, on a personal server, to Claude Code's own hosts;
//! - disk space for the data folder and Docker's images;
//! - the sandbox images;
//! - the token: there, readable by the runner's user only, and taken by the API;
//! - the service and its update timer, and whether a newer release is out.
//!
//! It changes nothing. The token check is `GET /v1/runner/me`, read only: it says what the runner
//! is (its kind and workspace) and doesn't mark it online.
//! Everything the machine answers comes through [`Machine`], so the checks are tested with a
//! fake.

use super::layout::{self, Identity, Settings};
use super::{TokenCheck, VERSION, check_token, release};
use async_trait::async_trait;
use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub const USAGE: &str = "\
Usage: otterflo-runner doctor

Checks Docker, the sandboxes' runtime, the workspace view, the network to Otterflo, disk space,
the sandbox images, the runner's token and its service, and says how to fix what it finds.
Run it with sudo to read /etc/otterflo-runner/env.";

/// Docker Engine's oldest version the runner supports.
pub const DOCKER_MIN_MAJOR: u64 = 24;
/// Below these, disk space is a problem, then a warning.
const DISK_FAIL_MB: u64 = 2 * 1024;
const DISK_WARN_MB: u64 = 10 * 1024;
/// Claude Code's own hosts, which a personal server's sandboxes reach through the runner
/// ("Plan sign-ins inside its sandboxes", step 6).
pub const CLAUDE_HOSTS: [&str; 3] = ["api.anthropic.com", "claude.ai", "platform.claude.com"];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Ok,
    Warn,
    Fail,
    /// Not checked, and why says so.
    Skip,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Check {
    pub status: Status,
    pub says: String,
    pub fix: Option<String>,
}

impl Check {
    fn ok(says: impl Into<String>) -> Check {
        Check {
            status: Status::Ok,
            says: says.into(),
            fix: None,
        }
    }
    fn skip(says: impl Into<String>) -> Check {
        Check {
            status: Status::Skip,
            says: says.into(),
            fix: None,
        }
    }
    fn warn(says: impl Into<String>, fix: impl Into<String>) -> Check {
        Check {
            status: Status::Warn,
            says: says.into(),
            fix: Some(fix.into()),
        }
    }
    fn fail(says: impl Into<String>, fix: impl Into<String>) -> Check {
        Check {
            status: Status::Fail,
            says: says.into(),
            fix: Some(fix.into()),
        }
    }
}

/// What Docker says about itself.
#[derive(Clone, Debug, Default)]
pub struct DockerFacts {
    pub version: String,
    /// Registered runtimes, with their binaries' paths when Docker says.
    pub runtimes: BTreeMap<String, Option<String>>,
    pub root_dir: Option<String>,
}

#[derive(Clone, Debug)]
pub enum DockerDown {
    /// The socket is there, but this user may not use it.
    Permission(String),
    NotRunning(String),
}

/// The machine, as the checks see it.
#[async_trait]
pub trait Machine: Send + Sync {
    async fn docker(&self) -> Result<DockerFacts, DockerDown>;
    async fn has_image(&self, image: &str) -> Result<bool, String>;
    fn exists(&self, path: &Path) -> bool;
    /// Permission bits and owner's user id.
    fn stat(&self, path: &Path) -> Option<(u32, u32)>;
    fn read(&self, path: &Path) -> Option<String>;
    /// Free space for `path`, in MiB.
    fn free_mb(&self, path: &Path) -> Option<u64>;
    /// A program's standard output, when it ran and succeeded.
    fn output(&self, program: &str, args: &[&str]) -> Option<String>;
}

/// This machine.
pub struct System {
    pub docker_host: Option<String>,
}

#[async_trait]
impl Machine for System {
    async fn docker(&self) -> Result<DockerFacts, DockerDown> {
        let address = crate::docker::docker_address(self.docker_host.as_deref());
        let down = |error: String| {
            if error.to_lowercase().contains("permission denied") {
                DockerDown::Permission(format!("permission denied at {address}"))
            } else {
                DockerDown::NotRunning(format!("{address}: {error}"))
            }
        };
        let docker = if let Some(path) = address.strip_prefix("unix://") {
            bollard::Docker::connect_with_unix(path, 10, bollard::API_DEFAULT_VERSION)
        } else {
            let http = address.replacen("tcp://", "http://", 1);
            bollard::Docker::connect_with_http(&http, 10, bollard::API_DEFAULT_VERSION)
        }
        .map_err(|error| down(error.to_string()))?;
        let wait = Duration::from_secs(10);
        let version = tokio::time::timeout(wait, docker.version())
            .await
            .map_err(|_| down("it didn't answer within 10 seconds".into()))?
            .map_err(|error| down(error.to_string()))?;
        let info = tokio::time::timeout(wait, docker.info())
            .await
            .map_err(|_| down("it didn't answer within 10 seconds".into()))?
            .map_err(|error| down(error.to_string()))?;
        Ok(DockerFacts {
            version: version.version.unwrap_or_default(),
            runtimes: info
                .runtimes
                .unwrap_or_default()
                .into_iter()
                .map(|(name, runtime)| (name, runtime.path))
                .collect(),
            root_dir: info.docker_root_dir,
        })
    }

    async fn has_image(&self, image: &str) -> Result<bool, String> {
        let address = crate::docker::docker_address(self.docker_host.as_deref());
        let docker = match address.strip_prefix("unix://") {
            Some(path) => {
                bollard::Docker::connect_with_unix(path, 10, bollard::API_DEFAULT_VERSION)
            }
            None => bollard::Docker::connect_with_http(
                &address.replacen("tcp://", "http://", 1),
                10,
                bollard::API_DEFAULT_VERSION,
            ),
        }
        .map_err(|error| error.to_string())?;
        match docker.inspect_image(image).await {
            Ok(_) => Ok(true),
            Err(bollard::errors::Error::DockerResponseServerError {
                status_code: 404, ..
            }) => Ok(false),
            Err(error) => Err(error.to_string()),
        }
    }

    fn exists(&self, path: &Path) -> bool {
        path.exists()
    }

    fn stat(&self, path: &Path) -> Option<(u32, u32)> {
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            std::fs::metadata(path)
                .ok()
                .map(|m| (m.mode() & 0o7777, m.uid()))
        }
        #[cfg(not(unix))]
        {
            let _ = path;
            None
        }
    }

    fn read(&self, path: &Path) -> Option<String> {
        std::fs::read_to_string(path).ok()
    }

    fn free_mb(&self, path: &Path) -> Option<u64> {
        let out = self.output("df", &["-Pk", &path.to_string_lossy()])?;
        let line = out.lines().nth(1)?;
        let available_kb: u64 = line.split_whitespace().nth(3)?.parse().ok()?;
        Some(available_kb / 1024)
    }

    fn output(&self, program: &str, args: &[&str]) -> Option<String> {
        let out = std::process::Command::new(program)
            .args(args)
            .output()
            .ok()?;
        out.status
            .success()
            .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
    }
}

pub struct Doctor {
    pub settings: Settings,
    pub machine: Arc<dyn Machine>,
    pub client: reqwest::Client,
    /// The agents' own hosts, as `https://` addresses.
    pub agent_hosts: Vec<String>,
}

/// A user's id in `/etc/passwd`.
fn uid_in(passwd: &str, user: &str) -> Option<u32> {
    passwd.lines().find_map(|line| {
        let mut fields = line.split(':');
        (fields.next()? == user).then(|| fields.nth(1)?.parse().ok())?
    })
}

/// Whether `user` is in `group`, in `/etc/group`.
fn in_group(groups: &str, group: &str, user: &str) -> bool {
    groups.lines().any(|line| {
        let fields: Vec<&str> = line.split(':').collect();
        fields.first() == Some(&group)
            && fields
                .get(3)
                .is_some_and(|members| members.split(',').any(|m| m.trim() == user))
    })
}

fn docker_major(version: &str) -> Option<u64> {
    version.split(['.', '+', '-']).next()?.parse().ok()
}

fn gb(mb: u64) -> String {
    format!("{:.1} GB", mb as f64 / 1024.0)
}

impl Doctor {
    pub fn new(settings: Settings) -> Result<Doctor, String> {
        let client = reqwest::Client::builder()
            .user_agent(format!("otterflo-runner/{VERSION}"))
            .timeout(Duration::from_secs(10))
            .build()
            .map_err(|error| format!("The runner's HTTP client didn't start ({error})."))?;
        Ok(Doctor {
            machine: Arc::new(System {
                docker_host: settings.get("DOCKER_HOST").map(str::to_string),
            }),
            settings,
            client,
            agent_hosts: CLAUDE_HOSTS
                .iter()
                .map(|h| format!("https://{h}"))
                .collect(),
        })
    }

    fn runner_uid(&self) -> Option<u32> {
        uid_in(
            &self.machine.read(Path::new("/etc/passwd"))?,
            layout::RUNNER_USER,
        )
    }

    fn on_path(&self, program: &str) -> bool {
        self.settings
            .get("PATH")
            .unwrap_or("/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin")
            .split(':')
            .any(|dir| self.machine.exists(&Path::new(dir).join(program)))
    }

    /// Every check, in order.
    pub async fn run(&self) -> (Identity, Vec<Check>) {
        let data_dir = self.settings.data_dir();
        let api = self.settings.api_url();
        let mut checks = Vec::new();
        if self.settings.unreadable {
            checks.push(Check::warn(
                format!(
                    "{} can't be read by this user, so its settings weren't used.",
                    self.settings.env_file.display()
                ),
                "Run `sudo otterflo-runner doctor`.",
            ));
        }
        let docker = self.machine.docker().await;
        let (network, api_up) = match &api {
            Some(api) => self.network(api).await,
            None => (
                Check::fail(
                    "This runner doesn't know its Otterflo API.",
                    "Set OTTERFLO_API_URL in /etc/otterflo-runner/env, or sign in with `sudo otterflo-runner login --api <url>`.",
                ),
                false,
            ),
        };
        // What the API says the runner is (`/v1/runner/me`), else what `login` saved.
        let (token, said) = self.token(&data_dir, api.as_deref(), api_up).await;
        let identity = said.unwrap_or_else(|| layout::read_identity(&data_dir).unwrap_or_default());
        checks.push(self.docker(&docker));
        checks.push(self.runtime(&docker, &identity));
        checks.push(self.view());
        checks.push(network);
        if identity.is_personal() {
            checks.push(self.agent_hosts().await);
        }
        checks.push(self.disk(&data_dir, &docker));
        checks.push(self.images(&docker).await);
        checks.push(token);
        checks.push(self.service());
        if let (Some(api), true) = (&api, api_up) {
            checks.push(self.updates(api).await);
        }
        (identity, checks)
    }

    fn docker(&self, docker: &Result<DockerFacts, DockerDown>) -> Check {
        let facts = match docker {
            Ok(facts) => facts,
            Err(DockerDown::Permission(why)) => {
                return Check::fail(
                    format!("This user can't use Docker ({why})."),
                    format!(
                        "Run it with sudo. For the service: `sudo usermod -aG docker {}`, then `sudo systemctl restart {}`.",
                        layout::RUNNER_USER,
                        layout::SERVICE
                    ),
                );
            }
            Err(DockerDown::NotRunning(why)) => {
                return Check::fail(
                    format!("Docker isn't answering ({why})."),
                    "Start it with `sudo systemctl start docker`, or install Docker Engine 24 or later: https://docs.docker.com/engine/install/",
                );
            }
        };
        match docker_major(&facts.version) {
            Some(major) if major >= DOCKER_MIN_MAJOR => {}
            _ => {
                return Check::fail(
                    format!(
                        "Docker Engine {} is older than {DOCKER_MIN_MAJOR}, which the runner needs.",
                        facts.version
                    ),
                    "Upgrade Docker Engine: https://docs.docker.com/engine/install/",
                );
            }
        }
        let installed = self.runner_uid().is_some();
        let grouped = self
            .machine
            .read(Path::new("/etc/group"))
            .is_some_and(|groups| in_group(&groups, "docker", layout::RUNNER_USER));
        if installed && !grouped {
            return Check::fail(
                format!(
                    "Docker Engine {} answers, but {} isn't in the docker group, so the service can't start sandboxes.",
                    facts.version,
                    layout::RUNNER_USER
                ),
                format!(
                    "`sudo usermod -aG docker {}`, then `sudo systemctl restart {}`.",
                    layout::RUNNER_USER,
                    layout::SERVICE
                ),
            );
        }
        let note = if installed {
            format!(
                " {} is in the docker group, which is root on this host.",
                layout::RUNNER_USER
            )
        } else {
            String::new()
        };
        Check::ok(format!("Docker Engine {} answers.{note}", facts.version))
    }

    fn runtime(&self, docker: &Result<DockerFacts, DockerDown>, identity: &Identity) -> Check {
        let runtime = self.settings.get("SANDBOX_RUNTIME").unwrap_or("runc");
        let gvisor_fix = "Install gVisor (https://gvisor.dev/docs/user_guide/install/), keeping its gvisor-bin folder beside runsc, then `sudo runsc install` and `sudo systemctl reload docker`.";
        match runtime {
            "runc" if identity.is_team() => Check::warn(
                "Sandboxes run on runc. gVisor is the default on team servers, and profiles there need it.",
                format!("{gvisor_fix} Then set SANDBOX_RUNTIME=runsc in /etc/otterflo-runner/env."),
            ),
            "runc" if identity.is_personal() => Check::warn(
                "Sandboxes run on runc. Commands Claude Code runs here can read its sign-in. Turn on gVisor to keep them from it.",
                format!("{gvisor_fix} Then set SANDBOX_RUNTIME=runsc in /etc/otterflo-runner/env."),
            ),
            "runc" => Check::ok("Sandboxes run on runc, Docker's own runtime."),
            "runsc" => {
                let Ok(facts) = docker else {
                    return Check::skip("gVisor wasn't checked: Docker isn't answering.");
                };
                let Some(path) = facts.runtimes.get("runsc") else {
                    return Check::fail(
                        "SANDBOX_RUNTIME is runsc, but Docker has no runsc runtime, so no sandbox can start.",
                        gvisor_fix,
                    );
                };
                let binary = path.clone().unwrap_or_else(|| "runsc".into());
                match self.machine.output(&binary, &["--version"]) {
                    Some(out) => {
                        let version = out.lines().next().unwrap_or("").trim().to_string();
                        let sentry = Path::new(&binary).with_file_name("gvisor-bin");
                        if !self.machine.exists(&sentry) && version.contains("release-2026") {
                            return Check::fail(
                                format!(
                                    "gVisor's {binary} has no gvisor-bin folder beside it, so its sandboxes can't start."
                                ),
                                gvisor_fix,
                            );
                        }
                        Check::ok(format!("Sandboxes run under gVisor ({version})."))
                    }
                    None => Check::fail(
                        format!("Docker's runsc runtime ({binary}) doesn't run."),
                        gvisor_fix,
                    ),
                }
            }
            other => Check::fail(
                format!("SANDBOX_RUNTIME is {other}; it must be runc or runsc."),
                "Fix it in /etc/otterflo-runner/env.",
            ),
        }
    }

    fn view(&self) -> Check {
        let setting = self.settings.get("WORKSPACE_VIEW");
        if setting == Some("copy") {
            return Check::ok("Runs copy their files in and out (WORKSPACE_VIEW=copy).");
        }
        let mut missing = Vec::new();
        if !self.machine.exists(Path::new("/dev/fuse")) {
            missing.push("/dev/fuse".to_string());
        }
        if !self.on_path("fusermount3") {
            missing.push("fusermount3 (the fuse3 package)".into());
        }
        let allow_other = self
            .machine
            .read(Path::new("/etc/fuse.conf"))
            .is_some_and(|conf| conf.lines().any(|line| line.trim() == "user_allow_other"));
        if !allow_other {
            missing.push("user_allow_other in /etc/fuse.conf".into());
        }
        let view_user = self
            .machine
            .read(Path::new("/etc/passwd"))
            .and_then(|passwd| uid_in(&passwd, layout::VIEW_USER));
        if view_user.is_none() {
            missing.push(format!("the {} user", layout::VIEW_USER));
        }
        if !self.on_path(crate::cli::update::FUSE_BINARY) {
            missing.push("otterflo-fuse, the view's daemon".into());
        }
        // The daemon runs on the host, started by the view's root helper (view_helper.rs).
        if setting == Some("fuse")
            && self.on_path("systemctl")
            && !self
                .machine
                .output("systemctl", &["is-active", layout::VIEW_HELPER])
                .is_some_and(|out| out.trim() == "active")
        {
            missing.push(format!("{} running", layout::VIEW_HELPER));
        }
        if missing.is_empty() {
            return Check::ok(format!(
                "The workspace view can mount here: FUSE, user_allow_other, otterflo-fuse and the {} user.",
                layout::VIEW_USER
            ));
        }
        let fix = "Install fuse3 (`sudo apt install fuse3`), add `user_allow_other` to /etc/fuse.conf, and run the install script again: it installs otterflo-fuse, the otterflo-view user and otterflo-view-helper.service.";
        let says = format!("Missing for the workspace view: {}.", missing.join(", "));
        if setting == Some("fuse") {
            Check::fail(format!("{says} WORKSPACE_VIEW=fuse can't work here."), fix)
        } else {
            Check::warn(
                format!("{says} Runs here copy their files in and out instead."),
                fix,
            )
        }
    }

    async fn network(&self, api: &str) -> (Check, bool) {
        let host = crate::config::Config::host_of(api).unwrap_or_else(|| api.to_string());
        let started = Instant::now();
        match self.client.get(format!("{api}/health")).send().await {
            Ok(response) if response.status().is_success() => (
                Check::ok(format!(
                    "The API at {api} answers ({} ms).",
                    started.elapsed().as_millis()
                )),
                true,
            ),
            Ok(response) => (
                Check::warn(
                    format!(
                        "The API at {api} answers, but its health check says {}.",
                        response.status().as_u16()
                    ),
                    "Otterflo may be down for a moment: try again in a few minutes.",
                ),
                true,
            ),
            Err(error) => (
                Check::fail(
                    format!(
                        "The API at {api} can't be reached ({}).",
                        plain_error(&error)
                    ),
                    format!("Check this server's DNS and outbound HTTPS (port 443) to {host}."),
                ),
                false,
            ),
        }
    }

    async fn agent_hosts(&self) -> Check {
        let mut down = Vec::new();
        for url in &self.agent_hosts {
            // Any answer counts: only the network is checked. Nothing is signed in or called.
            if self.client.get(url).send().await.is_err() {
                down.push(crate::config::Config::host_of(url).unwrap_or_else(|| url.clone()));
            }
        }
        let names: Vec<String> = self
            .agent_hosts
            .iter()
            .map(|url| crate::config::Config::host_of(url).unwrap_or_else(|| url.clone()))
            .collect();
        if down.is_empty() {
            Check::ok(format!(
                "Claude Code's own hosts answer: {}.",
                names.join(", ")
            ))
        } else {
            Check::fail(
                format!(
                    "Claude Code on this server can't reach {}.",
                    down.join(", ")
                ),
                "Allow outbound HTTPS (port 443) to them from this server.",
            )
        }
    }

    fn disk(&self, data_dir: &Path, docker: &Result<DockerFacts, DockerDown>) -> Check {
        let mut places: Vec<(String, PathBuf)> =
            vec![("the data folder".into(), data_dir.to_path_buf())];
        if let Ok(DockerFacts {
            root_dir: Some(root),
            ..
        }) = docker
        {
            places.push(("Docker's images".into(), PathBuf::from(root)));
        }
        let mut parts = Vec::new();
        let mut worst = Status::Ok;
        for (what, path) in &places {
            // A folder not made yet counts its parent's disk.
            let probe = path
                .ancestors()
                .find(|p| self.machine.exists(p))
                .unwrap_or(Path::new("/"));
            let Some(free) = self.machine.free_mb(probe) else {
                continue;
            };
            if free < DISK_FAIL_MB {
                worst = Status::Fail;
            } else if free < DISK_WARN_MB && worst != Status::Fail {
                worst = Status::Warn;
            }
            parts.push(format!("{} free for {what} ({})", gb(free), path.display()));
        }
        if parts.is_empty() {
            return Check::skip("Disk space wasn't checked: df didn't answer.");
        }
        let says = format!("{}.", parts.join(", and "));
        let says = says[..1].to_uppercase() + &says[1..];
        match worst {
            Status::Fail => Check::fail(
                says,
                "Free some space: sandboxes and their images need at least 2 GB, and 10 GB is comfortable. `docker system prune` removes what no container uses.",
            ),
            Status::Warn => Check::warn(
                says,
                "Sandboxes and their images are comfortable with 10 GB or more. `docker system prune` removes what no container uses.",
            ),
            _ => Check::ok(says),
        }
    }

    async fn images(&self, docker: &Result<DockerFacts, DockerDown>) -> Check {
        if docker.is_err() {
            return Check::skip("The sandbox images weren't checked: Docker isn't answering.");
        }
        let images = crate::coding::parse_images(
            self.settings.get("SANDBOX_IMAGES"),
            &crate::runner::default_images(),
        );
        let mut images: Vec<(String, String)> = images.into_iter().collect();
        images.sort();
        let (mut here, mut missing) = (Vec::new(), Vec::new());
        for (harness, image) in images {
            match self.machine.has_image(&image).await {
                Ok(true) => here.push(harness),
                _ => missing.push(format!("{harness} ({image})")),
            }
        }
        if missing.is_empty() {
            return Check::ok(format!("Sandbox images here: {}.", here.join(", ")));
        }
        let fix = "Pull or build them on this server; runs with an agent whose image is missing can't start here.";
        if here.is_empty() {
            Check::fail(
                format!(
                    "No sandbox image is here, so this runner can run no agent. Missing: {}.",
                    missing.join(", ")
                ),
                fix,
            )
        } else {
            Check::warn(
                format!(
                    "Sandbox images here: {}. Missing: {}.",
                    here.join(", "),
                    missing.join(", ")
                ),
                fix,
            )
        }
    }

    /// The token's state, and what the API says the runner is when it takes it.
    async fn token(
        &self,
        data_dir: &Path,
        api: Option<&str>,
        api_up: bool,
    ) -> (Check, Option<Identity>) {
        match self.token_check(data_dir, api, api_up).await {
            Ok((check, identity)) => (check, identity),
            Err(check) => (check, None),
        }
    }

    async fn token_check(
        &self,
        data_dir: &Path,
        api: Option<&str>,
        api_up: bool,
    ) -> Result<(Check, Option<Identity>), Check> {
        let path = data_dir.join(layout::TOKEN_FILE);
        let login = "Sign it in with `sudo otterflo-runner login`.";
        if !self.machine.exists(&path) {
            if self.settings.get("OTTERFLO_RUNNER_TOKEN").is_some() {
                let check = Check::ok("The runner's token comes from OTTERFLO_RUNNER_TOKEN.");
                return Ok((check, None));
            }
            return Err(Check::fail(
                format!(
                    "This runner isn't signed in: there is no token at {}.",
                    path.display()
                ),
                login,
            ));
        }
        if let Some((mode, owner)) = self.machine.stat(&path) {
            if mode & 0o077 != 0 {
                return Err(Check::fail(
                    format!(
                        "{} can be read by other users (mode {mode:04o}).",
                        path.display()
                    ),
                    format!("`sudo chmod 600 {}`", path.display()),
                ));
            }
            if let Some(runner) = self.runner_uid()
                && owner != runner
            {
                return Err(Check::fail(
                    format!(
                        "{} doesn't belong to {}, so the service can't read it.",
                        path.display(),
                        layout::RUNNER_USER
                    ),
                    format!("`sudo chown {}: {}`", layout::RUNNER_USER, path.display()),
                ));
            }
        }
        let token = match self.machine.read(&path) {
            Some(text) if layout::is_runner_token(text.trim()) => text.trim().to_string(),
            Some(_) => {
                return Err(Check::fail(
                    format!("{} doesn't hold a runner token.", path.display()),
                    login,
                ));
            }
            None => {
                return Err(Check::skip(format!(
                    "The token wasn't checked: {} can't be read by this user. Run with sudo.",
                    path.display()
                )));
            }
        };
        let (Some(api), true) = (api, api_up) else {
            return Err(Check::skip(
                "The token is here; the API wasn't asked about it, since it can't be reached.",
            ));
        };
        match check_token(&self.client, api, &token).await {
            Ok(identity) => Ok((
                Check::ok(format!(
                    "The API takes this runner's token: {}.",
                    identity.describe()
                )),
                Some(identity),
            )),
            Err(TokenCheck::Refused) => Err(Check::fail(
                "The API turned this runner's token down: the runner was removed in Settings › Runners, or signed in again elsewhere.",
                "Sign it in again with `sudo otterflo-runner login --force`.",
            )),
            Err(TokenCheck::Unreachable(error)) => {
                Err(Check::skip(format!("The token wasn't checked: {error}")))
            }
        }
    }

    fn service(&self) -> Check {
        let active = |unit: &str| {
            self.machine
                .output("systemctl", &["is-active", unit])
                .is_some_and(|out| out.trim() == "active")
        };
        if !self.on_path("systemctl") {
            return Check::skip("Not installed as a service: this machine has no systemd.");
        }
        match (active(layout::SERVICE), active(layout::UPDATE_TIMER)) {
            (true, true) => Check::ok("The service is running, and its daily update check is on."),
            (true, false) => Check::warn(
                format!(
                    "The service is running, but {} isn't, so it won't update itself.",
                    layout::UPDATE_TIMER
                ),
                format!("`sudo systemctl enable --now {}`", layout::UPDATE_TIMER),
            ),
            (false, _) => Check::fail(
                format!("{} isn't running.", layout::SERVICE),
                format!(
                    "`sudo systemctl enable --now {}`, and `journalctl -u {} -n 50` says why it stopped.",
                    layout::SERVICE,
                    layout::SERVICE
                ),
            ),
        }
    }

    async fn updates(&self, api: &str) -> Check {
        match release::fetch(&self.client, api).await {
            Ok(latest) if release::newer(&latest.version, VERSION) => Check::warn(
                format!(
                    "otterflo-runner {} is out; this is {VERSION}.",
                    latest.version
                ),
                "`sudo otterflo-runner update`",
            ),
            Ok(_) => Check::ok(format!("This is the latest runner, {VERSION}.")),
            Err(error) => Check::skip(format!("Updates weren't checked: {error}")),
        }
    }
}

/// A connection error without reqwest's layers: "connection refused", "dns error: …".
fn plain_error(error: &reqwest::Error) -> String {
    let mut source: Option<&dyn std::error::Error> = Some(error);
    let mut last = error.to_string();
    while let Some(inner) = source {
        last = inner.to_string();
        source = inner.source();
    }
    if error.is_timeout() {
        "no answer within 10 seconds".into()
    } else {
        last
    }
}

/// Prints the checks, and says how many problems there are. Returns whether any check failed.
pub fn print(identity: &Identity, checks: &[Check], out: &mut dyn Write) -> bool {
    let who = if identity.name.is_some() {
        identity.describe()
    } else {
        "not signed in".into()
    };
    let _ = writeln!(out, "otterflo-runner {VERSION} · {who}\n");
    for check in checks {
        let label = match check.status {
            Status::Ok => "ok  ",
            Status::Warn => "warn",
            Status::Fail => "FAIL",
            Status::Skip => "skip",
        };
        let _ = writeln!(out, "  {label}  {}", check.says);
        if let Some(fix) = &check.fix {
            let _ = writeln!(out, "        Fix: {fix}");
        }
    }
    let failed = checks.iter().filter(|c| c.status == Status::Fail).count();
    let warned = checks.iter().filter(|c| c.status == Status::Warn).count();
    let plural =
        |n: usize, one: &str, many: &str| format!("{n} {}", if n == 1 { one } else { many });
    let summary = match (failed, warned) {
        (0, 0) => "Everything this runner needs is here.".to_string(),
        (0, w) => format!("No problems; {}.", plural(w, "warning", "warnings")),
        (f, 0) => format!("{} to fix.", plural(f, "problem", "problems")),
        (f, w) => format!(
            "{} to fix, and {}.",
            plural(f, "problem", "problems"),
            plural(w, "warning", "warnings")
        ),
    };
    let _ = writeln!(out, "\n{summary}");
    failed > 0
}

#[cfg(test)]
mod tests {
    use super::super::release::tests::{sha256, sign};
    use super::super::testing::{FakeApi, token};
    use super::*;
    use std::collections::{HashMap, HashSet};
    use std::sync::Mutex;

    const RUNNER_UID: u32 = 998;

    /// A server as the install script leaves it, which each test then breaks.
    struct FakeMachine {
        docker: Mutex<Result<DockerFacts, DockerDown>>,
        images: Mutex<HashSet<String>>,
        files: Mutex<HashMap<PathBuf, (String, u32, u32)>>,
        free_mb: Mutex<u64>,
        outputs: Mutex<HashMap<String, String>>,
    }

    impl FakeMachine {
        fn server(data_dir: &Path) -> Arc<FakeMachine> {
            let mut files = HashMap::new();
            let mut file = |path: &str, text: &str, mode: u32, uid: u32| {
                files.insert(PathBuf::from(path), (text.to_string(), mode, uid));
            };
            file("/dev/fuse", "", 0o666, 0);
            file("/usr/bin/fusermount3", "", 0o4755, 0);
            file("/usr/bin/otterflo-fuse", "", 0o755, 0);
            file("/usr/bin/systemctl", "", 0o755, 0);
            file("/etc/fuse.conf", "# comment\nuser_allow_other\n", 0o644, 0);
            file(
                "/etc/passwd",
                &format!(
                    "root:x:0:0::/root:/bin/sh\notterflo-runner:x:{RUNNER_UID}:{RUNNER_UID}::/var/lib/otterflo-runner:/usr/sbin/nologin\notterflo-view:x:997:997::/:/usr/sbin/nologin\n"
                ),
                0o644,
                0,
            );
            file("/etc/group", "docker:x:999:otterflo-runner\n", 0o644, 0);
            file("/usr/local/bin/gvisor-bin", "", 0o755, 0);
            let token_path = data_dir.join("token");
            files.insert(token_path, (format!("{}\n", token()), 0o600, RUNNER_UID));
            files.insert(data_dir.to_path_buf(), (String::new(), 0o700, RUNNER_UID));
            let images = crate::runner::default_images().into_values().collect();
            Arc::new(FakeMachine {
                docker: Mutex::new(Ok(DockerFacts {
                    version: "26.1.5+dfsg1".into(),
                    runtimes: BTreeMap::from([
                        ("runc".into(), Some("runc".into())),
                        ("runsc".into(), Some("/usr/local/bin/runsc".into())),
                    ]),
                    root_dir: Some("/var/lib/docker".into()),
                })),
                images: Mutex::new(images),
                files: Mutex::new(files),
                free_mb: Mutex::new(50 * 1024),
                outputs: Mutex::new(HashMap::from([
                    (
                        "/usr/local/bin/runsc --version".into(),
                        "runsc version release-20261116.0\nspec: 1.2.1\n".into(),
                    ),
                    (
                        "systemctl is-active otterflo-runner.service".into(),
                        "active\n".into(),
                    ),
                    (
                        "systemctl is-active otterflo-runner-update.timer".into(),
                        "active\n".into(),
                    ),
                    (
                        "systemctl is-active otterflo-view-helper.service".into(),
                        "active\n".into(),
                    ),
                ])),
            })
        }

        fn remove(&self, path: &str) {
            self.files.lock().unwrap().remove(Path::new(path));
        }

        fn put(&self, path: &Path, text: &str, mode: u32, uid: u32) {
            self.files
                .lock()
                .unwrap()
                .insert(path.to_path_buf(), (text.into(), mode, uid));
        }
    }

    #[async_trait]
    impl Machine for FakeMachine {
        async fn docker(&self) -> Result<DockerFacts, DockerDown> {
            self.docker.lock().unwrap().clone()
        }
        async fn has_image(&self, image: &str) -> Result<bool, String> {
            Ok(self.images.lock().unwrap().contains(image))
        }
        fn exists(&self, path: &Path) -> bool {
            let files = self.files.lock().unwrap();
            files.contains_key(path) || files.keys().any(|known| known.starts_with(path))
        }
        fn stat(&self, path: &Path) -> Option<(u32, u32)> {
            self.files
                .lock()
                .unwrap()
                .get(path)
                .map(|(_, mode, uid)| (*mode, *uid))
        }
        fn read(&self, path: &Path) -> Option<String> {
            self.files
                .lock()
                .unwrap()
                .get(path)
                .map(|(text, _, _)| text.clone())
        }
        fn free_mb(&self, _path: &Path) -> Option<u64> {
            Some(*self.free_mb.lock().unwrap())
        }
        fn output(&self, program: &str, args: &[&str]) -> Option<String> {
            let line = std::iter::once(program)
                .chain(args.iter().copied())
                .collect::<Vec<_>>()
                .join(" ");
            self.outputs.lock().unwrap().get(&line).cloned()
        }
    }

    struct Setup {
        api: FakeApi,
        machine: Arc<FakeMachine>,
        doctor: Doctor,
        dir: PathBuf,
    }

    /// A team server on gVisor, signed in, with every check passing.
    async fn setup(name: &str, kind: &str, vars: &[(&str, &str)]) -> Setup {
        let api = FakeApi::start().await;
        let dir =
            std::env::temp_dir().join(format!("otterflo-doctor-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        layout::data_folder(&dir).unwrap();
        let identity = Identity {
            api_url: Some(api.url.clone()),
            name: Some("acme-build".into()),
            kind: Some(kind.into()),
            workspace_name: Some("Acme".into()),
            ..Identity::default()
        };
        layout::write_private(
            &dir.join(layout::IDENTITY_FILE),
            &serde_json::to_vec(&identity).unwrap(),
        )
        .unwrap();
        let mut settings: HashMap<String, String> = HashMap::from([
            ("RUNNER_DATA_DIR".into(), dir.to_string_lossy().into_owned()),
            ("SANDBOX_RUNTIME".into(), "runsc".into()),
            ("PATH".into(), "/usr/bin".into()),
        ]);
        for (key, value) in vars {
            settings.insert(key.to_string(), value.to_string());
        }
        api.set_kind(kind);
        let machine = FakeMachine::server(&dir);
        let doctor = Doctor {
            settings: Settings::from_vars(settings),
            machine: machine.clone(),
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(5))
                .build()
                .unwrap(),
            agent_hosts: vec![format!("{}/health", api.url)],
        };
        let mut release = super::super::release::Release {
            version: VERSION.into(),
            assets: vec![super::super::release::Asset {
                arch: "x86_64".into(),
                url: format!("{}/assets/x", api.url),
                sha256: sha256(b"x"),
            }],
            signature: None,
        };
        sign(&mut release);
        api.set_release(Some(serde_json::json!({ "version": release.version, "assets": [{ "arch": "x86_64", "url": release.assets[0].url, "sha256": release.assets[0].sha256 }], "signature": release.signature })));
        Setup {
            api,
            machine,
            doctor,
            dir,
        }
    }

    fn find<'a>(checks: &'a [Check], says: &str) -> &'a Check {
        checks
            .iter()
            .find(|check| check.says.contains(says))
            .unwrap_or_else(|| panic!("no check says {says:?}: {checks:#?}"))
    }

    #[tokio::test]
    async fn a_server_set_up_right_passes_every_check() {
        let at = setup("right", "workspace", &[]).await;
        let (identity, checks) = at.doctor.run().await;
        assert!(checks.iter().all(|c| c.status == Status::Ok), "{checks:#?}");
        let mut out = Vec::new();
        assert!(!print(&identity, &checks, &mut out));
        let out = String::from_utf8(out).unwrap();
        for says in [
            "acme-build, a team server in Acme",
            "Docker Engine 26.1.5+dfsg1 answers. otterflo-runner is in the docker group, which is root on this host.",
            "Sandboxes run under gVisor (runsc version release-20261116.0).",
            "The workspace view can mount here",
            "The API at http://127.0.0.1",
            "50.0 GB free for the data folder",
            "Sandbox images here: claude-code, opencode, otterflo.",
            "The API takes this runner's token: acme-build, a team server in Acme.",
            "The service is running, and its daily update check is on.",
            "This is the latest runner",
            "Everything this runner needs is here.",
        ] {
            assert!(out.contains(says), "{says:?} in\n{out}");
        }
        assert!(!out.contains(&token()), "never prints the token");
        assert!(
            !out.contains("Claude Code's own hosts"),
            "a team server doesn't check them"
        );
        // It asks /v1/runner/me (read only, never the work poll), and what the API says the
        // runner is wins over what login saved.
        assert_eq!(at.api.me_calls(), 1);
        at.api.set_kind("server");
        let (identity, checks) = at.doctor.run().await;
        assert_eq!(identity.describe(), "acme-build, your server in Acme");
        assert_eq!(
            find(&checks, "Claude Code's own hosts answer").status,
            Status::Ok
        );
        find(
            &checks,
            "The API takes this runner's token: acme-build, your server in Acme.",
        );
        std::fs::remove_dir_all(&at.dir).unwrap();
    }

    #[tokio::test]
    async fn says_what_is_wrong_with_docker_and_how_to_fix_it() {
        let at = setup("docker", "workspace", &[]).await;
        *at.machine.docker.lock().unwrap() = Err(DockerDown::Permission(
            "permission denied at unix:///var/run/docker.sock".into(),
        ));
        let (_, checks) = at.doctor.run().await;
        let check = find(&checks, "can't use Docker");
        assert_eq!(check.status, Status::Fail);
        assert!(
            check
                .fix
                .as_ref()
                .unwrap()
                .contains("usermod -aG docker otterflo-runner")
        );
        assert_eq!(find(&checks, "gVisor wasn't checked").status, Status::Skip);
        assert_eq!(find(&checks, "images weren't checked").status, Status::Skip);

        *at.machine.docker.lock().unwrap() = Err(DockerDown::NotRunning(
            "unix:///var/run/docker.sock: connection refused".into(),
        ));
        let (_, checks) = at.doctor.run().await;
        assert!(
            find(&checks, "Docker isn't answering")
                .fix
                .as_ref()
                .unwrap()
                .contains("systemctl start docker")
        );

        *at.machine.docker.lock().unwrap() = Ok(DockerFacts {
            version: "23.0.6".into(),
            ..DockerFacts::default()
        });
        let (_, checks) = at.doctor.run().await;
        assert_eq!(
            find(&checks, "Docker Engine 23.0.6 is older than 24").status,
            Status::Fail
        );
        assert_eq!(
            find(&checks, "Docker has no runsc runtime").status,
            Status::Fail
        );

        *at.machine.docker.lock().unwrap() = Ok(DockerFacts {
            version: "27.3.1".into(),
            ..DockerFacts::default()
        });
        at.machine
            .put(Path::new("/etc/group"), "docker:x:999:\n", 0o644, 0);
        let (_, checks) = at.doctor.run().await;
        let check = find(&checks, "isn't in the docker group");
        assert_eq!(check.status, Status::Fail);
        std::fs::remove_dir_all(&at.dir).unwrap();
    }

    #[tokio::test]
    async fn checks_the_runtime_for_each_kind_of_server() {
        let at = setup("runtime", "workspace", &[("SANDBOX_RUNTIME", "runc")]).await;
        let (_, checks) = at.doctor.run().await;
        assert_eq!(
            find(&checks, "gVisor is the default on team servers").status,
            Status::Warn
        );
        let at = setup("runtime-personal", "server", &[("SANDBOX_RUNTIME", "runc")]).await;
        let (_, checks) = at.doctor.run().await;
        assert_eq!(
            find(
                &checks,
                "Commands Claude Code runs here can read its sign-in"
            )
            .status,
            Status::Warn
        );
        // A personal server checks Claude Code's hosts too (here, the fake API).
        assert_eq!(
            find(&checks, "Claude Code's own hosts answer").status,
            Status::Ok
        );
        let at = setup("runtime-gvisor", "workspace", &[]).await;
        at.machine.remove("/usr/local/bin/gvisor-bin");
        let (_, checks) = at.doctor.run().await;
        assert_eq!(
            find(&checks, "has no gvisor-bin folder").status,
            Status::Fail
        );
        at.machine
            .outputs
            .lock()
            .unwrap()
            .remove("/usr/local/bin/runsc --version");
        let (_, checks) = at.doctor.run().await;
        assert_eq!(
            find(&checks, "runsc runtime (/usr/local/bin/runsc) doesn't run").status,
            Status::Fail
        );
        let at = setup("runtime-bad", "workspace", &[("SANDBOX_RUNTIME", "kata")]).await;
        let (_, checks) = at.doctor.run().await;
        assert_eq!(
            find(&checks, "SANDBOX_RUNTIME is kata").status,
            Status::Fail
        );
    }

    #[tokio::test]
    async fn says_what_the_workspace_view_is_missing() {
        let at = setup("view", "workspace", &[]).await;
        at.machine.remove("/dev/fuse");
        at.machine
            .put(Path::new("/etc/fuse.conf"), "#user_allow_other\n", 0o644, 0);
        let (_, checks) = at.doctor.run().await;
        let check = find(
            &checks,
            "Missing for the workspace view: /dev/fuse, user_allow_other in /etc/fuse.conf.",
        );
        assert_eq!(check.status, Status::Warn);
        assert!(check.says.contains("copy their files in and out instead"));
        let at = setup("view-fuse", "workspace", &[("WORKSPACE_VIEW", "fuse")]).await;
        at.machine.remove("/usr/bin/fusermount3");
        let (_, checks) = at.doctor.run().await;
        assert_eq!(
            find(&checks, "WORKSPACE_VIEW=fuse can't work here").status,
            Status::Fail
        );
        let at = setup("view-copy", "workspace", &[("WORKSPACE_VIEW", "copy")]).await;
        at.machine.remove("/dev/fuse");
        let (_, checks) = at.doctor.run().await;
        assert_eq!(find(&checks, "WORKSPACE_VIEW=copy").status, Status::Ok);
    }

    #[tokio::test]
    async fn says_what_is_wrong_with_the_token() {
        let at = setup("token", "workspace", &[]).await;
        let token_path = at.dir.join("token");
        at.machine.put(&token_path, &token(), 0o644, RUNNER_UID);
        let (_, checks) = at.doctor.run().await;
        assert_eq!(
            find(&checks, "can be read by other users (mode 0644)")
                .fix
                .as_deref(),
            Some(format!("`sudo chmod 600 {}`", token_path.display()).as_str())
        );
        at.machine.put(&token_path, &token(), 0o600, 0);
        let (_, checks) = at.doctor.run().await;
        assert!(
            find(&checks, "doesn't belong to otterflo-runner")
                .fix
                .as_ref()
                .unwrap()
                .contains("sudo chown otterflo-runner:")
        );
        at.machine.put(
            &token_path,
            &format!("ofrn_{}", "z".repeat(43)),
            0o600,
            RUNNER_UID,
        );
        let (_, checks) = at.doctor.run().await;
        let check = find(&checks, "turned this runner's token down");
        assert_eq!(check.status, Status::Fail);
        assert!(check.fix.as_ref().unwrap().contains("login --force"));
        at.machine.remove(token_path.to_str().unwrap());
        let (_, checks) = at.doctor.run().await;
        assert_eq!(
            find(&checks, "isn't signed in").fix.as_deref(),
            Some("Sign it in with `sudo otterflo-runner login`.")
        );
        std::fs::remove_dir_all(&at.dir).unwrap();
    }

    #[tokio::test]
    async fn says_when_the_api_is_out_of_reach_and_skips_what_needs_it() {
        let at = setup(
            "network",
            "workspace",
            &[("OTTERFLO_API_URL", "http://127.0.0.1:9")],
        )
        .await;
        let (_, checks) = at.doctor.run().await;
        let check = find(&checks, "The API at http://127.0.0.1:9 can't be reached");
        assert_eq!(check.status, Status::Fail);
        assert!(
            check
                .fix
                .as_ref()
                .unwrap()
                .contains("outbound HTTPS (port 443) to 127.0.0.1")
        );
        assert_eq!(
            find(&checks, "the API wasn't asked about it").status,
            Status::Skip
        );
        assert!(!checks.iter().any(|c| c.says.contains("latest runner")));
        let at = setup("health", "workspace", &[]).await;
        at.api.set_health(503);
        let (_, checks) = at.doctor.run().await;
        assert_eq!(
            find(&checks, "its health check says 503").status,
            Status::Warn
        );
        std::fs::remove_dir_all(&at.dir).unwrap();
    }

    #[tokio::test]
    async fn warns_of_low_disk_missing_images_a_stopped_service_and_a_newer_release() {
        let at = setup("rest", "workspace", &[]).await;
        *at.machine.free_mb.lock().unwrap() = 1024;
        at.machine
            .images
            .lock()
            .unwrap()
            .retain(|image| image.contains("otterflo-agent"));
        at.machine
            .outputs
            .lock()
            .unwrap()
            .remove("systemctl is-active otterflo-runner.service");
        at.api.set_release(Some(
            serde_json::json!({ "version": "99.0.0", "assets": [] }),
        ));
        let (identity, checks) = at.doctor.run().await;
        assert_eq!(
            find(&checks, "1.0 GB free for the data folder").status,
            Status::Fail
        );
        let check = find(&checks, "Missing: claude-code");
        assert_eq!(check.status, Status::Warn);
        assert!(
            check.says.contains("Sandbox images here: otterflo."),
            "{}",
            check.says
        );
        assert_eq!(
            find(&checks, "otterflo-runner.service isn't running.").status,
            Status::Fail
        );
        assert_eq!(
            find(&checks, "otterflo-runner 99.0.0 is out")
                .fix
                .as_deref(),
            Some("`sudo otterflo-runner update`")
        );
        let mut out = Vec::new();
        assert!(print(&identity, &checks, &mut out));
        assert!(
            String::from_utf8(out)
                .unwrap()
                .contains("2 problems to fix, and 2 warnings.")
        );
        at.machine.images.lock().unwrap().clear();
        let (_, checks) = at.doctor.run().await;
        assert_eq!(
            find(&checks, "No sandbox image is here").status,
            Status::Fail
        );
        std::fs::remove_dir_all(&at.dir).unwrap();
    }

    #[test]
    fn reads_users_and_groups() {
        let passwd = "root:x:0:0::/root:/bin/sh\notterflo-runner:x:998:998::/var/lib/otterflo-runner:/usr/sbin/nologin\n";
        assert_eq!(uid_in(passwd, "otterflo-runner"), Some(998));
        assert_eq!(uid_in(passwd, "otterflo"), None);
        assert!(in_group(
            "docker:x:999:alex,otterflo-runner\n",
            "docker",
            "otterflo-runner"
        ));
        assert!(!in_group(
            "docker:x:999:alex\nwheel:x:10:otterflo-runner\n",
            "docker",
            "otterflo-runner"
        ));
        assert_eq!(docker_major("26.1.5+dfsg1"), Some(26));
        assert_eq!(docker_major("24"), Some(24));
        assert_eq!(docker_major("dev"), None);
    }
}
