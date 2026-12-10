//! Dependency caches (contracts/agent-runs.md, "Dependency caches"): a task run's repo checkout
//! starts with its dependencies installed (`node_modules`, `target/`, `.venv` and so on) instead
//! of installing them in every run.
//!
//! - **Plans.** As a task run with repos starts, `open` reads each repo's lockfiles and setup file
//!   from the runner's mirror (no sandbox needed) and works out its cache's key.
//! - **Caches.** A cache per key, built in the background by `DepCaches::queue`: a Docker volume
//!   that runs copy from, or an E2B snapshot template that runs start from.
//! - **Runs.** `create` makes the run's sandbox from the cache (E2B) or with it mounted (Docker),
//!   and `prepare`, after the checkout, restores it, checks the lockfiles and installs what the
//!   cache doesn't have. It never fails a run: every outcome is one step in the run's events.
//!
//! The plans of a run are registered here by run id (`DepCaches::open_run`), as the checkouts are
//! in `git_worktree`, so the sandbox code finds them without carrying them in its structs.

use crate::git_mirror::{Mirrors, git, redact};
use crate::git_worktree::Checkout;
use crate::harness::{Callbacks, HarnessEvent, StepStatus};
use crate::protocol::RunContext;
use crate::rules::{Rule, ToolRef, rule_for};
use crate::sandbox::{
    CreateOptions, ErrorCode, ExecOptions, ExecResult, Sandbox, SandboxError, SandboxFile,
    SandboxNetwork, SandboxProvider, VolumeMount, command,
};
use crate::workspace::sha256;
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio_util::sync::CancellationToken;
use tokio_util::task::TaskTracker;

/// Cache id → record (JSON). Only runners read it.
pub const CACHES_KEY: &str = "otterflo:runner:dep-caches";
/// A build's lock, one key per cache id.
pub const BUILD_LOCK_PREFIX: &str = "otterflo:runner:dep-cache-build:";
/// Caches' names: Docker volumes and E2B snapshot templates.
pub const NAME_PREFIX: &str = "otterflo-deps-";
/// Label on a cache's Docker volume: its id. Never `dev.otterflo.sandbox`.
pub const DEPS_LABEL: &str = "dev.otterflo.deps";
/// Label on a build's sandbox: the cache it builds.
pub const BUILD_LABEL: &str = "dev.otterflo.deps.build";
/// Where a run's sandbox mounts its caches' volumes on Docker, read only: `<this>/<n>`.
pub const DEPS_MOUNT: &str = "/opt/otterflo/deps";
/// The step's tool in the run's events.
pub const STEP_TOOL: &str = "install_dependencies";
pub const STEP_SERVER: &str = "runner";
/// In a Docker cache's volume: the manifest and the home's dependency paths.
const META_DIR: &str = ".otterflo-deps";
/// A build's copy of the repo, before it is unpacked.
const SOURCE_TAR: &str = "/tmp/otterflo-deps-source.tar";
/// Where an E2B build sets kept paths aside, and the home's entries before the install.
const E2B_STAGE: &str = "/tmp/otterflo-deps-stage";
const HOME_BEFORE: &str = "/tmp/otterflo-deps-home-before";

/// Lockfiles: at most this many in a repo, and this many folders deep.
pub const MAX_LOCKFILES: usize = 32;
pub const MAX_DEPTH: usize = 5;
/// Folders whose lockfiles don't count (vendored or installed code).
const SKIPPED_FOLDERS: [&str; 5] = ["node_modules", "vendor", "target", ".venv", ".git"];
/// A lockfile or key file larger than this is hashed as missing.
const MAX_LOCKFILE_BYTES: u64 = 64 * 1024 * 1024;
/// The setup file's largest size, and its line limits.
const MAX_SETUP_BYTES: usize = 64 * 1024;
const MAX_RUN_LINES: usize = 16;
const MAX_CACHE_LINES: usize = 32;
const MAX_KEY_LINES: usize = 16;
/// The largest repo a build copies in: what a checkout takes whole (`git_mirror::SPARSE_BYTES`).
const MAX_SOURCE_BYTES: u64 = crate::git_mirror::SPARSE_BYTES;
/// A failed install's reason, at most this long.
const MAX_REASON_CHARS: usize = 300;
/// How often a Docker build's volume is measured while it installs.
const WATCH_EVERY: Duration = Duration::from_secs(5);

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn millis(duration: Duration) -> i64 {
    duration.as_millis().min(i64::MAX as u128) as i64
}

/// "1.4 s", "350 ms".
fn seconds(duration: Duration) -> String {
    if duration < Duration::from_secs(1) {
        format!("{} ms", duration.as_millis())
    } else {
        format!("{:.1} s", duration.as_secs_f64())
    }
}

/// "1 hour", "15 minutes": how long until a failed build is tried again.
fn plain_duration(duration: Duration) -> String {
    let minutes = duration.as_secs().div_ceil(60);
    match minutes {
        0..=1 => "a minute".into(),
        2..=59 => format!("{minutes} minutes"),
        60..=119 => "an hour".into(),
        _ => format!("{} hours", minutes.div_ceil(60)),
    }
}

/// A reason as a sentence: "the run was stopped" → "The run was stopped". One that starts with a
/// command ("npm ci failed") keeps the command as it is.
fn sentence(reason: &str) -> String {
    match reason.strip_prefix("the ") {
        Some(rest) => format!("The {rest}"),
        None => reason.to_string(),
    }
}

/// A value inside single quotes for `sh`.
fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

// --- Lockfiles and installs --------------------------------------------------------------------

/// What installs a folder's dependencies.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Ecosystem {
    Pnpm,
    Yarn,
    Bun,
    Npm,
    Cargo,
    Uv,
    Poetry,
    Pip,
    Go,
    Bundler,
}

/// The ecosystem a lockfile's name belongs to.
pub fn lockfile_kind(name: &str) -> Option<Ecosystem> {
    match name {
        "pnpm-lock.yaml" => Some(Ecosystem::Pnpm),
        "yarn.lock" => Some(Ecosystem::Yarn),
        "bun.lock" | "bun.lockb" => Some(Ecosystem::Bun),
        "package-lock.json" => Some(Ecosystem::Npm),
        "Cargo.lock" => Some(Ecosystem::Cargo),
        "uv.lock" => Some(Ecosystem::Uv),
        "poetry.lock" => Some(Ecosystem::Poetry),
        "go.sum" => Some(Ecosystem::Go),
        "Gemfile.lock" => Some(Ecosystem::Bundler),
        _ if name.starts_with("requirements") && name.ends_with(".txt") => Some(Ecosystem::Pip),
        _ => None,
    }
}

/// `apps/web/package.json` → ("apps/web", "package.json"); a file at the root has folder "".
fn split_path(path: &str) -> (&str, &str) {
    match path.rsplit_once('/') {
        Some((folder, name)) => (folder, name),
        None => ("", path),
    }
}

fn join(folder: &str, path: &str) -> String {
    match (folder.is_empty(), path.is_empty()) {
        (true, _) => path.to_string(),
        (false, true) => folder.to_string(),
        (false, false) => format!("{folder}/{path}"),
    }
}

/// The lockfiles in a repo's file list (paths relative to its root), sorted: outside vendored
/// folders, at most `MAX_DEPTH` folders deep, at most `MAX_LOCKFILES`.
pub fn find_lockfiles(paths: &[String]) -> Vec<String> {
    let mut found: Vec<String> = paths
        .iter()
        .filter(|path| {
            let (folder, name) = split_path(path);
            let folders: Vec<&str> = if folder.is_empty() {
                Vec::new()
            } else {
                folder.split('/').collect()
            };
            lockfile_kind(name).is_some()
                && folders.len() <= MAX_DEPTH
                && !folders.iter().any(|f| SKIPPED_FOLDERS.contains(f))
        })
        .cloned()
        .collect();
    found.sort();
    found.dedup();
    found.truncate(MAX_LOCKFILES);
    found
}

/// One install: a shell command run in a folder of the repo.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Step {
    /// Relative to the repo's root; "" is the root.
    pub folder: String,
    /// Run with `sh -c`.
    pub command: String,
    /// For messages: "npm ci".
    pub label: String,
}

/// What the tree says about the installs, beside the lockfiles.
#[derive(Clone, Debug, Default)]
pub struct Hints {
    /// `packageManager` from each folder's `package.json`, such as `pnpm@9.12.0`.
    pub package_managers: HashMap<String, String>,
    /// Folders with a `.yarnrc.yml` (Yarn 2 and later).
    pub yarn_berry: HashSet<String>,
}

/// The detected installs and their dependency paths.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Detected {
    pub steps: Vec<Step>,
    /// Relative to the repo's root, or `~/` for the home. `<prefix>/**/<name>`: every folder of
    /// that name below the prefix, not inside another.
    pub keep: Vec<String>,
}

/// `pnpm@9.12.0+sha512.…` → `pnpm@9.12.0`, when it names `tool` and a plain version.
fn pinned(package_manager: Option<&String>, tool: &str) -> Option<String> {
    let value = package_manager?.split('+').next()?.trim();
    let version = value.strip_prefix(&format!("{tool}@"))?;
    let plain = !version.is_empty()
        && version.len() <= 64
        && version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-'));
    plain.then(|| format!("{tool}@{version}"))
}

/// `tool args`, or with npx at the version `packageManager` pins when the image has no `tool`.
fn with_fallback(tool: &str, args: &str, pin: Option<String>) -> String {
    match pin {
        Some(pin) => format!(
            "if command -v {tool} >/dev/null 2>&1; then {tool} {args}; else npx --yes {pin} {args}; fi"
        ),
        None => format!("{tool} {args}"),
    }
}

fn node_keep(folder: &str) -> String {
    join(folder, "**/node_modules")
}

/// The installs for a repo's lockfiles: one per folder and ecosystem (contracts/agent-runs.md,
/// "Installs").
pub fn detect(lockfiles: &[String], hints: &Hints) -> Detected {
    let mut by_folder: BTreeMap<String, BTreeMap<Ecosystem, Vec<String>>> = BTreeMap::new();
    for path in lockfiles {
        let (folder, name) = split_path(path);
        if let Some(kind) = lockfile_kind(name) {
            by_folder
                .entry(folder.to_string())
                .or_default()
                .entry(kind)
                .or_default()
                .push(name.to_string());
        }
    }
    let mut detected = Detected::default();
    let keep = |path: String, keep: &mut Vec<String>| {
        if !keep.contains(&path) {
            keep.push(path);
        }
    };
    for (folder, kinds) in &by_folder {
        let step = |command: String, label: &str| Step {
            folder: folder.clone(),
            command,
            label: label.to_string(),
        };
        let package_manager = hints.package_managers.get(folder);
        // One Node install per folder.
        let node = [
            Ecosystem::Pnpm,
            Ecosystem::Yarn,
            Ecosystem::Bun,
            Ecosystem::Npm,
        ]
        .into_iter()
        .find(|kind| kinds.contains_key(kind));
        match node {
            Some(Ecosystem::Pnpm) => {
                detected.steps.push(step(
                    with_fallback(
                        "pnpm",
                        "install --frozen-lockfile",
                        pinned(package_manager, "pnpm"),
                    ),
                    "pnpm install",
                ));
                keep(node_keep(folder), &mut detected.keep);
            }
            Some(Ecosystem::Yarn) => {
                let args = if hints.yarn_berry.contains(folder) {
                    "install --immutable"
                } else {
                    "install --frozen-lockfile"
                };
                detected.steps.push(step(
                    with_fallback("yarn", args, pinned(package_manager, "yarn")),
                    "yarn install",
                ));
                keep(node_keep(folder), &mut detected.keep);
                for path in [
                    ".yarn/cache",
                    ".yarn/unplugged",
                    ".pnp.cjs",
                    ".pnp.loader.mjs",
                ] {
                    keep(join(folder, path), &mut detected.keep);
                }
            }
            Some(Ecosystem::Bun) => {
                detected
                    .steps
                    .push(step("bun install --frozen-lockfile".into(), "bun install"));
                keep(node_keep(folder), &mut detected.keep);
            }
            Some(_) => {
                detected
                    .steps
                    .push(step("npm ci --no-audit --no-fund".into(), "npm ci"));
                keep(node_keep(folder), &mut detected.keep);
            }
            None => {}
        }
        if kinds.contains_key(&Ecosystem::Cargo) {
            detected.steps.push(step(
                "cargo fetch --locked && cargo build --locked".into(),
                "cargo build",
            ));
            keep(join(folder, "target"), &mut detected.keep);
            keep("~/.cargo/registry".into(), &mut detected.keep);
            keep("~/.cargo/git".into(), &mut detected.keep);
        }
        // One Python install per folder.
        if kinds.contains_key(&Ecosystem::Uv) {
            detected
                .steps
                .push(step("uv sync --frozen".into(), "uv sync"));
            keep(join(folder, ".venv"), &mut detected.keep);
        } else if kinds.contains_key(&Ecosystem::Poetry) {
            detected.steps.push(step(
                "POETRY_VIRTUALENVS_IN_PROJECT=true poetry install --no-root --no-interaction"
                    .into(),
                "poetry install",
            ));
            keep(join(folder, ".venv"), &mut detected.keep);
        } else if let Some(files) = kinds.get(&Ecosystem::Pip) {
            let requirements: Vec<String> = files
                .iter()
                .map(|file| format!("-r {}", shell_quote(file)))
                .collect();
            detected.steps.push(step(
                format!(
                    "python3 -m venv .venv && .venv/bin/pip install --disable-pip-version-check {}",
                    requirements.join(" ")
                ),
                "pip install",
            ));
            keep(join(folder, ".venv"), &mut detected.keep);
        }
        if kinds.contains_key(&Ecosystem::Go) {
            detected
                .steps
                .push(step("go mod download".into(), "go mod download"));
            keep("~/go/pkg/mod".into(), &mut detected.keep);
        }
        if kinds.contains_key(&Ecosystem::Bundler) {
            detected.steps.push(step(
                "bundle config set --local path vendor/bundle && bundle install".into(),
                "bundle install",
            ));
            keep(join(folder, "vendor/bundle"), &mut detected.keep);
            keep(join(folder, ".bundle"), &mut detected.keep);
        }
    }
    detected
}

// --- The setup file ----------------------------------------------------------------------------

/// Where a repo's own setup is read from.
pub const SETUP_FILE: &str = ".otterflo/setup";
pub const AGENTS_FILE: &str = "AGENTS.md";
/// The info string of the setup block in `AGENTS.md`.
pub const SETUP_BLOCK: &str = "otterflo-setup";

/// A repo's own setup (contracts/agent-runs.md, "The setup file").
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Setup {
    /// Where it was read from: `.otterflo/setup` or `AGENTS.md`.
    pub source: String,
    /// No cache and no install.
    pub off: bool,
    /// Commands from the repo's root, replacing the detected installs when there are any.
    pub run: Vec<String>,
    /// Dependency paths to keep beside the detected ones.
    pub cache: Vec<String>,
    /// Files whose content joins the key.
    pub key: Vec<String>,
    /// Lines left out, for the run's step.
    pub warnings: Vec<String>,
}

/// A path the setup file may name: relative, without `..`, spaces or quotes. `cache:` paths may
/// start with `~/`, have `*` in a name, and one `**/` before a last plain name.
pub fn valid_path(path: &str, globs: bool) -> bool {
    let (home, rest) = match path.strip_prefix("~/") {
        Some(rest) if globs => (true, rest),
        _ => (false, path),
    };
    if rest.is_empty() || path.len() > 256 || rest.starts_with('/') {
        return false;
    }
    let forbidden = |c: char| {
        c.is_whitespace()
            || c.is_control()
            || matches!(
                c,
                '"' | '\''
                    | '`'
                    | '$'
                    | '\\'
                    | ';'
                    | '&'
                    | '|'
                    | '<'
                    | '>'
                    | '('
                    | ')'
                    | '?'
                    | '['
                    | ']'
                    | '{'
                    | '}'
                    | '~'
                    | '#'
                    | '!'
            )
    };
    if rest.chars().any(forbidden) {
        return false;
    }
    let segments: Vec<&str> = rest.split('/').collect();
    let mut deep = None;
    for (i, segment) in segments.iter().enumerate() {
        if segment.is_empty() || *segment == "." || *segment == ".." {
            return false;
        }
        if *segment == "**" {
            if !globs || home || deep.is_some() {
                return false;
            }
            deep = Some(i);
        } else if segment.contains('*') && (!globs || segment.contains("**")) {
            return false;
        }
    }
    // `**` is followed by exactly one plain name.
    match deep {
        Some(i) => i + 2 == segments.len() && !segments[i + 1].contains('*'),
        None => true,
    }
}

/// Reads a setup file's lines.
pub fn parse_setup(text: &str, source: &str) -> Setup {
    let mut setup = Setup {
        source: source.to_string(),
        ..Default::default()
    };
    if text.len() > MAX_SETUP_BYTES {
        setup.warnings.push(format!(
            "{source} is larger than 64 KiB, so it was left out"
        ));
        return setup;
    }
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if line == "off" {
            setup.off = true;
            continue;
        }
        let Some((word, value)) = line.split_once(':') else {
            setup.warnings.push(line.chars().take(120).collect());
            continue;
        };
        let value = value.trim();
        let accepted = match word.trim() {
            "run" if !value.is_empty() && setup.run.len() < MAX_RUN_LINES => {
                setup.run.push(value.to_string());
                true
            }
            "cache" if valid_path(value, true) && setup.cache.len() < MAX_CACHE_LINES => {
                if !setup.cache.iter().any(|p| p == value) {
                    setup.cache.push(value.to_string());
                }
                true
            }
            "key" if valid_path(value, false) && setup.key.len() < MAX_KEY_LINES => {
                if !setup.key.iter().any(|p| p == value) {
                    setup.key.push(value.to_string());
                }
                true
            }
            _ => false,
        };
        if !accepted {
            setup.warnings.push(line.chars().take(120).collect());
        }
    }
    setup
}

/// The first fenced block with the info string `otterflo-setup` in a Markdown file.
pub fn setup_block(markdown: &str) -> Option<String> {
    let mut lines = markdown.lines();
    while let Some(line) = lines.next() {
        let trimmed = line.trim_start();
        let fence = if trimmed.starts_with("```") {
            "```"
        } else if trimmed.starts_with("~~~") {
            "~~~"
        } else {
            continue;
        };
        if trimmed.trim_start_matches(fence).trim() != SETUP_BLOCK {
            continue;
        }
        let mut block = Vec::new();
        for line in lines.by_ref() {
            if line.trim_start().starts_with(fence) {
                return Some(block.join("\n"));
            }
            block.push(line);
        }
        return Some(block.join("\n"));
    }
    None
}

// --- Keys and plans ----------------------------------------------------------------------------

/// A cache's key (contracts/agent-runs.md, "Key"). Its SHA-256 names the cache.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheKey {
    pub provider: String,
    pub workspace_id: String,
    pub repo: String,
    pub base_branch: String,
    /// The checkout's path in the sandbox, such as `/workspace/projects/acme/app`.
    pub dir: String,
    pub image: String,
    /// On E2B, the template's fingerprint (`e2b_templates::fingerprint`): a snapshot holds the
    /// template's whole disk. Empty on Docker, and left out of the key then.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub template: String,
    /// `egress`, `registries` (the registry proxy) or `none`: what the install could reach.
    pub network: String,
    /// The lockfiles' hash at the base branch's tip (`lock_hash`).
    pub lock_hash: String,
    pub steps: Vec<Step>,
    pub keep: Vec<String>,
}

impl CacheKey {
    /// 24 hex digits of the key's SHA-256.
    pub fn id(&self) -> String {
        let text = serde_json::to_string(self).unwrap_or_default();
        sha256(format!("otterflo dependency cache v1\n{text}").as_bytes())[..24].to_string()
    }
}

/// One hash for a set of files, by path: SHA-256 hex, or None for a file that isn't there.
pub fn lock_hash(files: &BTreeMap<String, Option<String>>) -> String {
    let mut text = String::new();
    for (path, hash) in files {
        text.push_str(path);
        text.push('\0');
        text.push_str(hash.as_deref().unwrap_or("-"));
        text.push('\n');
    }
    sha256(text.as_bytes())
}

/// The network a build gets for a run's network: the internet only when the run has it; the
/// package registries through the registry proxy when the run's sandbox has those (`registries`);
/// else nothing.
pub fn build_network(run: SandboxNetwork, registries: bool) -> SandboxNetwork {
    match run {
        SandboxNetwork::Egress => SandboxNetwork::Egress,
        SandboxNetwork::Internal if registries => SandboxNetwork::Internal,
        SandboxNetwork::Internal | SandboxNetwork::None => SandboxNetwork::None,
    }
}

fn network_name(network: SandboxNetwork) -> &'static str {
    match network {
        SandboxNetwork::Egress => "egress",
        SandboxNetwork::Internal => "registries",
        SandboxNetwork::None => "none",
    }
}

/// The repo's files a build copies in: its base branch's tip in the runner's mirror.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Source {
    pub mirror: PathBuf,
    /// The mirrors' root, git's home for its commands.
    pub home: PathBuf,
    pub commit: String,
    pub files: u64,
    pub bytes: u64,
}

/// One repo's dependencies for a run: its cache's key, how to install, and what to keep.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Plan {
    pub key: CacheKey,
    pub id: String,
    pub repo: String,
    /// The checkout's path in the sandbox.
    pub dir: String,
    /// The folder the sandbox's workdir is, which a Docker build's volume takes the place of.
    pub workdir: String,
    pub steps: Vec<Step>,
    pub keep: Vec<String>,
    /// Files hashed in the sandbox to tell whether the cache is fresh: the lockfiles at the base
    /// branch and at the run's branch, and the setup file's `key:` files.
    pub watch: Vec<String>,
    /// The base branch's hash of `watch`, which a cache built now holds.
    pub lock_hash: String,
    pub network: SandboxNetwork,
    pub source: Source,
    /// Lines of the setup file that were left out.
    pub warnings: Vec<String>,
    pub setup_source: Option<String>,
}

/// What `plan` needs to know about one checkout.
pub struct PlanInput<'a> {
    pub workspace_id: &'a str,
    pub repo: &'a str,
    pub base_branch: &'a str,
    /// The task's branch: its lockfiles are watched too, when it exists.
    pub branch: &'a str,
    /// The checkout's path in the sandbox, and the sandbox's workdir.
    pub dir: &'a str,
    pub workdir: &'a str,
    pub image: &'a str,
    /// The run's network; the build gets `build_network` of it.
    pub network: SandboxNetwork,
    /// The registry proxy is on: an `internal` run's build reaches the registries through it.
    pub registries: bool,
    pub mirror: &'a Path,
    pub home: &'a Path,
    /// `docker` or `e2b`.
    pub provider: &'a str,
}

async fn git_out(
    home: &Path,
    repo: &Path,
    args: &[&str],
    stdin: Option<&[u8]>,
) -> Result<Vec<u8>, String> {
    let out = git(home, repo, args, None, stdin).await?;
    if !out.ok() {
        let why = out.stderr.lines().last().unwrap_or("git failed").trim();
        return Err(format!(
            "git {} failed: {why}",
            args.first().copied().unwrap_or("")
        ));
    }
    Ok(out.stdout)
}

/// The commit a branch is at in the mirror, if it is there.
async fn tip(home: &Path, mirror: &Path, branch: &str) -> Option<String> {
    let name = format!("refs/heads/{branch}^{{commit}}");
    let out = git(
        home,
        mirror,
        &["rev-parse", "--verify", "--quiet", &name],
        None,
        None,
    )
    .await
    .ok()?;
    let sha = out.text();
    (out.ok() && sha.len() >= 40).then_some(sha)
}

/// The files at a commit, with their sizes (`git ls-tree -r -l`). Submodules are left out.
async fn tree(home: &Path, mirror: &Path, commit: &str) -> Result<Vec<(String, u64)>, String> {
    let out = git_out(
        home,
        mirror,
        &["ls-tree", "-r", "-z", "-l", "--full-tree", commit],
        None,
    )
    .await?;
    Ok(out
        .split(|byte| *byte == 0)
        .filter_map(|record| {
            let record = std::str::from_utf8(record).ok()?;
            let (meta, path) = record.split_once('\t')?;
            let mut fields = meta.split_whitespace();
            let (_, kind, _, size) = (fields.next(), fields.next(), fields.next(), fields.next());
            (kind == Some("blob")).then(|| {
                (
                    path.to_string(),
                    size.and_then(|s| s.parse().ok()).unwrap_or(0),
                )
            })
        })
        .collect())
}

/// The contents of files at a commit (`git cat-file --batch`), those that are there.
async fn read_blobs(
    home: &Path,
    mirror: &Path,
    commit: &str,
    paths: &[String],
) -> Result<HashMap<String, Vec<u8>>, String> {
    let paths: Vec<&String> = paths.iter().filter(|p| !p.contains('\n')).collect();
    if paths.is_empty() {
        return Ok(HashMap::new());
    }
    let stdin: String = paths.iter().map(|p| format!("{commit}:{p}\n")).collect();
    let out = git_out(
        home,
        mirror,
        &["cat-file", "--batch"],
        Some(stdin.as_bytes()),
    )
    .await?;
    let mut found = HashMap::new();
    let mut at = 0;
    for path in paths {
        let Some(end) = out[at..].iter().position(|b| *b == b'\n') else {
            break;
        };
        let header = String::from_utf8_lossy(&out[at..at + end]).to_string();
        at += end + 1;
        let fields: Vec<&str> = header.split_whitespace().collect();
        if fields.len() != 3 || fields[1] == "missing" {
            continue;
        }
        let size: usize = fields[2].parse().unwrap_or(0);
        if at + size > out.len() {
            break;
        }
        if fields[1] == "blob" {
            found.insert(path.clone(), out[at..at + size].to_vec());
        }
        at += size + 1;
    }
    Ok(found)
}

/// One repo's plan, from the runner's mirror: its lockfiles and setup at the base branch's tip,
/// its key, and the installs. None: nothing to install (no lockfiles and no setup), or the
/// setup file says `off`.
pub async fn plan(input: &PlanInput<'_>) -> Result<Option<Plan>, String> {
    let (home, mirror) = (input.home, input.mirror);
    let Some(commit) = tip(home, mirror, input.base_branch).await else {
        return Err(format!(
            "The branch {} isn't in the runner's mirror of {}.",
            input.base_branch, input.repo
        ));
    };
    let files = tree(home, mirror, &commit).await?;
    let names: Vec<String> = files.iter().map(|(path, _)| path.clone()).collect();
    let sizes: HashMap<&str, u64> = files.iter().map(|(p, s)| (p.as_str(), *s)).collect();
    let base_locks = find_lockfiles(&names);

    // The setup file, else the block in AGENTS.md.
    let mut wanted = vec![SETUP_FILE.to_string(), AGENTS_FILE.to_string()];
    let node_folders: BTreeSet<String> = base_locks
        .iter()
        .filter(|path| {
            matches!(
                lockfile_kind(split_path(path).1),
                Some(Ecosystem::Pnpm | Ecosystem::Yarn | Ecosystem::Npm | Ecosystem::Bun)
            )
        })
        .map(|path| split_path(path).0.to_string())
        .collect();
    wanted.extend(node_folders.iter().map(|f| join(f, "package.json")));
    let meta = read_blobs(home, mirror, &commit, &wanted).await?;
    let setup = match (meta.get(SETUP_FILE), meta.get(AGENTS_FILE)) {
        (Some(text), _) => Some(parse_setup(&String::from_utf8_lossy(text), SETUP_FILE)),
        (None, Some(agents)) => setup_block(&String::from_utf8_lossy(agents))
            .map(|block| parse_setup(&block, AGENTS_FILE)),
        _ => None,
    };
    if setup.as_ref().is_some_and(|s| s.off) {
        return Ok(None);
    }
    let mut hints = Hints::default();
    for folder in &node_folders {
        if let Some(manager) = meta
            .get(&join(folder, "package.json"))
            .and_then(|bytes| serde_json::from_slice::<Value>(bytes).ok())
            .and_then(|json| json["packageManager"].as_str().map(str::to_string))
        {
            hints.package_managers.insert(folder.clone(), manager);
        }
        if sizes.contains_key(join(folder, ".yarnrc.yml").as_str()) {
            hints.yarn_berry.insert(folder.clone());
        }
    }
    let detected = detect(&base_locks, &hints);
    let (mut steps, mut keep) = (detected.steps, detected.keep);
    if let Some(setup) = &setup {
        if !setup.run.is_empty() {
            steps = setup
                .run
                .iter()
                .map(|command| Step {
                    folder: String::new(),
                    command: command.clone(),
                    label: command.chars().take(60).collect(),
                })
                .collect();
        }
        for path in &setup.cache {
            if !keep.contains(path) {
                keep.push(path.clone());
            }
        }
    }
    if steps.is_empty() {
        return Ok(None);
    }

    // The files to watch: the base's lockfiles, the task branch's, and the key files.
    let mut watch: BTreeSet<String> = base_locks.iter().cloned().collect();
    if input.branch != input.base_branch
        && let Some(branch) = tip(home, mirror, input.branch).await
        && branch != commit
    {
        let theirs = tree(home, mirror, &branch).await?;
        let names: Vec<String> = theirs.into_iter().map(|(path, _)| path).collect();
        watch.extend(find_lockfiles(&names));
    }
    if let Some(setup) = &setup {
        watch.extend(setup.key.iter().cloned());
    }
    let readable: Vec<String> = watch
        .iter()
        .filter(|path| {
            sizes
                .get(path.as_str())
                .is_some_and(|size| *size <= MAX_LOCKFILE_BYTES)
        })
        .cloned()
        .collect();
    let contents = read_blobs(home, mirror, &commit, &readable).await?;
    let hashes: BTreeMap<String, Option<String>> = watch
        .iter()
        .map(|path| (path.clone(), contents.get(path).map(|bytes| sha256(bytes))))
        .collect();
    let lock = lock_hash(&hashes);
    let network = build_network(input.network, input.registries);
    let key = CacheKey {
        provider: input.provider.to_string(),
        workspace_id: input.workspace_id.to_string(),
        repo: input.repo.to_string(),
        base_branch: input.base_branch.to_string(),
        dir: input.dir.to_string(),
        image: input.image.to_string(),
        template: if input.provider == "e2b" {
            crate::e2b_templates::fingerprint(input.image).unwrap_or_default()
        } else {
            String::new()
        },
        network: network_name(network).to_string(),
        lock_hash: lock.clone(),
        steps: steps.clone(),
        keep: keep.clone(),
    };
    Ok(Some(Plan {
        id: key.id(),
        key,
        repo: input.repo.to_string(),
        dir: input.dir.to_string(),
        workdir: input.workdir.to_string(),
        steps,
        keep,
        watch: watch.into_iter().collect(),
        lock_hash: lock,
        network,
        source: Source {
            mirror: mirror.to_path_buf(),
            home: home.to_path_buf(),
            commit,
            files: files.len() as u64,
            bytes: files.iter().map(|(_, size)| size).sum(),
        },
        warnings: setup
            .as_ref()
            .map(|s| s.warnings.clone())
            .unwrap_or_default(),
        setup_source: setup.map(|s| s.source),
    }))
}

// --- Records -----------------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CacheState {
    Building,
    Ready,
    Failed,
}

/// A cache, as the runners keep it in `otterflo:runner:dep-caches`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheRecord {
    pub id: String,
    pub workspace_id: String,
    pub repo: String,
    pub base_branch: String,
    pub dir: String,
    pub image: String,
    pub network: String,
    pub provider: String,
    pub lock_hash: String,
    pub state: CacheState,
    /// `otterflo-deps-<id>`: the Docker volume, or the E2B snapshot's name.
    pub name: String,
    /// What a run starts from: the volume's name, or the E2B snapshot's id.
    #[serde(default)]
    pub artifact: Option<String>,
    /// The runner that built it.
    pub owner: String,
    /// The base branch's commit it was built from.
    #[serde(default)]
    pub commit: String,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default)]
    pub last_used_at: i64,
    #[serde(default)]
    pub size_bytes: Option<u64>,
    #[serde(default)]
    pub build_ms: Option<u64>,
    #[serde(default)]
    pub error: Option<String>,
}

impl CacheRecord {
    fn for_plan(plan: &Plan, owner: &str, now: i64) -> CacheRecord {
        CacheRecord {
            id: plan.id.clone(),
            workspace_id: plan.key.workspace_id.clone(),
            repo: plan.repo.clone(),
            base_branch: plan.key.base_branch.clone(),
            dir: plan.dir.clone(),
            image: plan.key.image.clone(),
            network: plan.key.network.clone(),
            provider: plan.key.provider.clone(),
            lock_hash: plan.lock_hash.clone(),
            state: CacheState::Building,
            name: format!("{NAME_PREFIX}{}", plan.id),
            artifact: None,
            owner: owner.to_string(),
            commit: plan.source.commit.clone(),
            created_at: now,
            updated_at: now,
            last_used_at: 0,
            size_bytes: None,
            build_ms: None,
            error: None,
        }
    }
}

#[async_trait]
pub trait CacheStore: Send + Sync {
    async fn get(&self, id: &str) -> anyhow::Result<Option<CacheRecord>>;
    async fn put(&self, record: &CacheRecord) -> anyhow::Result<()>;
    async fn remove(&self, id: &str) -> anyhow::Result<()>;
    async fn list(&self) -> anyhow::Result<Vec<CacheRecord>>;
    /// Takes a cache's build lock for `ttl`. False: another runner holds it.
    async fn lock(&self, id: &str, owner: &str, ttl: Duration) -> anyhow::Result<bool>;
    async fn unlock(&self, id: &str, owner: &str) -> anyhow::Result<()>;
}

pub struct RedisCacheStore {
    redis: redis::aio::ConnectionManager,
}

impl RedisCacheStore {
    pub fn new(redis: redis::aio::ConnectionManager) -> Self {
        Self { redis }
    }
}

/// Deletes a lock only while it holds the owner's name.
const UNLOCK_IF_OWNER: &str = r#"
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0
"#;

#[async_trait]
impl CacheStore for RedisCacheStore {
    async fn get(&self, id: &str) -> anyhow::Result<Option<CacheRecord>> {
        let mut redis = self.redis.clone();
        let value: Option<String> = redis::cmd("HGET")
            .arg(CACHES_KEY)
            .arg(id)
            .query_async(&mut redis)
            .await?;
        Ok(value.and_then(|value| serde_json::from_str(&value).ok()))
    }

    async fn put(&self, record: &CacheRecord) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        let _: i64 = redis::cmd("HSET")
            .arg(CACHES_KEY)
            .arg(&record.id)
            .arg(serde_json::to_string(record)?)
            .query_async(&mut redis)
            .await?;
        Ok(())
    }

    async fn remove(&self, id: &str) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        let _: i64 = redis::cmd("HDEL")
            .arg(CACHES_KEY)
            .arg(id)
            .query_async(&mut redis)
            .await?;
        Ok(())
    }

    async fn list(&self) -> anyhow::Result<Vec<CacheRecord>> {
        let mut redis = self.redis.clone();
        let all: HashMap<String, String> = redis::cmd("HGETALL")
            .arg(CACHES_KEY)
            .query_async(&mut redis)
            .await?;
        Ok(all
            .values()
            .filter_map(|value| serde_json::from_str(value).ok())
            .collect())
    }

    async fn lock(&self, id: &str, owner: &str, ttl: Duration) -> anyhow::Result<bool> {
        let mut redis = self.redis.clone();
        let set: Option<String> = redis::cmd("SET")
            .arg(format!("{BUILD_LOCK_PREFIX}{id}"))
            .arg(owner)
            .arg("NX")
            .arg("PX")
            .arg(millis(ttl).max(1))
            .query_async(&mut redis)
            .await?;
        Ok(set.is_some())
    }

    async fn unlock(&self, id: &str, owner: &str) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        let _: i64 = redis::cmd("EVAL")
            .arg(UNLOCK_IF_OWNER)
            .arg(1)
            .arg(format!("{BUILD_LOCK_PREFIX}{id}"))
            .arg(owner)
            .query_async(&mut redis)
            .await?;
        Ok(())
    }
}

/// Records in memory, for tests and a runner without Redis.
#[derive(Default)]
pub struct MemoryCacheStore {
    records: Mutex<HashMap<String, CacheRecord>>,
    locks: Mutex<HashMap<String, (String, Instant)>>,
}

#[async_trait]
impl CacheStore for MemoryCacheStore {
    async fn get(&self, id: &str) -> anyhow::Result<Option<CacheRecord>> {
        Ok(self.records.lock().unwrap().get(id).cloned())
    }

    async fn put(&self, record: &CacheRecord) -> anyhow::Result<()> {
        self.records
            .lock()
            .unwrap()
            .insert(record.id.clone(), record.clone());
        Ok(())
    }

    async fn remove(&self, id: &str) -> anyhow::Result<()> {
        self.records.lock().unwrap().remove(id);
        Ok(())
    }

    async fn list(&self) -> anyhow::Result<Vec<CacheRecord>> {
        Ok(self.records.lock().unwrap().values().cloned().collect())
    }

    async fn lock(&self, id: &str, owner: &str, ttl: Duration) -> anyhow::Result<bool> {
        let mut locks = self.locks.lock().unwrap();
        let free = locks
            .get(id)
            .is_none_or(|(_, until)| *until <= Instant::now());
        if free {
            locks.insert(id.to_string(), (owner.to_string(), Instant::now() + ttl));
        }
        Ok(free)
    }

    async fn unlock(&self, id: &str, owner: &str) -> anyhow::Result<()> {
        let mut locks = self.locks.lock().unwrap();
        if locks.get(id).is_some_and(|(held, _)| held == owner) {
            locks.remove(id);
        }
        Ok(())
    }
}

// --- Settings ----------------------------------------------------------------------------------

/// Where caches live: Docker volumes, or E2B snapshot templates.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CacheKind {
    Docker,
    E2b,
}

impl CacheKind {
    pub fn name(self) -> &'static str {
        match self {
            CacheKind::Docker => "docker",
            CacheKind::E2b => "e2b",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CacheSettings {
    /// `DEP_CACHE`: off means no caches, no builds and no installs at run start.
    pub enabled: bool,
    /// `DEP_CACHE_KEEP`: ready caches kept per workspace and repo.
    pub keep: usize,
    /// `DEP_CACHE_BUILDS`: builds at once on this runner.
    pub builds: usize,
    /// `DEP_CACHE_BUILD_TIMEOUT_SECONDS`.
    pub build_timeout: Duration,
    /// `DEP_CACHE_MAX_MB`, in bytes.
    pub max_bytes: u64,
    /// `DEP_CACHE_RETRY_SECONDS`.
    pub retry: Duration,
    /// `DEP_INSTALL_TIMEOUT_SECONDS`.
    pub install_timeout: Duration,
}

impl CacheSettings {
    pub fn defaults(kind: CacheKind) -> CacheSettings {
        CacheSettings {
            enabled: true,
            keep: 3,
            builds: 1,
            build_timeout: Duration::from_secs(900),
            max_bytes: match kind {
                CacheKind::Docker => 768,
                CacheKind::E2b => 4096,
            } * 1024
                * 1024,
            retry: Duration::from_secs(3600),
            install_timeout: Duration::from_secs(600),
        }
    }

    /// From the variables `var` gives. A value that can't be read keeps its default, with a
    /// warning: a cache setting never stops the runner.
    pub fn from_vars(var: &dyn Fn(&str) -> Option<String>, kind: CacheKind) -> CacheSettings {
        let mut settings = CacheSettings::defaults(kind);
        let number = |name: &str, low: u64, high: u64| -> Option<u64> {
            let value = var(name)?.trim().to_string();
            if value.is_empty() {
                return None;
            }
            match value.parse::<u64>() {
                Ok(n) if (low..=high).contains(&n) => Some(n),
                _ => {
                    tracing::warn!(
                        "{name}: must be a whole number from {low} to {high}; using the default"
                    );
                    None
                }
            }
        };
        if let Some(value) = var("DEP_CACHE") {
            match value.trim().to_lowercase().as_str() {
                "" | "on" | "true" | "1" => {}
                "off" | "false" | "0" => settings.enabled = false,
                _ => tracing::warn!("DEP_CACHE: must be on or off; it stays on"),
            }
        }
        if let Some(n) = number("DEP_CACHE_KEEP", 1, 50) {
            settings.keep = n as usize;
        }
        if let Some(n) = number("DEP_CACHE_BUILDS", 1, 8) {
            settings.builds = n as usize;
        }
        if let Some(n) = number("DEP_CACHE_BUILD_TIMEOUT_SECONDS", 60, 7200) {
            settings.build_timeout = Duration::from_secs(n);
        }
        if let Some(n) = number("DEP_CACHE_MAX_MB", 16, 65536) {
            settings.max_bytes = n * 1024 * 1024;
        }
        if let Some(n) = number("DEP_CACHE_RETRY_SECONDS", 60, 604_800) {
            settings.retry = Duration::from_secs(n);
        }
        if let Some(n) = number("DEP_INSTALL_TIMEOUT_SECONDS", 30, 3600) {
            settings.install_timeout = Duration::from_secs(n);
        }
        settings
    }
}

// --- Where caches live -------------------------------------------------------------------------

/// What a provider does with caches.
#[async_trait]
pub trait CacheBackend: Send + Sync {
    fn kind(&self) -> CacheKind;
    async fn create(&self, options: CreateOptions) -> Result<Arc<dyn Sandbox>, SandboxError>;
    /// Keeps what a build's sandbox holds as the cache `name`. Returns what runs start from.
    async fn keep(&self, sandbox: &dyn Sandbox, name: &str) -> Result<String, SandboxError>;
    /// Removes a cache: its volume or template. Gone already is fine.
    async fn remove(&self, artifact: Option<&str>, name: &str) -> Result<(), SandboxError>;
}

/// Caches as Docker volumes: the build's workdir volume is the cache.
pub struct DockerCaches {
    pub provider: Arc<crate::docker::DockerProvider>,
}

#[async_trait]
impl CacheBackend for DockerCaches {
    fn kind(&self) -> CacheKind {
        CacheKind::Docker
    }

    async fn create(&self, options: CreateOptions) -> Result<Arc<dyn Sandbox>, SandboxError> {
        self.provider.create(options).await
    }

    async fn keep(&self, _sandbox: &dyn Sandbox, name: &str) -> Result<String, SandboxError> {
        Ok(name.to_string())
    }

    async fn remove(&self, _artifact: Option<&str>, name: &str) -> Result<(), SandboxError> {
        self.provider.engine.remove_volume(name).await.map(|_| ())
    }
}

/// Caches as E2B snapshot templates of the build's sandbox.
pub struct E2bCaches {
    provider: Arc<crate::e2b::E2bProvider>,
    /// Snapshots keep the build's memory too, so sandboxes made from them resume instead of
    /// booting from the snapshot's disk. The runner's caches don't (`install_from_config`).
    memory: bool,
    /// The builds' sandboxes, to run as root in them before their snapshot.
    builds: Mutex<HashMap<String, std::sync::Weak<crate::e2b::E2bSandbox>>>,
}

/// Before a build's snapshot: what the kernel caches of the install's files goes, so the
/// snapshot's memory is small and sandboxes made from it resume quickly.
const DROP_CACHES: &str = "sync; echo 3 > /proc/sys/vm/drop_caches";

impl E2bCaches {
    pub fn new(provider: Arc<crate::e2b::E2bProvider>, memory: bool) -> E2bCaches {
        E2bCaches {
            provider,
            memory,
            builds: Mutex::default(),
        }
    }
}

#[async_trait]
impl CacheBackend for E2bCaches {
    fn kind(&self) -> CacheKind {
        CacheKind::E2b
    }

    async fn create(&self, options: CreateOptions) -> Result<Arc<dyn Sandbox>, SandboxError> {
        let sandbox = self.provider.create_sandbox(options).await?;
        let mut builds = self.builds.lock().unwrap();
        builds.retain(|_, held| held.strong_count() > 0);
        builds.insert(sandbox.id().to_string(), Arc::downgrade(&sandbox));
        Ok(sandbox)
    }

    async fn keep(&self, sandbox: &dyn Sandbox, name: &str) -> Result<String, SandboxError> {
        let held = self
            .builds
            .lock()
            .unwrap()
            .remove(sandbox.id())
            .and_then(|held| held.upgrade());
        if self.memory
            && let Some(held) = held
        {
            let dropped = held
                .exec_as(
                    "root",
                    &command(&["sh", "-c", DROP_CACHES]),
                    ExecOptions {
                        cwd: Some("/".into()),
                        timeout: Some(Duration::from_secs(120)),
                        ..Default::default()
                    },
                )
                .await;
            if let Err(error) = dropped {
                tracing::debug!(
                    "E2B: the build's caches were not dropped: {}",
                    error.message
                );
            }
        }
        self.provider
            .snapshot(sandbox.id(), name, self.memory)
            .await
    }

    async fn remove(&self, artifact: Option<&str>, name: &str) -> Result<(), SandboxError> {
        self.provider
            .delete_template(artifact.unwrap_or(name))
            .await
            .map(|_| ())
    }
}

// --- Which cache a run gets --------------------------------------------------------------------

/// What a run does about one repo's cache.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Choice {
    /// It starts from this ready cache.
    Ready(Box<CacheRecord>),
    /// It installs in its own sandbox. `queue`: and queues a build. `note`: why there is no cache.
    Install { queue: bool, note: Option<String> },
}

/// The choice for a cache's record (contracts/agent-runs.md, "Which cache a run gets").
pub fn choose(record: Option<&CacheRecord>, now: i64, settings: &CacheSettings) -> Choice {
    let Some(record) = record else {
        return Choice::Install {
            queue: true,
            note: None,
        };
    };
    let age = now - record.updated_at;
    match record.state {
        CacheState::Ready if record.artifact.is_some() => Choice::Ready(Box::new(record.clone())),
        CacheState::Building if age < millis(settings.build_timeout) + 60_000 => Choice::Install {
            queue: false,
            note: Some("A dependency cache is being built for the next runs.".into()),
        },
        CacheState::Failed if age < millis(settings.retry) => Choice::Install {
            queue: false,
            note: Some(format!(
                "The dependency cache couldn't be built: {}. It is tried again after {}.",
                record
                    .error
                    .as_deref()
                    .unwrap_or("no reason was given")
                    .trim_end_matches('.'),
                plain_duration(Duration::from_millis(
                    (millis(settings.retry) - age).max(0) as u64
                ))
            )),
        },
        _ => Choice::Install {
            queue: true,
            note: None,
        },
    }
}

/// The caches to remove after a build: of the same workspace and repo, the ready ones past the
/// newest `keep` (by last use, then by when they were made), failed ones past `retry`, and
/// builds stuck past twice the build timeout.
pub fn to_remove(
    records: &[CacheRecord],
    workspace_id: &str,
    repo: &str,
    now: i64,
    settings: &CacheSettings,
) -> Vec<CacheRecord> {
    let mine: Vec<&CacheRecord> = records
        .iter()
        .filter(|r| r.workspace_id == workspace_id && r.repo == repo)
        .collect();
    let mut ready: Vec<&CacheRecord> = mine
        .iter()
        .copied()
        .filter(|r| r.state == CacheState::Ready)
        .collect();
    ready.sort_by(|a, b| {
        (b.last_used_at, b.created_at, &b.id).cmp(&(a.last_used_at, a.created_at, &a.id))
    });
    let mut gone: Vec<CacheRecord> = ready.into_iter().skip(settings.keep).cloned().collect();
    for record in mine {
        let age = now - record.updated_at;
        let stale = match record.state {
            CacheState::Failed => age >= millis(settings.retry),
            CacheState::Building => age >= 2 * millis(settings.build_timeout) + 60_000,
            CacheState::Ready => false,
        };
        if stale {
            gone.push(record.clone());
        }
    }
    gone
}

// --- Scripts that run in sandboxes -------------------------------------------------------------

/// Runs one install, keeping its output in a log and printing the last lines of it on stderr.
const INSTALL: &str = r#"log="/tmp/otterflo-deps-install-$$.log"
sh -c "$1" > "$log" 2>&1
code=$?
tail -n 30 "$log" >&2
rm -f -- "$log"
exit $code
"#;

/// A build's repo, unpacked at the checkout's path, and the home's entries before the install.
const UNPACK: &str = r#"set -e
dir="$1"; tar_file="$2"; before="$3"
mkdir -p "$dir"
tar -x -f "$tar_file" -C "$dir"
rm -f -- "$tar_file"
ls -A "$HOME" > "$before" 2>/dev/null || : > "$before"
"#;

/// After a build's installs: keeps the dependency paths and removes everything else (the repo's
/// own files, `.env` files, the install's leftovers). `docker`: the home's paths go into the
/// volume beside a manifest. `e2b`: they go back into the home, which loses what the install
/// added there, and the user's temporary files go. Prints `kept <n>` and `size <KiB>`.
pub const PRUNE: &str = r#"set -u
mode="$1"; dir="$2"; stage="$3"; before="$4"; root="$5"; shift 5
cd "$dir" || exit 2
rm -rf -- "$stage"
mkdir -p "$stage/repo" "$stage/home" || exit 2
: > "$stage/manifest"
keep() {
  case "$1" in
    "~/"*) rel=${1#"~/"}; from="$HOME/$rel"; to="$stage/home/$rel" ;;
    *) rel=$1; from="$dir/$rel"; to="$stage/repo/$rel" ;;
  esac
  [ -e "$from" ] || [ -L "$from" ] || return 0
  grep -qxF -- "$1" "$stage/manifest" && return 0
  mkdir -p "$(dirname -- "$to")" && mv -- "$from" "$to" && printf '%s\n' "$1" >> "$stage/manifest"
}
for pattern in "$@"; do
  case "$pattern" in
    *"**/"*)
      prefix=${pattern%%"**/"*}; name=${pattern##*"**/"}
      base="$dir/$prefix"
      [ -d "$base" ] || continue
      find "$base" -path "$stage" -prune -o -type d -name "$name" -prune -print 2>/dev/null |
        while IFS= read -r found; do keep "${found#"$dir"/}"; done
      ;;
    "~/"*)
      rel=${pattern#"~/"}
      for found in "$HOME"/$rel; do
        if [ -e "$found" ]; then keep "~/${found#"$HOME"/}"; fi
      done
      ;;
    *)
      for found in $pattern; do keep "$found"; done
      ;;
  esac
done
find "$stage/repo" "$stage/home" \( -name .env -o -name '.env.*' \) -type f -exec rm -f -- {} + 2>/dev/null
find "$dir" -mindepth 1 -maxdepth 1 ! -path "$stage" -exec rm -rf -- {} +
if [ "$mode" = e2b ]; then
  for entry in "$HOME"/.[!.]* "$HOME"/..?* "$HOME"/*; do
    [ -e "$entry" ] || [ -L "$entry" ] || continue
    name=${entry##*/}
    if [ "$name" = .npm ] || [ "$name" = .cache ] || ! grep -qxF -- "$name" "$before" 2>/dev/null; then
      rm -rf -- "$entry"
    fi
  done
fi
kept=0
while IFS= read -r path; do
  kept=$((kept + 1))
  case "$path" in
    "~/"*)
      [ "$mode" = e2b ] || continue
      rel=${path#"~/"}
      mkdir -p "$(dirname -- "$HOME/$rel")" && mv -- "$stage/home/$rel" "$HOME/$rel"
      ;;
    *)
      mkdir -p "$(dirname -- "$dir/$path")" && mv -- "$stage/repo/$path" "$dir/$path"
      ;;
  esac
done < "$stage/manifest"
rm -rf -- "$stage/repo"
if [ "$mode" = e2b ]; then
  size=0
  for path in "$dir" $(sed -n 's|^~/|'"$HOME"'/|p' "$stage/manifest"); do
    [ -e "$path" ] && size=$((size + $(du -sk -- "$path" | cut -f1)))
  done
  rm -rf -- "$stage"
  find /tmp /var/tmp -mindepth 1 -maxdepth 1 -user "$(id -u)" -exec rm -rf -- {} + 2>/dev/null
else
  size=$(du -sk -- "$root" | cut -f1)
fi
echo "kept $kept"
echo "size $size"
"#;

/// A run's restore from a cache's volume (Docker): each kept path copied into the checkout or
/// the home. Prints `restored`, or `missing` when the volume holds no cache.
pub const RESTORE: &str = r#"set -u
meta="$1"; repo="$2"; dir="$3"
[ -f "$meta/manifest" ] || { echo missing; exit 0; }
code=0
while IFS= read -r path; do
  case "$path" in
    ""|/*|*..*) continue ;;
    "~/"*) rel=${path#"~/"}; from="$meta/home/$rel"; to="$HOME/$rel" ;;
    *) from="$repo/$path"; to="$dir/$path" ;;
  esac
  [ -e "$from" ] || [ -L "$from" ] || continue
  mkdir -p "$(dirname -- "$to")" && rm -rf -- "$to" && cp -a -- "$from" "$to" || code=1
done < "$meta/manifest"
[ "$code" = 0 ] && echo restored
exit $code
"#;

/// The environment installs get: no secrets, no prompts, no colors.
/// Without the internet, package managers give up at once instead of retrying for minutes.
fn install_env(network: SandboxNetwork) -> BTreeMap<String, String> {
    let mut env: Vec<(&str, &str)> = vec![
        ("CI", "1"),
        ("NO_COLOR", "1"),
        ("CARGO_TERM_COLOR", "never"),
        ("GIT_TERMINAL_PROMPT", "0"),
        ("npm_config_fund", "false"),
        ("npm_config_audit", "false"),
        ("npm_config_update_notifier", "false"),
        ("PIP_DISABLE_PIP_VERSION_CHECK", "1"),
        ("POETRY_VIRTUALENVS_IN_PROJECT", "true"),
    ];
    if network != SandboxNetwork::Egress {
        env.extend([
            ("npm_config_fetch_retries", "0"),
            ("npm_config_fetch_timeout", "5000"),
            ("PIP_RETRIES", "0"),
            ("PIP_TIMEOUT", "5"),
            ("CARGO_NET_RETRY", "0"),
            ("UV_HTTP_TIMEOUT", "5"),
        ]);
    }
    env.into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
}

/// The last lines a command printed, cut for a step's summary.
fn reason_of(result: &ExecResult) -> String {
    let text = format!("{}\n{}", result.stdout_text(), result.stderr);
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    let tail = lines[lines.len().saturating_sub(3)..].join(" ");
    let tail = redact(&tail);
    let count = tail.chars().count();
    if count > MAX_REASON_CHARS {
        let cut: String = tail.chars().skip(count - MAX_REASON_CHARS).collect();
        format!("…{cut}")
    } else {
        tail
    }
}

fn folder_dir(dir: &str, folder: &str) -> String {
    if folder.is_empty() {
        dir.to_string()
    } else {
        format!("{}/{folder}", dir.trim_end_matches('/'))
    }
}

/// Runs a plan's installs in a sandbox, one after another, as the sandbox user. Err: the first
/// that failed, and why.
async fn run_steps(
    sandbox: &dyn Sandbox,
    plan: &Plan,
    timeout: Duration,
    stop: Option<&CancellationToken>,
    registry: &BTreeMap<String, String>,
) -> Result<(), String> {
    // On `internal`, the registry proxy's variables (contracts/agent-runs.md, "Registry proxy").
    let mut env = install_env(plan.network);
    env.extend(registry.iter().map(|(k, v)| (k.clone(), v.clone())));
    let deadline = Instant::now() + timeout;
    for step in &plan.steps {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(format!("{} took too long", step.label));
        }
        let mut args = command(&["sh", "-c", INSTALL, "install"]);
        args.push(step.command.clone());
        let exec = sandbox.exec(
            &args,
            ExecOptions {
                cwd: Some(folder_dir(&plan.dir, &step.folder)),
                env: env.clone(),
                timeout: Some(left),
                stdin: None,
            },
        );
        let result = match stop {
            Some(stop) => tokio::select! {
                result = exec => result,
                _ = stop.cancelled() => return Err("the run was stopped".into()),
            },
            None => exec.await,
        };
        let result = result.map_err(|error| format!("{} failed: {}", step.label, error.message))?;
        match result.exit_code {
            0 => {}
            // `timeout` exits 124 when the command took too long.
            124 => return Err(format!("{} took too long", step.label)),
            127 if result.stderr.contains("not found") => {
                return Err(format!(
                    "{} failed: its tool isn't in the agent's image ({})",
                    step.label,
                    reason_of(&result)
                ));
            }
            code => {
                return Err(format!(
                    "{} failed (exit {code}): {}",
                    step.label,
                    reason_of(&result)
                ));
            }
        }
    }
    Ok(())
}

/// What a run's checkout holds, in one command (each command is a round trip on E2B): whether
/// it has its `.git`, the marker of what was installed in it, and the watched files' SHA-256s.
pub const INSPECT: &str = r#"cd "$1" 2>/dev/null || { printf 'git no\nmarker -\n'; exit 0; }
shift
if [ -d .git ]; then echo "git yes"; else echo "git no"; fi
marker=$(head -c 4096 .git/otterflo-deps 2>/dev/null | tr -d '\n')
printf 'marker %s\n' "${marker:--}"
[ "$#" -gt 0 ] && printf '%s\0' "$@" | xargs -0 sha256sum -z -- 2>/dev/null
exit 0
"#;

/// Whether a cache's dependency paths (`$2`…) are in the checkout (`$1`): `present` when one of
/// its paths in the repo is, or, for a cache of home paths only, one of those. Else `missing`.
pub const PRESENT: &str = r#"dir="$1"; shift
cd "$dir" 2>/dev/null || { echo missing; exit 0; }
repo=0
for pattern in "$@"; do
  case "$pattern" in
    "~/"*) continue ;;
    *"**/"*)
      repo=1
      prefix=${pattern%%"**/"*}; name=${pattern##*"**/"}
      [ -d "./$prefix" ] || continue
      found=$(find "./$prefix" -maxdepth 6 -name "$name" -print 2>/dev/null | head -n 1)
      [ -n "$found" ] && { echo present; exit 0; }
      ;;
    *)
      repo=1
      for found in $pattern; do [ -e "$found" ] && { echo present; exit 0; }; done
      ;;
  esac
done
if [ "$repo" = 0 ]; then
  for pattern in "$@"; do
    for found in "$HOME"/${pattern#"~/"}; do [ -e "$found" ] && { echo present; exit 0; }; done
  done
fi
echo missing
"#;

/// Whether a cache's files are in the run's checkout: checked before a cache counts as restored.
async fn present(sandbox: &dyn Sandbox, plan: &Plan) -> bool {
    let mut args = command(&["sh", "-c", PRESENT, "present", &plan.dir]);
    args.extend(plan.keep.iter().cloned());
    matches!(
        sandbox
            .exec(
                &args,
                ExecOptions {
                    cwd: Some("/".into()),
                    timeout: Some(Duration::from_secs(60)),
                    ..Default::default()
                },
            )
            .await,
        Ok(out) if out.exit_code == 0 && out.stdout_text().trim() == "present"
    )
}

/// Records what is installed in a checkout (`$2`, the marker, or nothing) and keeps the
/// dependency paths (`$3`…, lines of `.git/info/exclude`) out of git's commits.
pub const RECORD: &str = r#"set -u
dir="$1"; marker="$2"; shift 2
cd "$dir" 2>/dev/null || exit 0
[ -d .git ] || exit 0
mkdir -p .git/info && touch .git/info/exclude
if [ -s .git/info/exclude ] && [ -n "$(tail -c 1 .git/info/exclude)" ]; then echo >> .git/info/exclude; fi
for line in "$@"; do
  grep -qxF -- "$line" .git/info/exclude || printf '%s\n' "$line" >> .git/info/exclude
done
if [ -n "$marker" ]; then printf '%s\n' "$marker" > .git/otterflo-deps; fi
"#;

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Marker {
    lock_hash: String,
    #[serde(default)]
    cache: Option<String>,
    #[serde(default)]
    at: i64,
}

/// What `INSPECT` found in a checkout.
#[derive(Debug, Default)]
struct Inspection {
    git: bool,
    /// The lockfiles' hash the marker says is installed.
    installed: Option<String>,
    /// The watched files' hash now, as `lock_hash` makes it. None: they could not be read.
    current: Option<String>,
}

/// Parses what `INSPECT` printed: two lines, then sha256sum's NUL-separated records.
fn parse_inspection(plan: &Plan, out: &[u8]) -> Inspection {
    let mut inspection = Inspection::default();
    let mut rest = out;
    for _ in 0..2 {
        let Some(end) = rest.iter().position(|b| *b == b'\n') else {
            return inspection;
        };
        let line = String::from_utf8_lossy(&rest[..end]).into_owned();
        rest = &rest[end + 1..];
        if let Some(git) = line.strip_prefix("git ") {
            inspection.git = git == "yes";
        } else if let Some(marker) = line.strip_prefix("marker ") {
            inspection.installed = serde_json::from_str::<Marker>(marker)
                .ok()
                .map(|marker| marker.lock_hash);
        }
    }
    let mut found: BTreeMap<String, Option<String>> =
        plan.watch.iter().map(|path| (path.clone(), None)).collect();
    // Each record: 64 hex digits, a space, a mode character, the path.
    for record in rest.split(|byte| *byte == 0) {
        if record.len() < 66 || !record[..64].iter().all(u8::is_ascii_hexdigit) {
            continue;
        }
        if let (Ok(sha), Ok(path)) = (
            std::str::from_utf8(&record[..64]),
            std::str::from_utf8(&record[66..]),
        ) && let Some(slot) = found.get_mut(path)
        {
            *slot = Some(sha.to_string());
        }
    }
    inspection.current = Some(lock_hash(&found));
    inspection
}

async fn inspect(sandbox: &dyn Sandbox, plan: &Plan) -> Inspection {
    let mut args = command(&["sh", "-c", INSPECT, "inspect", &plan.dir]);
    args.extend(plan.watch.iter().cloned());
    match sandbox
        .exec(
            &args,
            ExecOptions {
                cwd: Some("/".into()),
                timeout: Some(Duration::from_secs(120)),
                ..Default::default()
            },
        )
        .await
    {
        Ok(out) if out.exit_code == 0 && !out.truncated => parse_inspection(plan, &out.stdout),
        Ok(out) => {
            tracing::warn!(
                "Dependencies for {}: the checkout could not be read: {}",
                plan.repo,
                reason_of(&out)
            );
            Inspection::default()
        }
        Err(error) => {
            tracing::warn!(
                "Dependencies for {}: the checkout could not be read: {}",
                plan.repo,
                error.message
            );
            Inspection::default()
        }
    }
}

/// A line of `.git/info/exclude` for a dependency path in the repo.
fn exclude_line(path: &str) -> Option<String> {
    if path.starts_with("~/") {
        return None;
    }
    Some(match path.split_once("**/") {
        Some(("", name)) => format!("{name}/"),
        Some((prefix, name)) => format!("/{prefix}**/{name}/"),
        None => format!("/{path}"),
    })
}

/// Records what is installed (the lockfiles' hash, when `installed`), and keeps the dependency
/// paths out of git's commits. A checkout without `.git` is left alone.
async fn finish_checkout(
    sandbox: &dyn Sandbox,
    plan: &Plan,
    inspection: &Inspection,
    installed: Option<&str>,
) {
    if !inspection.git {
        return;
    }
    let marker = installed
        .map(|hash| {
            serde_json::to_string(&Marker {
                lock_hash: hash.to_string(),
                cache: Some(plan.id.clone()),
                at: now_ms(),
            })
            .unwrap_or_default()
        })
        .unwrap_or_default();
    let mut args = command(&["sh", "-c", RECORD, "record", &plan.dir, &marker]);
    args.extend(plan.keep.iter().filter_map(|path| exclude_line(path)));
    let done = sandbox
        .exec(
            &args,
            ExecOptions {
                cwd: Some("/".into()),
                timeout: Some(Duration::from_secs(60)),
                ..Default::default()
            },
        )
        .await;
    let failed = match done {
        Ok(out) if out.exit_code == 0 => None,
        Ok(out) => Some(reason_of(&out)),
        Err(error) => Some(error.message),
    };
    if let Some(why) = failed {
        tracing::warn!(
            "Dependencies for {}: could not record them in the checkout: {why}",
            plan.repo
        );
    }
}

// --- The manager -------------------------------------------------------------------------------

/// A build's numbers, for logs and the live tests.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct BuildReport {
    pub id: String,
    pub artifact: String,
    pub size_bytes: u64,
    pub create_ms: u64,
    pub install_ms: u64,
    pub keep_ms: u64,
    pub total_ms: u64,
}

/// The dependency caches of one runner.
pub struct DepCaches {
    backend: Arc<dyn CacheBackend>,
    store: Arc<dyn CacheStore>,
    settings: CacheSettings,
    /// This runner's name: on its build sandboxes, records and locks.
    owner: String,
    builds: Arc<tokio::sync::Semaphore>,
    /// Caches being built on this runner.
    queued: Mutex<HashSet<String>>,
    tasks: TaskTracker,
    /// The registry proxy: builds for `internal` runs reach the registries through it, with a
    /// token of their own, and installs say which hosts it refused.
    registry: Option<Arc<crate::registry_proxy::RegistryProxy>>,
}

static MANAGER: OnceLock<Arc<DepCaches>> = OnceLock::new();

/// Makes this process's caches the runner's, once.
pub fn install(caches: Arc<DepCaches>) {
    let _ = MANAGER.set(caches);
}

pub fn manager() -> Option<Arc<DepCaches>> {
    MANAGER.get().cloned()
}

/// The runner's caches, from its settings and the environment (`DEP_CACHE_*`), on the provider
/// its sandboxes use. Nothing when `DEP_CACHE=off` or the provider can't be used.
pub fn install_from_config(
    config: &crate::config::Config,
    redis: redis::aio::ConnectionManager,
    registry: Option<Arc<crate::registry_proxy::RegistryProxy>>,
) {
    let kind = if config.e2b.is_some() {
        CacheKind::E2b
    } else {
        CacheKind::Docker
    };
    let settings = CacheSettings::from_vars(&|name| std::env::var(name).ok(), kind);
    if !settings.enabled {
        tracing::info!("Dependency caches are off (DEP_CACHE=off)");
        return;
    }
    let backend: Arc<dyn CacheBackend> = match &config.e2b {
        Some(e2b) => match crate::e2b::E2bProvider::new(e2b.clone()) {
            // Disk only: in the live test, sandboxes booted from a disk snapshot were ready
            // sooner and steadier than ones resumed with the install's memory.
            Ok(provider) => Arc::new(E2bCaches::new(Arc::new(provider), false)),
            Err(error) => {
                tracing::warn!("Dependency caches: can't use E2B ({error}). They stay off.");
                return;
            }
        },
        None => match crate::runner::docker_provider(config) {
            Some(provider) => Arc::new(DockerCaches { provider }),
            None => return,
        },
    };
    install(Arc::new(
        DepCaches::new(
            backend,
            Arc::new(RedisCacheStore::new(redis)),
            settings,
            &config.consumer,
        )
        .with_registry(registry),
    ));
}

impl DepCaches {
    pub fn new(
        backend: Arc<dyn CacheBackend>,
        store: Arc<dyn CacheStore>,
        settings: CacheSettings,
        owner: &str,
    ) -> DepCaches {
        DepCaches {
            builds: Arc::new(tokio::sync::Semaphore::new(settings.builds.max(1))),
            backend,
            store,
            settings,
            owner: owner.to_string(),
            queued: Mutex::default(),
            tasks: TaskTracker::new(),
            registry: None,
        }
    }

    /// With the registry proxy (contracts/agent-runs.md, "Registry proxy").
    pub fn with_registry(
        mut self,
        registry: Option<Arc<crate::registry_proxy::RegistryProxy>>,
    ) -> DepCaches {
        self.registry = registry;
        self
    }

    pub fn kind(&self) -> CacheKind {
        self.backend.kind()
    }

    pub fn settings(&self) -> CacheSettings {
        self.settings
    }

    pub fn store(&self) -> Arc<dyn CacheStore> {
        self.store.clone()
    }

    /// Waits for the builds this runner has going (tests).
    pub async fn wait_builds(&self) {
        self.tasks.close();
        self.tasks.wait().await;
        self.tasks.reopen();
    }

    /// Chooses each plan's cache and registers them for the run's sandbox code (`create`,
    /// `prepare`). `installs`: the run may install (its `shell` rule isn't Off).
    pub async fn open_run(
        self: &Arc<Self>,
        run_id: &str,
        plans: Vec<Plan>,
        events: Arc<dyn Callbacks>,
        installs: bool,
    ) {
        if plans.is_empty() || !self.settings.enabled {
            return;
        }
        let now = now_ms();
        let mut repos = Vec::new();
        let mut mounts = 0;
        for plan in plans {
            let record = self.store.get(&plan.id).await.unwrap_or_else(|error| {
                tracing::warn!("Dependency caches: can't read the records ({error})");
                None
            });
            let choice = choose(record.as_ref(), now, &self.settings);
            let mount = match (&choice, self.kind()) {
                (Choice::Ready(_), CacheKind::Docker) => {
                    mounts += 1;
                    Some(format!("{DEPS_MOUNT}/{}", mounts - 1))
                }
                _ => None,
            };
            if let Choice::Ready(record) = &choice {
                // Last used now, so the cleanup keeps it.
                let mut touched = record.as_ref().clone();
                touched.last_used_at = now;
                let _ = self.store.put(&touched).await;
            }
            repos.push(RepoDeps {
                plan,
                choice,
                mount,
                used: AtomicBool::new(false),
                note: Mutex::new(None),
            });
        }
        RUNS.lock().unwrap().insert(
            run_id.to_string(),
            Arc::new(RunDeps {
                caches: self.clone(),
                events,
                installs,
                repos,
            }),
        );
    }

    /// Queues a build of the plan's cache, once per cache on this runner.
    pub fn queue(self: &Arc<Self>, plan: Plan) {
        if !self.settings.enabled || !self.queued.lock().unwrap().insert(plan.id.clone()) {
            return;
        }
        let me = self.clone();
        self.tasks.spawn(async move {
            let _permit = me.builds.clone().acquire_owned().await;
            match me.build(&plan).await {
                Ok(Some(report)) => tracing::info!(
                    "Dependency cache {} for {}: ready in {} ms ({} KiB)",
                    report.id,
                    plan.repo,
                    report.total_ms,
                    report.size_bytes / 1024
                ),
                Ok(None) => {}
                Err(reason) => tracing::info!(
                    "Dependency cache {} for {}: the build failed: {reason}",
                    plan.id,
                    plan.repo
                ),
            }
            me.queued.lock().unwrap().remove(&plan.id);
        });
    }

    /// Builds the plan's cache now: records it as building, makes it, records it as ready (and
    /// cleans up the repo's older caches) or as failed with the reason. None: another runner
    /// holds its lock.
    pub async fn build(&self, plan: &Plan) -> Result<Option<BuildReport>, String> {
        let ttl = self.settings.build_timeout + Duration::from_secs(60);
        match self.store.lock(&plan.id, &self.owner, ttl).await {
            Ok(true) => {}
            Ok(false) => return Ok(None),
            Err(error) => return Err(format!("the records can't be reached ({error})")),
        }
        let started = now_ms();
        let mut record = CacheRecord::for_plan(plan, &self.owner, started);
        if let Ok(Some(old)) = self.store.get(&plan.id).await {
            record.last_used_at = old.last_used_at;
        }
        let _ = self.store.put(&record).await;
        let built = self.make(plan, &record.name).await;
        let now = now_ms();
        record.updated_at = now;
        let result = match built {
            Ok(report) => {
                record.state = CacheState::Ready;
                record.artifact = Some(report.artifact.clone());
                record.size_bytes = Some(report.size_bytes);
                record.build_ms = Some(report.total_ms);
                record.error = None;
                let _ = self.store.put(&record).await;
                self.cleanup(&plan.key.workspace_id, &plan.repo).await;
                Ok(Some(report))
            }
            Err(reason) => {
                record.state = CacheState::Failed;
                record.error = Some(reason.clone());
                let _ = self.store.put(&record).await;
                // A partly written volume goes; an E2B build made no template.
                if self.kind() == CacheKind::Docker
                    && let Err(error) = self.backend.remove(None, &record.name).await
                {
                    tracing::warn!(
                        "Dependency cache {}: could not remove its volume: {}",
                        record.id,
                        error.message
                    );
                }
                Err(reason)
            }
        };
        let _ = self.store.unlock(&plan.id, &self.owner).await;
        result
    }

    /// The build itself, in a sandbox of its own.
    async fn make(&self, plan: &Plan, name: &str) -> Result<BuildReport, String> {
        let started = Instant::now();
        if plan.source.bytes > MAX_SOURCE_BYTES {
            return Err("the repo is too big to build a cache for".into());
        }
        let archive = git_out(
            &plan.source.home,
            &plan.source.mirror,
            &["archive", "--format=tar", &plan.source.commit],
            None,
        )
        .await?;
        let docker = self.kind() == CacheKind::Docker;
        let mut labels = BTreeMap::from([
            (crate::records::RUNNER_LABEL.to_string(), self.owner.clone()),
            (BUILD_LABEL.to_string(), plan.id.clone()),
        ]);
        labels.insert("dev.otterflo.deps.repo".into(), plan.repo.clone());
        let options = CreateOptions {
            image: plan.key.image.clone(),
            network: Some(plan.network),
            workdir: Some(plan.workdir.clone()),
            labels,
            // On Docker the cache's volume is the build's workdir.
            volumes: if docker {
                vec![VolumeMount {
                    name: name.to_string(),
                    target: plan.workdir.clone(),
                    read_only: false,
                    labels: BTreeMap::from([
                        (DEPS_LABEL.to_string(), plan.id.clone()),
                        ("dev.otterflo.deps.repo".to_string(), plan.repo.clone()),
                    ]),
                }]
            } else {
                Vec::new()
            },
            ..Default::default()
        };
        let sandbox = self
            .backend
            .create(options)
            .await
            .map_err(|error| format!("its sandbox did not start: {}", error.message))?;
        let create_ms = started.elapsed().as_millis() as u64;
        let too_big = Arc::new(AtomicBool::new(false));
        let watch = CancellationToken::new();
        if docker {
            self.watch_size(
                sandbox.clone(),
                &plan.workdir,
                too_big.clone(),
                watch.clone(),
            );
        }
        let made = async {
            sandbox
                .write_files(vec![SandboxFile::new(SOURCE_TAR, archive)])
                .await
                .map_err(|error| format!("the repo could not be copied in: {}", error.message))?;
            let mut unpack = command(&["sh", "-c", UNPACK, "unpack"]);
            unpack.extend([plan.dir.clone(), SOURCE_TAR.into(), HOME_BEFORE.into()]);
            let unpacked = sandbox
                .exec(
                    &unpack,
                    ExecOptions {
                        cwd: Some("/".into()),
                        timeout: Some(Duration::from_secs(300)),
                        ..Default::default()
                    },
                )
                .await
                .map_err(|error| format!("the repo could not be unpacked: {}", error.message))?;
            if unpacked.exit_code != 0 {
                return Err(format!(
                    "the repo could not be unpacked: {}",
                    reason_of(&unpacked)
                ));
            }
            let installing = Instant::now();
            // On `internal`, through the registry proxy with the build's own token.
            let owner = format!("build:{}", plan.id);
            let registry = match (&self.registry, plan.network) {
                (Some(registry), SandboxNetwork::Internal) => Some(registry),
                _ => None,
            };
            let env = registry
                .map(|registry| registry.open(&owner).env)
                .unwrap_or_default();
            let installed =
                run_steps(sandbox.as_ref(), plan, self.settings.build_timeout, None, &env).await;
            let refused = registry
                .map(|registry| {
                    let refused = registry.refused(&owner);
                    registry.close(&owner);
                    refused
                })
                .unwrap_or_default();
            installed.map_err(|reason| match crate::registry_proxy::install_note(&refused) {
                Some(note) => format!("{}. {note}", reason.trim_end_matches('.')),
                None => reason,
            })?;
            let install_ms = installing.elapsed().as_millis() as u64;
            let stage = if docker {
                format!("{}/{META_DIR}", plan.workdir.trim_end_matches('/'))
            } else {
                E2B_STAGE.to_string()
            };
            let mut prune = command(&["sh", "-c", PRUNE, "prune"]);
            prune.extend([
                if docker { "docker" } else { "e2b" }.to_string(),
                plan.dir.clone(),
                stage,
                HOME_BEFORE.into(),
                plan.workdir.clone(),
            ]);
            prune.extend(plan.keep.iter().cloned());
            let pruned = sandbox
                .exec(
                    &prune,
                    ExecOptions {
                        cwd: Some("/".into()),
                        timeout: Some(Duration::from_secs(600)),
                        ..Default::default()
                    },
                )
                .await
                .map_err(|error| format!("its folders could not be kept: {}", error.message))?;
            let out = pruned.stdout_text();
            let read = |word: &str| -> Option<u64> {
                out.lines()
                    .find_map(|line| line.strip_prefix(word)?.trim().parse().ok())
            };
            let (kept, size_kb) = (read("kept "), read("size "));
            if pruned.exit_code != 0 || kept.is_none() {
                return Err(format!(
                    "its folders could not be kept: {}",
                    reason_of(&pruned)
                ));
            }
            if kept == Some(0) {
                return Err(format!(
                    "the install left none of its dependency folders ({})",
                    plan.keep.join(", ")
                ));
            }
            let size_bytes = size_kb.unwrap_or(0) * 1024;
            if size_bytes > self.settings.max_bytes {
                return Err(format!(
                    "it is {} MiB, more than the {} MiB a cache may hold (DEP_CACHE_MAX_MB), too large to restore into a sandbox",
                    size_bytes / 1024 / 1024,
                    self.settings.max_bytes / 1024 / 1024
                ));
            }
            let keeping = Instant::now();
            let artifact = self
                .backend
                .keep(sandbox.as_ref(), name)
                .await
                .map_err(|error| format!("it could not be kept: {}", error.message))?;
            Ok(BuildReport {
                id: plan.id.clone(),
                artifact,
                size_bytes,
                create_ms,
                install_ms,
                keep_ms: keeping.elapsed().as_millis() as u64,
                total_ms: 0,
            })
        }
        .await;
        watch.cancel();
        if let Err(error) = sandbox.stop().await {
            tracing::warn!(
                "Dependency cache {}: could not remove its build's sandbox: {}",
                plan.id,
                error.message
            );
        }
        let made = match made {
            Err(_) if too_big.load(Ordering::SeqCst) => Err(format!(
                "the build wrote more than {} MiB, so it was stopped",
                2 * self.settings.max_bytes / 1024 / 1024
            )),
            other => other,
        };
        made.map(|report| BuildReport {
            total_ms: started.elapsed().as_millis() as u64,
            ..report
        })
    }

    /// On Docker the build writes to the host's disk: it is stopped past twice the cache limit.
    fn watch_size(
        &self,
        sandbox: Arc<dyn Sandbox>,
        root: &str,
        too_big: Arc<AtomicBool>,
        done: CancellationToken,
    ) {
        let limit_kb = 2 * self.settings.max_bytes / 1024;
        let root = root.to_string();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = done.cancelled() => return,
                    _ = tokio::time::sleep(WATCH_EVERY) => {}
                }
                let measured = sandbox
                    .exec(
                        &command(&["du", "-sk", "--", &root]),
                        ExecOptions {
                            cwd: Some("/".into()),
                            timeout: Some(Duration::from_secs(60)),
                            ..Default::default()
                        },
                    )
                    .await;
                let Ok(measured) = measured else { return };
                let kb: u64 = measured
                    .stdout_text()
                    .split_whitespace()
                    .next()
                    .and_then(|n| n.parse().ok())
                    .unwrap_or(0);
                if kb > limit_kb {
                    too_big.store(true, Ordering::SeqCst);
                    let _ = sandbox.stop().await;
                    return;
                }
            }
        });
    }

    /// Removes the repo's caches past what is kept (`to_remove`).
    pub async fn cleanup(&self, workspace_id: &str, repo: &str) {
        let Ok(records) = self.store.list().await else {
            return;
        };
        for record in to_remove(&records, workspace_id, repo, now_ms(), &self.settings) {
            self.discard(&record).await;
        }
    }

    /// Removes a cache and its record.
    pub async fn discard(&self, record: &CacheRecord) {
        if record.state != CacheState::Failed
            && let Err(error) = self
                .backend
                .remove(record.artifact.as_deref(), &record.name)
                .await
        {
            tracing::warn!(
                "Dependency cache {}: could not remove it: {}",
                record.id,
                error.message
            );
            return;
        }
        let _ = self.store.remove(&record.id).await;
    }
}

// --- A run's repos -----------------------------------------------------------------------------

struct RepoDeps {
    plan: Plan,
    choice: Choice,
    /// Docker: where its cache's volume is mounted.
    mount: Option<String>,
    /// The run's sandbox was made from its cache (or with it mounted).
    used: AtomicBool,
    /// Why its cache couldn't be used, when making the sandbox from it failed.
    note: Mutex<Option<String>>,
}

impl RepoDeps {
    fn ready(&self) -> Option<&CacheRecord> {
        match &self.choice {
            Choice::Ready(record) => Some(record.as_ref()),
            Choice::Install { .. } => None,
        }
    }
}

struct RunDeps {
    caches: Arc<DepCaches>,
    events: Arc<dyn Callbacks>,
    installs: bool,
    repos: Vec<RepoDeps>,
}

static RUNS: LazyLock<Mutex<HashMap<String, Arc<RunDeps>>>> = LazyLock::new(Default::default);

fn of_run(run_id: &str) -> Option<Arc<RunDeps>> {
    RUNS.lock().unwrap().get(run_id).cloned()
}

pub fn forget(run_id: &str) {
    RUNS.lock().unwrap().remove(run_id);
}

/// Whether the run's sandbox would start from a cache: it then takes no warm sandbox.
pub fn starts_from_cache(run_id: &str) -> bool {
    of_run(run_id).is_some_and(|deps| deps.repos.iter().any(|repo| repo.ready().is_some()))
}

/// The repos whose caches `options` starts from: on E2B the first ready one, as the template; on
/// Docker every ready one, as read-only volumes.
fn apply(deps: &RunDeps, options: &mut CreateOptions) -> Vec<usize> {
    let mut used = Vec::new();
    for (i, repo) in deps.repos.iter().enumerate() {
        let Some(record) = repo.ready() else { continue };
        let Some(artifact) = &record.artifact else {
            continue;
        };
        match deps.caches.kind() {
            CacheKind::E2b => {
                if used.is_empty() {
                    // The snapshot is no template the runner defines: it keeps the agent
                    // template's environment, which E2B gives sandboxes only when asked.
                    for (name, value) in crate::e2b_templates::env_of(&options.image) {
                        options.env.entry(name).or_insert(value);
                    }
                    options.image = artifact.clone();
                    used.push(i);
                }
            }
            CacheKind::Docker => {
                if let Some(target) = &repo.mount {
                    options.volumes.push(VolumeMount {
                        name: artifact.clone(),
                        target: target.clone(),
                        read_only: true,
                        labels: BTreeMap::from([(DEPS_LABEL.to_string(), record.id.clone())]),
                    });
                    used.push(i);
                }
            }
        }
    }
    used
}

/// Makes a run's sandbox: from its cache when it has one ready, else as asked. A sandbox that
/// can't be made from its cache (the template is gone) is made without it, so a cache never
/// fails a run.
pub async fn create(
    provider: &dyn SandboxProvider,
    run_id: &str,
    options: CreateOptions,
) -> Result<Arc<dyn Sandbox>, SandboxError> {
    let Some(deps) = of_run(run_id) else {
        return provider.create(options).await;
    };
    let mut cached = options.clone();
    let used = apply(&deps, &mut cached);
    if used.is_empty() {
        return provider.create(options).await;
    }
    match provider.create(cached).await {
        Ok(sandbox) => {
            for i in used {
                deps.repos[i].used.store(true, Ordering::SeqCst);
            }
            Ok(sandbox)
        }
        Err(error) if error.code != ErrorCode::DockerUnavailable => {
            tracing::warn!(
                "Run {run_id}: its sandbox could not start from its dependency cache ({}); it starts without it",
                error.message
            );
            for i in used {
                let repo = &deps.repos[i];
                *repo.note.lock().unwrap() = Some(format!(
                    "The dependency cache could not be used ({}).",
                    error.message.trim_end_matches('.')
                ));
                if error.code == ErrorCode::ImageMissing
                    && let Some(record) = repo.ready()
                {
                    let _ = deps.caches.store.remove(&record.id).await;
                }
            }
            provider.create(options).await
        }
        Err(error) => Err(error),
    }
}

/// After the run's checkouts are made: each repo's dependencies restored from its cache, checked
/// against the checkout's lockfiles, and installed when needed, each as a step in the run's
/// events. Never fails the run.
pub async fn prepare(sandbox: &dyn Sandbox, run_id: &str, stop: &CancellationToken) {
    let Some(deps) = of_run(run_id) else { return };
    for repo in &deps.repos {
        if stop.is_cancelled() {
            return;
        }
        let step_id = uuid::Uuid::new_v4().to_string();
        deps.events.event(HarnessEvent::StepStarted {
            step_id: step_id.clone(),
            name: STEP_TOOL.into(),
            server: STEP_SERVER.into(),
            title: format!("Install dependencies for {}", repo.plan.repo),
            input: None,
            paths: Vec::new(),
            parent: None,
        });
        let (status, summary) = prepare_repo(&deps, repo, sandbox, run_id, stop).await;
        tracing::info!(
            "Run {run_id}: dependencies for {}: {summary}",
            repo.plan.repo
        );
        deps.events.event(HarnessEvent::StepFinished {
            step_id,
            status,
            summary,
            paths: Vec::new(),
        });
    }
}

async fn prepare_repo(
    deps: &RunDeps,
    repo: &RepoDeps,
    sandbox: &dyn Sandbox,
    run_id: &str,
    stop: &CancellationToken,
) -> (StepStatus, String) {
    let started = Instant::now();
    let plan = &repo.plan;
    let mut notes: Vec<String> = Vec::new();
    if let Some(note) = repo.note.lock().unwrap().clone() {
        notes.push(note);
    }
    let (queue, choice_note) = match &repo.choice {
        Choice::Install { queue, note } => (*queue, note.clone()),
        Choice::Ready(_) => (false, None),
    };
    let inspection = inspect(sandbox, plan).await;
    let current = inspection.current.clone();
    let with_notes = |summary: String, notes: &[String]| {
        let mut text = summary;
        for note in notes {
            text.push(' ');
            text.push_str(note);
        }
        if !plan.warnings.is_empty() {
            text.push_str(&format!(
                " Left out of {}: {}.",
                plan.setup_source.as_deref().unwrap_or(SETUP_FILE),
                plan.warnings.join("; ")
            ));
        }
        text
    };
    if let (Some(current), Some(installed)) = (&current, &inspection.installed)
        && installed == current
    {
        return (
            StepStatus::Ok,
            with_notes("Already installed in this task's session.".into(), &notes),
        );
    }
    // Restored from the cache the sandbox was made with.
    let mut restored = false;
    let used = repo.used.load(Ordering::SeqCst);
    if let (true, Some(record)) = (used, repo.ready()) {
        match deps.caches.kind() {
            // The sandbox was made from the snapshot: its files are in place, unless something
            // covers them (the workspace view moves them into its repo folder first).
            CacheKind::E2b => {
                restored = present(sandbox, plan).await;
                if !restored {
                    notes.push("The dependency cache's files weren't in the sandbox.".into());
                }
            }
            CacheKind::Docker => {
                let mount = repo.mount.clone().unwrap_or_default();
                let relative = plan
                    .dir
                    .strip_prefix(plan.workdir.trim_end_matches('/'))
                    .unwrap_or("")
                    .trim_start_matches('/')
                    .to_string();
                let mut args = command(&["sh", "-c", RESTORE, "restore"]);
                args.extend([
                    format!("{mount}/{META_DIR}"),
                    folder_dir(&mount, &relative),
                    plan.dir.clone(),
                ]);
                let done = sandbox
                    .exec(
                        &args,
                        ExecOptions {
                            cwd: Some("/".into()),
                            timeout: Some(Duration::from_secs(600)),
                            ..Default::default()
                        },
                    )
                    .await;
                match done {
                    Ok(out) if out.exit_code == 0 && out.stdout_text().contains("restored") => {
                        restored = true;
                    }
                    Ok(out) if out.stdout_text().contains("missing") => {
                        // Its volume was removed: Docker made an empty one for this sandbox.
                        notes.push("The dependency cache was missing.".into());
                        let _ = deps.caches.store.remove(&record.id).await;
                    }
                    Ok(out) => notes.push(format!(
                        "The dependency cache could not be restored: {}.",
                        reason_of(&out).trim_end_matches('.')
                    )),
                    Err(error) => notes.push(format!(
                        "The dependency cache could not be restored: {}.",
                        error.message.trim_end_matches('.')
                    )),
                }
            }
        }
    }
    let cache_hash = repo.ready().map(|record| record.lock_hash.clone());
    let fresh = restored && current.is_some() && current == cache_hash;
    if fresh {
        finish_checkout(sandbox, plan, &inspection, current.as_deref()).await;
        return (
            StepStatus::Ok,
            with_notes(
                format!(
                    "Restored from the dependency cache in {}.",
                    seconds(started.elapsed())
                ),
                &notes,
            ),
        );
    }
    if let Some(note) = choice_note {
        notes.push(note);
    }
    if !deps.installs {
        finish_checkout(sandbox, plan, &inspection, None).await;
        let summary = if restored {
            "Restored from the dependency cache, but the lockfiles differ from the cache's and nothing was installed: the shell rule is Off for this run."
        } else {
            "Not installed: the shell rule is Off for this run."
        };
        return (StepStatus::Ok, with_notes(summary.into(), &notes));
    }
    let labels: Vec<&str> = plan.steps.iter().map(|s| s.label.as_str()).collect();
    let installing = Instant::now();
    let registry = deps.caches.registry.as_ref();
    let refused_before = registry.map(|r| r.refused(run_id)).unwrap_or_default();
    let installed = run_steps(
        sandbox,
        plan,
        deps.caches.settings.install_timeout,
        Some(stop),
        &crate::registry_proxy::env_for(run_id),
    )
    .await;
    // Hosts the registry proxy refused during the install (contracts/agent-runs.md, "How a
    // person sees a refusal").
    let refused: Vec<String> = registry
        .map(|r| r.refused(run_id))
        .unwrap_or_default()
        .into_iter()
        .filter(|host| !refused_before.contains(host))
        .collect();
    let took = seconds(installing.elapsed());
    // A cache for the next runs, built from the base branch whatever this run's install did.
    let queued = queue && !stop.is_cancelled();
    if queued {
        deps.caches.queue(plan.clone());
    }
    match installed {
        Ok(()) => {
            finish_checkout(sandbox, plan, &inspection, current.as_deref()).await;
            let mut summary = if restored {
                format!(
                    "Restored from the dependency cache, then installed again because the lockfiles differ from the cache's ({}, {took}).",
                    labels.join(", ")
                )
            } else {
                format!("Installed in {took} ({}).", labels.join(", "))
            };
            if queued {
                summary.push_str(" No cache yet: one is being built for the next runs.");
            }
            (StepStatus::Ok, with_notes(summary, &notes))
        }
        Err(reason) => {
            finish_checkout(sandbox, plan, &inspection, None).await;
            let mut summary = match crate::registry_proxy::install_note(&refused) {
                Some(note) => format!(
                    "{}. {note} The agent can install them itself.",
                    sentence(reason.trim_end_matches('.'))
                ),
                None => format!(
                    "{}. {}",
                    sentence(reason.trim_end_matches('.')),
                    if plan.network == SandboxNetwork::Egress || crate::registry_proxy::has(run_id)
                    {
                        "The agent can install them itself."
                    } else {
                        "The sandbox has no internet for this run, so nothing could be downloaded."
                    }
                ),
            };
            if queued {
                summary.push_str(" A cache is being built for the next runs.");
            }
            (StepStatus::Error, with_notes(summary, &notes))
        }
    }
}

/// The sandbox a run's agent works in, as far as its dependencies go.
#[derive(Clone, Copy, Debug)]
pub struct RunSandbox<'a> {
    /// The agent's image or E2B template.
    pub image: &'a str,
    /// The sandbox's workdir: a Docker build's volume takes its place.
    pub workdir: &'a str,
    /// The folder the checkouts' paths are relative to: the workdir when the run's folder is
    /// copied in, the run's folder under the mount with the workspace view.
    pub checkouts_in: &'a str,
    pub network: SandboxNetwork,
}

/// A task run's repos as it starts, with the runner's caches (`manager`). See `open_for`.
pub async fn open(
    ctx: &RunContext,
    checkouts: &[Checkout],
    mirrors: Option<Arc<Mirrors>>,
    sandbox: RunSandbox<'_>,
    events: Arc<dyn Callbacks>,
) {
    if let Some(caches) = manager() {
        caches
            .open_for(ctx, checkouts, mirrors, sandbox, events)
            .await;
    }
}

impl DepCaches {
    /// A task run's repos as it starts: each repo's plan from its mirror, its cache chosen, all
    /// registered for the run's sandbox code. Sparse checkouts get nothing, and a run whose
    /// `shell` rule is Off installs nothing (a planning run's rule once its plan is approved: the
    /// installs are the runner's own work, and the agent needs them then). Never fails the run: a
    /// plan that can't be made is logged and left out.
    pub async fn open_for(
        self: &Arc<Self>,
        ctx: &RunContext,
        checkouts: &[Checkout],
        mirrors: Option<Arc<Mirrors>>,
        sandbox: RunSandbox<'_>,
        events: Arc<dyn Callbacks>,
    ) {
        let Some(mirrors) = mirrors else { return };
        if checkouts.is_empty() {
            return;
        }
        let installs =
            rule_for(&ToolRef::sandbox("shell", "shell"), ctx.rules_after_plan()) != Rule::Off;
        let mut plans = Vec::new();
        for checkout in checkouts.iter().filter(|checkout| !checkout.sparse) {
            let dir = folder_dir(sandbox.checkouts_in, &checkout.relative);
            let mirror = mirrors.path(&ctx.workspace.id, &checkout.repo);
            let input = PlanInput {
                workspace_id: &ctx.workspace.id,
                repo: &checkout.repo,
                base_branch: &checkout.base_branch,
                branch: &checkout.branch,
                dir: &dir,
                workdir: sandbox.workdir,
                image: sandbox.image,
                network: sandbox.network,
                registries: self.registry.is_some(),
                mirror: &mirror,
                home: mirrors.root(),
                provider: self.kind().name(),
            };
            match plan(&input).await {
                Ok(Some(plan)) => plans.push(plan),
                Ok(None) => {}
                Err(error) => tracing::warn!(
                    "Run {}: no dependency plan for {}: {error}",
                    ctx.run.id,
                    checkout.repo
                ),
            }
        }
        self.open_run(&ctx.run.id, plans, events, installs).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git_mirror::tests::{TempDir, sh};
    use crate::harness::{ApprovalDecision, ApprovalRequest};
    use crate::sandbox::testing::{FakeProvider, FakeSandbox};

    // --- Detection and the setup file ----------------------------------------------------------

    fn paths(list: &[&str]) -> Vec<String> {
        list.iter().map(|p| p.to_string()).collect()
    }

    #[test]
    fn finds_lockfiles_outside_vendored_folders_and_detects_one_install_per_folder() {
        let tree = paths(&[
            "README.md",
            "package.json",
            "package-lock.json",
            "pnpm-lock.yaml",
            "node_modules/left-pad/package-lock.json",
            "api/Cargo.lock",
            "api/target/Cargo.lock",
            "services/ml/requirements.txt",
            "services/ml/requirements-dev.txt",
            "services/ml/requirements.in",
            "tools/go.sum",
            "web/yarn.lock",
            "web/.yarnrc.yml",
            "a/b/c/d/e/package-lock.json",
            "a/b/c/d/e/f/package-lock.json",
            "vendor/gems/Gemfile.lock",
        ]);
        let found = find_lockfiles(&tree);
        assert_eq!(
            found,
            paths(&[
                "a/b/c/d/e/package-lock.json",
                "api/Cargo.lock",
                "package-lock.json",
                "pnpm-lock.yaml",
                "services/ml/requirements-dev.txt",
                "services/ml/requirements.txt",
                "tools/go.sum",
                "web/yarn.lock",
            ])
        );
        let hints = Hints {
            package_managers: HashMap::from([(
                String::new(),
                "pnpm@9.12.0+sha512.0123abcd".to_string(),
            )]),
            yarn_berry: HashSet::from(["web".to_string()]),
        };
        let detected = detect(&found, &hints);
        let commands: Vec<(&str, &str)> = detected
            .steps
            .iter()
            .map(|s| (s.folder.as_str(), s.label.as_str()))
            .collect();
        assert_eq!(
            commands,
            [
                ("", "pnpm install"),
                ("a/b/c/d/e", "npm ci"),
                ("api", "cargo build"),
                ("services/ml", "pip install"),
                ("tools", "go mod download"),
                ("web", "yarn install"),
            ]
        );
        // pnpm wins over package-lock.json in the same folder, through npx at its pinned version.
        assert_eq!(
            detected.steps[0].command,
            "if command -v pnpm >/dev/null 2>&1; then pnpm install --frozen-lockfile; else npx --yes pnpm@9.12.0 install --frozen-lockfile; fi"
        );
        assert_eq!(
            detected.steps[3].command,
            "python3 -m venv .venv && .venv/bin/pip install --disable-pip-version-check -r 'requirements-dev.txt' -r 'requirements.txt'"
        );
        assert_eq!(detected.steps[5].command, "yarn install --immutable");
        assert_eq!(
            detected.keep,
            paths(&[
                "**/node_modules",
                "a/b/c/d/e/**/node_modules",
                "api/target",
                "~/.cargo/registry",
                "~/.cargo/git",
                "services/ml/.venv",
                "~/go/pkg/mod",
                "web/**/node_modules",
                "web/.yarn/cache",
                "web/.yarn/unplugged",
                "web/.pnp.cjs",
                "web/.pnp.loader.mjs",
            ])
        );
    }

    #[test]
    fn pins_a_package_manager_only_to_a_plain_version() {
        let pin = |value: &str, tool: &str| pinned(Some(&value.to_string()), tool);
        assert_eq!(pin("pnpm@9.12.0", "pnpm").as_deref(), Some("pnpm@9.12.0"));
        assert_eq!(
            pin("yarn@4.5.1+sha224.ab", "yarn").as_deref(),
            Some("yarn@4.5.1")
        );
        assert_eq!(pin("pnpm@9.12.0", "yarn"), None);
        assert_eq!(pin("pnpm@latest; rm -rf /", "pnpm"), None);
        assert_eq!(pin("pnpm@", "pnpm"), None);
        assert_eq!(pinned(None, "pnpm"), None);
    }

    #[test]
    fn reads_the_setup_file_and_leaves_out_what_it_does_not_understand() {
        let text = "# How we install\n\nrun: corepack pnpm install --frozen-lockfile\nrun: pnpm --filter @acme/db generate\ncache: node_modules\ncache: packages/*/node_modules\ncache: ~/.cache/ms-playwright\ncache: apps/**/dist\ncache: ../outside\ncache: /etc\ncache: a b\nkey: .nvmrc\nkey: *.lock\ninstall: npm ci\nnot a setting\n";
        let setup = parse_setup(text, SETUP_FILE);
        assert!(!setup.off);
        assert_eq!(
            setup.run,
            [
                "corepack pnpm install --frozen-lockfile",
                "pnpm --filter @acme/db generate"
            ]
        );
        assert_eq!(
            setup.cache,
            [
                "node_modules",
                "packages/*/node_modules",
                "~/.cache/ms-playwright",
                "apps/**/dist"
            ]
        );
        assert_eq!(setup.key, [".nvmrc"]);
        assert_eq!(
            setup.warnings,
            [
                "cache: ../outside",
                "cache: /etc",
                "cache: a b",
                "key: *.lock",
                "install: npm ci",
                "not a setting"
            ]
        );
        assert!(parse_setup("# Not here\noff\n", SETUP_FILE).off);
        let agents = "# Acme app\n\nSome notes.\n\n```bash\nnpm test\n```\n\n```otterflo-setup\nrun: npm ci\ncache: node_modules\n```\n\n```otterflo-setup\nrun: second block\n```\n";
        let block = setup_block(agents).unwrap();
        assert_eq!(block, "run: npm ci\ncache: node_modules");
        assert_eq!(parse_setup(&block, AGENTS_FILE).run, ["npm ci"]);
        assert_eq!(setup_block("# No block\n```\nrun: x\n```\n"), None);
    }

    #[test]
    fn accepts_only_plain_relative_paths() {
        for good in [
            "node_modules",
            "packages/*/node_modules",
            "**/node_modules",
            "apps/web/**/node_modules",
            "~/.cache/ms-playwright",
            ".venv",
        ] {
            assert!(valid_path(good, true), "{good}");
        }
        for bad in [
            "",
            "/etc",
            "../x",
            "a/../b",
            "a//b",
            "a b",
            "~/**/x",
            "**/a/b",
            "a/**",
            "**/**/x",
            "$(whoami)",
            "x;rm",
            "~",
            "a/***/b",
        ] {
            assert!(!valid_path(bad, true), "{bad}");
        }
        assert!(valid_path(".nvmrc", false));
        assert!(!valid_path("*.lock", false));
        assert!(!valid_path("~/.npmrc", false));
    }

    // --- Keys and choices --------------------------------------------------------------------

    fn key() -> CacheKey {
        CacheKey {
            provider: "docker".into(),
            workspace_id: "ws-1".into(),
            repo: "acme/app".into(),
            base_branch: "main".into(),
            dir: "/workspace/app".into(),
            image: "otterflo-sandbox:opencode-2.3.2".into(),
            template: String::new(),
            network: "egress".into(),
            lock_hash: "abc".into(),
            steps: vec![Step {
                folder: String::new(),
                command: "npm ci".into(),
                label: "npm ci".into(),
            }],
            keep: vec!["**/node_modules".into()],
        }
    }

    #[test]
    fn the_key_changes_with_everything_the_install_depends_on_and_nothing_else() {
        let base = key();
        assert_eq!(base.id().len(), 24);
        assert_eq!(base.id(), key().id());
        type Change = Box<dyn Fn(&mut CacheKey)>;
        let changes: Vec<Change> = vec![
            Box::new(|k| k.provider = "e2b".into()),
            Box::new(|k| k.workspace_id = "ws-2".into()),
            Box::new(|k| k.repo = "acme/web".into()),
            Box::new(|k| k.base_branch = "develop".into()),
            Box::new(|k| k.dir = "/workspace/projects/app".into()),
            Box::new(|k| k.image = "otterflo-sandbox:opencode-2.3.3".into()),
            Box::new(|k| k.network = "none".into()),
            Box::new(|k| k.network = "registries".into()),
            Box::new(|k| k.template = "0123456789ab".into()),
            Box::new(|k| k.lock_hash = "abd".into()),
            Box::new(|k| k.steps[0].command = "npm install".into()),
            Box::new(|k| k.keep.push("~/.npm".into())),
        ];
        // Docker's keys have no template, and keep the ids they had before it was a part.
        assert!(!serde_json::to_string(&base).unwrap().contains("template"));
        let mut seen = HashSet::from([base.id()]);
        for change in changes {
            let mut changed = key();
            change(&mut changed);
            assert!(seen.insert(changed.id()), "{changed:?}");
        }
        // The lockfiles' hash doesn't depend on the order they were found in.
        let a = BTreeMap::from([
            ("pnpm-lock.yaml".to_string(), Some("11".to_string())),
            ("api/Cargo.lock".to_string(), None),
        ]);
        let mut b = BTreeMap::new();
        b.insert("api/Cargo.lock".to_string(), None);
        b.insert("pnpm-lock.yaml".to_string(), Some("11".to_string()));
        assert_eq!(lock_hash(&a), lock_hash(&b));
        b.insert("api/Cargo.lock".to_string(), Some("22".to_string()));
        assert_ne!(lock_hash(&a), lock_hash(&b));
        assert_eq!(
            build_network(SandboxNetwork::Internal, false),
            SandboxNetwork::None
        );
        // With the registry proxy, an internal run's build reaches the registries through it.
        assert_eq!(
            build_network(SandboxNetwork::Internal, true),
            SandboxNetwork::Internal
        );
        assert_eq!(network_name(SandboxNetwork::Internal), "registries");
        assert_eq!(
            build_network(SandboxNetwork::Egress, false),
            SandboxNetwork::Egress
        );
    }

    fn record(id: &str, state: CacheState, updated_at: i64) -> CacheRecord {
        CacheRecord {
            id: id.into(),
            workspace_id: "ws-1".into(),
            repo: "acme/app".into(),
            base_branch: "main".into(),
            dir: "/workspace/app".into(),
            image: "img".into(),
            network: "egress".into(),
            provider: "docker".into(),
            lock_hash: "lock".into(),
            state,
            name: format!("{NAME_PREFIX}{id}"),
            artifact: (state == CacheState::Ready).then(|| format!("{NAME_PREFIX}{id}")),
            owner: "runner-a".into(),
            commit: "c0ffee".into(),
            created_at: updated_at,
            updated_at,
            last_used_at: 0,
            size_bytes: None,
            build_ms: None,
            error: (state == CacheState::Failed).then(|| "npm ci failed (exit 1)".to_string()),
        }
    }

    #[test]
    fn chooses_a_ready_cache_waits_for_a_build_and_tries_a_failed_one_again_later() {
        let settings = CacheSettings::defaults(CacheKind::Docker);
        let now = 10_000_000_000;
        assert_eq!(
            choose(None, now, &settings),
            Choice::Install {
                queue: true,
                note: None
            }
        );
        let ready = record("a", CacheState::Ready, now - 1);
        assert_eq!(
            choose(Some(&ready), now, &settings),
            Choice::Ready(Box::new(ready.clone()))
        );
        let building = record("b", CacheState::Building, now - 60_000);
        assert!(matches!(
            choose(Some(&building), now, &settings),
            Choice::Install { queue: false, note: Some(note) } if note.contains("being built")
        ));
        let stuck = record("b", CacheState::Building, now - 2 * 3_600_000);
        assert_eq!(
            choose(Some(&stuck), now, &settings),
            Choice::Install {
                queue: true,
                note: None
            }
        );
        let failed = record("c", CacheState::Failed, now - 60_000);
        assert_eq!(
            choose(Some(&failed), now, &settings),
            Choice::Install {
                queue: false,
                note: Some(
                    "The dependency cache couldn't be built: npm ci failed (exit 1). It is tried again after 59 minutes."
                        .into()
                )
            }
        );
        let old_failure = record("c", CacheState::Failed, now - 3_600_001);
        assert_eq!(
            choose(Some(&old_failure), now, &settings),
            Choice::Install {
                queue: true,
                note: None
            }
        );
    }

    #[test]
    fn keeps_the_newest_caches_of_a_repo_and_removes_the_rest() {
        let settings = CacheSettings {
            keep: 2,
            ..CacheSettings::defaults(CacheKind::Docker)
        };
        let now = 10_000_000_000;
        let mut records = vec![
            record("old", CacheState::Ready, now - 50_000),
            record("used", CacheState::Ready, now - 90_000),
            record("new", CacheState::Ready, now - 10_000),
            record("newer", CacheState::Ready, now - 5_000),
            record("failed-now", CacheState::Failed, now - 1_000),
            record("failed-long-ago", CacheState::Failed, now - 7_200_000),
            record("stuck", CacheState::Building, now - 4 * 3_600_000),
        ];
        records[1].last_used_at = now - 100;
        let mut other_repo = record("web", CacheState::Ready, now - 99_000);
        other_repo.repo = "acme/web".into();
        let mut other_workspace = record("ws2", CacheState::Ready, now - 99_000);
        other_workspace.workspace_id = "ws-2".into();
        records.push(other_repo);
        records.push(other_workspace);
        let mut gone: Vec<String> = to_remove(&records, "ws-1", "acme/app", now, &settings)
            .into_iter()
            .map(|r| r.id)
            .collect();
        gone.sort();
        // "used" was used last, so it stays with the newest; the rest of the repo's go.
        assert_eq!(gone, ["failed-long-ago", "new", "old", "stuck"]);
    }

    #[test]
    fn keeps_dependency_paths_out_of_git_commits() {
        assert_eq!(
            exclude_line("**/node_modules").as_deref(),
            Some("node_modules/")
        );
        assert_eq!(
            exclude_line("apps/web/**/node_modules").as_deref(),
            Some("/apps/web/**/node_modules/")
        );
        assert_eq!(exclude_line("api/target").as_deref(), Some("/api/target"));
        assert_eq!(
            exclude_line("packages/*/node_modules").as_deref(),
            Some("/packages/*/node_modules")
        );
        assert_eq!(exclude_line("~/.cargo/registry"), None);
    }

    #[test]
    fn reads_settings_and_keeps_defaults_for_values_it_cannot_read() {
        let vars = HashMap::from([
            ("DEP_CACHE_KEEP", "5"),
            ("DEP_CACHE_BUILDS", "100"),
            ("DEP_CACHE_MAX_MB", "2048"),
            ("DEP_INSTALL_TIMEOUT_SECONDS", "soon"),
        ]);
        let settings = CacheSettings::from_vars(
            &|name| vars.get(name).map(|v| v.to_string()),
            CacheKind::E2b,
        );
        assert!(settings.enabled);
        assert_eq!(settings.keep, 5);
        assert_eq!(settings.builds, 1);
        assert_eq!(settings.max_bytes, 2048 * 1024 * 1024);
        assert_eq!(settings.install_timeout, Duration::from_secs(600));
        assert_eq!(
            CacheSettings::defaults(CacheKind::Docker).max_bytes,
            768 * 1024 * 1024
        );
        let off = CacheSettings::from_vars(
            &|name| (name == "DEP_CACHE").then(|| "off".to_string()),
            CacheKind::Docker,
        );
        assert!(!off.enabled);
    }

    // --- Plans from a mirror -----------------------------------------------------------------

    /// A bare repo standing in for the runner's mirror, made from `files` on `main`, and
    /// `branch_files` added on a task's branch.
    async fn mirror_with(
        dir: &Path,
        files: &[(&str, &str)],
        branch_files: &[(&str, &str)],
    ) -> PathBuf {
        let seed = dir.join("seed");
        std::fs::create_dir_all(&seed).unwrap();
        for (path, content) in files {
            let path = seed.join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, content).unwrap();
        }
        sh(
            &seed,
            "git init -q -b main && git add -A && git commit -q -m First",
        )
        .await;
        if !branch_files.is_empty() {
            sh(&seed, "git checkout -q -b otterflo/DEV-1-fix").await;
            for (path, content) in branch_files {
                let path = seed.join(path);
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                std::fs::write(path, content).unwrap();
            }
            sh(
                &seed,
                "git add -A && git commit -q -m Branch && git checkout -q main",
            )
            .await;
        }
        sh(dir, "git clone -q --mirror seed mirror.git").await;
        dir.join("mirror.git")
    }

    fn input<'a>(dir: &'a Path, mirror: &'a Path, network: SandboxNetwork) -> PlanInput<'a> {
        PlanInput {
            workspace_id: "ws-1",
            repo: "acme/app",
            base_branch: "main",
            branch: "otterflo/DEV-1-fix",
            dir: "/workspace/app",
            workdir: "/workspace",
            image: "otterflo-sandbox:opencode-2.3.2",
            network,
            registries: false,
            mirror,
            home: dir,
            provider: "docker",
        }
    }

    #[tokio::test]
    async fn plans_from_the_mirrors_base_branch_and_watches_the_task_branchs_lockfiles() {
        let dir = TempDir::new("deps-plan");
        let mirror = mirror_with(
            &dir.0,
            &[
                (
                    "package.json",
                    r#"{ "name": "app", "packageManager": "pnpm@9.1.0" }"#,
                ),
                ("pnpm-lock.yaml", "lockfileVersion: '9.0'\n"),
                (".nvmrc", "26\n"),
                (
                    ".otterflo/setup",
                    "cache: ~/.cache/ms-playwright\nkey: .nvmrc\nbogus line\n",
                ),
                ("src/index.ts", "export {};\n"),
            ],
            &[("api/Cargo.lock", "version = 4\n")],
        )
        .await;
        let plan = plan(&input(&dir.0, &mirror, SandboxNetwork::Internal))
            .await
            .unwrap()
            .expect("a plan");
        assert_eq!(plan.steps.len(), 1);
        assert!(plan.steps[0].command.contains("npx --yes pnpm@9.1.0"));
        assert_eq!(plan.keep, ["**/node_modules", "~/.cache/ms-playwright"]);
        assert_eq!(plan.watch, [".nvmrc", "api/Cargo.lock", "pnpm-lock.yaml"]);
        assert_eq!(plan.warnings, ["bogus line"]);
        assert_eq!(plan.setup_source.as_deref(), Some(SETUP_FILE));
        assert_eq!(plan.network, SandboxNetwork::None);
        assert_eq!(plan.key.network, "none");
        // The base branch has no Cargo.lock: it counts as missing in the key.
        let expected = lock_hash(&BTreeMap::from([
            (".nvmrc".to_string(), Some(sha256(b"26\n"))),
            ("api/Cargo.lock".to_string(), None),
            (
                "pnpm-lock.yaml".to_string(),
                Some(sha256(b"lockfileVersion: '9.0'\n")),
            ),
        ]));
        assert_eq!(plan.lock_hash, expected);
        assert_eq!(plan.key.lock_hash, expected);
        assert_eq!(plan.source.commit.len(), 40);
        assert_eq!(plan.source.files, 5);
        // The same repo with egress is another cache.
        let egress = super::plan(&input(&dir.0, &mirror, SandboxNetwork::Egress))
            .await
            .unwrap()
            .unwrap();
        assert_ne!(egress.id, plan.id);
    }

    #[tokio::test]
    async fn plans_nothing_for_a_repo_without_lockfiles_or_whose_setup_says_off() {
        let dir = TempDir::new("deps-none");
        let bare = mirror_with(&dir.0, &[("README.md", "# App\n")], &[]).await;
        assert_eq!(
            plan(&input(&dir.0, &bare, SandboxNetwork::Egress))
                .await
                .unwrap(),
            None
        );
        let dir = TempDir::new("deps-off");
        let off = mirror_with(
            &dir.0,
            &[
                ("package-lock.json", "{}"),
                ("AGENTS.md", "# App\n\n```otterflo-setup\noff\n```\n"),
            ],
            &[],
        )
        .await;
        assert_eq!(
            plan(&input(&dir.0, &off, SandboxNetwork::Egress))
                .await
                .unwrap(),
            None
        );
        let dir = TempDir::new("deps-run");
        let custom = mirror_with(
            &dir.0,
            &[(
                "AGENTS.md",
                "```otterflo-setup\nrun: make deps\ncache: deps\n```\n",
            )],
            &[],
        )
        .await;
        let planned = plan(&input(&dir.0, &custom, SandboxNetwork::Egress))
            .await
            .unwrap()
            .expect("a setup without lockfiles still installs");
        assert_eq!(planned.steps[0].command, "make deps");
        assert_eq!(planned.keep, ["deps"]);
        assert_eq!(planned.setup_source.as_deref(), Some(AGENTS_FILE));
        let missing = plan(&PlanInput {
            base_branch: "release",
            ..input(&dir.0, &custom, SandboxNetwork::Egress)
        })
        .await
        .unwrap_err();
        assert!(missing.contains("release"), "{missing}");
    }

    // --- Runs and builds, with fake sandboxes ---------------------------------------------------

    #[derive(Default)]
    struct Recorder {
        events: Mutex<Vec<HarnessEvent>>,
    }

    #[async_trait]
    impl Callbacks for Recorder {
        fn event(&self, event: HarnessEvent) {
            self.events.lock().unwrap().push(event);
        }

        async fn request_approval(&self, _request: ApprovalRequest) -> Option<ApprovalDecision> {
            None
        }
    }

    impl Recorder {
        /// The steps' (status, summary).
        fn finished(&self) -> Vec<(StepStatus, String)> {
            self.events
                .lock()
                .unwrap()
                .iter()
                .filter_map(|event| match event {
                    HarnessEvent::StepFinished {
                        status, summary, ..
                    } => Some((*status, summary.clone())),
                    _ => None,
                })
                .collect()
        }
    }

    /// What the fake sandboxes' scripts do: the install's exit code and words, and what the
    /// prune says it kept.
    #[derive(Clone)]
    struct Script {
        install_exit: i64,
        install_stderr: String,
        prune_out: String,
        restore_out: String,
        /// The install asks the registry proxy for github.com, as a git dependency would.
        asks_for_git: bool,
    }

    impl Default for Script {
        fn default() -> Self {
            Script {
                install_exit: 0,
                install_stderr: String::new(),
                prune_out: "kept 1\nsize 120\n".into(),
                restore_out: "restored\n".into(),
                asks_for_git: false,
            }
        }
    }

    /// A run's checkout in a fake sandbox, as `INSPECT` and `RECORD` see it.
    #[derive(Clone, Debug, Default)]
    struct FakeCheckout {
        git: bool,
        /// package-lock.json's content.
        lock: Option<String>,
        marker: Option<String>,
        exclude: Vec<String>,
        /// The cache's dependency paths are hidden (`PRESENT` says `missing`): a mount covers them.
        hidden: bool,
    }

    type Checkouts = Arc<Mutex<HashMap<String, FakeCheckout>>>;

    struct FakeBackend {
        kind: CacheKind,
        provider: FakeProvider,
        /// By sandbox id.
        checkouts: Checkouts,
        kept: Mutex<Vec<String>>,
        removed: Mutex<Vec<String>>,
        /// Commands the install script ran, in every sandbox.
        installs: Arc<Mutex<Vec<String>>>,
        /// Image names creating fails for, as a template E2B no longer has.
        missing: Mutex<HashSet<String>>,
    }

    impl FakeBackend {
        fn new(kind: CacheKind, script: Script) -> Arc<FakeBackend> {
            let installs: Arc<Mutex<Vec<String>>> = Arc::default();
            let checkouts: Checkouts = Arc::default();
            let provider = FakeProvider::default();
            let seen = installs.clone();
            let held = checkouts.clone();
            *provider.configure.lock().unwrap() = Box::new(move |sandbox: &FakeSandbox| {
                let script = script.clone();
                let seen = seen.clone();
                let (held, id) = (held.clone(), sandbox.id.clone());
                *sandbox.on_exec.lock().unwrap() = Some(Box::new(move |command, _options| {
                    let body = command.get(2).map(String::as_str).unwrap_or("");
                    let result = |code: i64, out: &str, err: &str| ExecResult {
                        exit_code: code,
                        stdout: out.as_bytes().to_vec(),
                        stderr: err.into(),
                        truncated: false,
                    };
                    if command.first().map(String::as_str) == Some("du") {
                        return Some(result(0, "10\t/workspace\n", ""));
                    }
                    if command.first().map(String::as_str) != Some("sh") {
                        return None;
                    }
                    Some(match body {
                        PRESENT => {
                            let checkout =
                                held.lock().unwrap().get(&id).cloned().unwrap_or_default();
                            result(
                                0,
                                if checkout.hidden {
                                    "missing\n"
                                } else {
                                    "present\n"
                                },
                                "",
                            )
                        }
                        INSPECT => {
                            let checkout =
                                held.lock().unwrap().get(&id).cloned().unwrap_or_default();
                            let mut out = format!(
                                "git {}\nmarker {}\n",
                                if checkout.git { "yes" } else { "no" },
                                checkout.marker.as_deref().unwrap_or("-")
                            );
                            if let Some(lock) = &checkout.lock
                                && command[5..].iter().any(|p| p == "package-lock.json")
                            {
                                out.push_str(&format!(
                                    "{}  package-lock.json\0",
                                    sha256(lock.as_bytes())
                                ));
                            }
                            result(0, &out, "")
                        }
                        RECORD => {
                            let mut held = held.lock().unwrap();
                            let checkout = held.entry(id.clone()).or_default();
                            if checkout.git {
                                for line in &command[6..] {
                                    if !checkout.exclude.contains(line) {
                                        checkout.exclude.push(line.clone());
                                    }
                                }
                                if !command[5].is_empty() {
                                    checkout.marker = Some(command[5].clone());
                                }
                            }
                            result(0, "", "")
                        }
                        INSTALL => {
                            seen.lock().unwrap().push(command[4].clone());
                            // A git dependency, with the registry proxy's variables: the proxy is
                            // asked for its host, and refuses it.
                            if script.asks_for_git
                                && let Some(proxy) = _options.env.get("HTTPS_PROXY")
                            {
                                // Blocking, as a real install is: its worker's other tasks
                                // (the proxy's) move to another thread meanwhile.
                                tokio::task::block_in_place(|| {
                                    connect_through(proxy, "github.com:443")
                                });
                            }
                            result(script.install_exit, "", &script.install_stderr)
                        }
                        UNPACK => result(0, "", ""),
                        PRUNE => result(0, &script.prune_out, ""),
                        RESTORE => result(0, &script.restore_out, ""),
                        _ => result(0, "", ""),
                    })
                }));
            });
            Arc::new(FakeBackend {
                kind,
                provider,
                checkouts,
                kept: Mutex::default(),
                removed: Mutex::default(),
                installs,
                missing: Mutex::default(),
            })
        }
    }

    #[async_trait]
    impl CacheBackend for FakeBackend {
        fn kind(&self) -> CacheKind {
            self.kind
        }

        async fn create(&self, options: CreateOptions) -> Result<Arc<dyn Sandbox>, SandboxError> {
            self.provider.create(options).await
        }

        async fn keep(&self, _sandbox: &dyn Sandbox, name: &str) -> Result<String, SandboxError> {
            self.kept.lock().unwrap().push(name.to_string());
            Ok(match self.kind {
                CacheKind::Docker => name.to_string(),
                CacheKind::E2b => format!("acme-team/{name}:default"),
            })
        }

        async fn remove(&self, artifact: Option<&str>, name: &str) -> Result<(), SandboxError> {
            self.removed
                .lock()
                .unwrap()
                .push(artifact.unwrap_or(name).to_string());
            Ok(())
        }
    }

    /// The backend as the provider a run's sandbox code is given.
    #[async_trait]
    impl SandboxProvider for FakeBackend {
        async fn create(&self, options: CreateOptions) -> Result<Arc<dyn Sandbox>, SandboxError> {
            if self.missing.lock().unwrap().contains(&options.image) {
                return Err(SandboxError::new(
                    ErrorCode::ImageMissing,
                    format!(
                        "The E2B template {} is not in this E2B team.",
                        options.image
                    ),
                ));
            }
            self.provider.create(options).await
        }

        async fn connect(&self, id: &str) -> Result<Arc<dyn Sandbox>, SandboxError> {
            self.provider.connect(id).await
        }

        fn capabilities(&self) -> crate::sandbox::ProviderCapabilities {
            self.provider.capabilities()
        }
    }

    const LOCK: &str = "{\"lockfileVersion\": 3}\n";

    /// A plan for a repo checked out at /workspace/app with a package-lock.json, built from a
    /// real bare repo (builds read it).
    /// `CONNECT target` through a proxy address with user info, as a package manager sends it.
    fn connect_through(proxy: &str, target: &str) -> String {
        use std::io::{Read, Write};
        let url = reqwest::Url::parse(proxy).unwrap();
        let auth = base64::Engine::encode(
            &base64::engine::general_purpose::STANDARD,
            format!("{}:{}", url.username(), url.password().unwrap_or_default()),
        );
        let mut stream =
            std::net::TcpStream::connect((url.host_str().unwrap(), url.port().unwrap())).unwrap();
        write!(
            stream,
            "CONNECT {target} HTTP/1.1\r\nHost: {target}\r\nProxy-Authorization: Basic {auth}\r\n\r\n"
        )
        .unwrap();
        let mut answer = [0u8; 256];
        let n = stream.read(&mut answer).unwrap_or(0);
        String::from_utf8_lossy(&answer[..n]).into_owned()
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn an_internal_install_goes_through_the_registry_proxy_and_names_what_it_refused() {
        let dir = TempDir::new("deps-registry");
        let mut plan = node_plan(&dir.0).await;
        plan.network = SandboxNetwork::Internal;
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let proxy = Arc::new(
            crate::registry_proxy::RegistryProxy::start(
                crate::registry_proxy::RegistryProxyOptions {
                    host: "127.0.0.1".into(),
                    port,
                    public_url: format!("http://127.0.0.1:{port}"),
                    no_proxy: vec![],
                    connect_to: HashMap::new(),
                },
            )
            .await
            .unwrap(),
        );
        let backend = FakeBackend::new(
            CacheKind::Docker,
            Script {
                install_exit: 1,
                install_stderr: "npm error code E403".into(),
                asks_for_git: true,
                ..Script::default()
            },
        );
        let store = Arc::new(MemoryCacheStore::default());
        let caches = Arc::new(
            DepCaches::new(
                backend.clone(),
                store,
                CacheSettings::defaults(CacheKind::Docker),
                "runner-a",
            )
            .with_registry(Some(proxy.clone())),
        );
        let events = Arc::new(Recorder::default());
        let run = run_id();
        crate::registry_proxy::register(&run, proxy.open(&run).env);
        caches
            .open_run(&run, vec![plan.clone()], events.clone(), true)
            .await;
        let sandbox = create(backend.as_ref(), &run, sandbox_options())
            .await
            .unwrap();
        check_out(&backend, &backend.provider.sandbox(), LOCK);
        prepare(sandbox.as_ref(), &run, &CancellationToken::new()).await;
        let (status, summary) = events.finished()[0].clone();
        assert_eq!(status, StepStatus::Error);
        assert!(
            summary
                .contains("The sandbox reaches package registries only, and github.com isn't one"),
            "{summary}"
        );
        assert!(
            summary.contains("The agent can install them itself."),
            "{summary}"
        );
        assert_eq!(proxy.refused(&run), ["github.com"]);
        crate::registry_proxy::forget(&run);
        proxy.close(&run);
        forget(&run);

        // The build it queued, for an internal run, reaches the registries with a token of its
        // own, closed after: the proxy's refusal is in why it failed.
        caches.wait_builds().await;
        let record = caches
            .store()
            .get(&plan.id)
            .await
            .unwrap()
            .expect("a record");
        let reason = record.error.unwrap_or_default();
        assert!(reason.contains("github.com isn't one"), "{reason}");
        let owner = format!("build:{}", plan.id);
        assert!(
            proxy.refused(&owner).is_empty(),
            "the build's token is closed"
        );
        let build_env = backend.provider.created.lock().unwrap().len();
        assert_eq!(build_env, 2, "the run's sandbox and the build's");
    }

    async fn node_plan(dir: &Path) -> Plan {
        let mirror = mirror_with(
            dir,
            &[("package.json", "{}"), ("package-lock.json", LOCK)],
            &[],
        )
        .await;
        plan(&input(dir, &mirror, SandboxNetwork::Egress))
            .await
            .unwrap()
            .unwrap()
    }

    fn caches(backend: Arc<FakeBackend>) -> (Arc<DepCaches>, Arc<MemoryCacheStore>) {
        let store = Arc::new(MemoryCacheStore::default());
        let caches = Arc::new(DepCaches::new(
            backend,
            store.clone(),
            CacheSettings {
                keep: 2,
                ..CacheSettings::defaults(CacheKind::Docker)
            },
            "runner-a",
        ));
        (caches, store)
    }

    fn run_id() -> String {
        format!("run-{}", uuid::Uuid::new_v4())
    }

    fn sandbox_options() -> CreateOptions {
        CreateOptions {
            image: "otterflo-sandbox:opencode-2.3.2".into(),
            network: Some(SandboxNetwork::Egress),
            workdir: Some("/workspace".into()),
            ..Default::default()
        }
    }

    /// The run's checkout in a sandbox, as `git_worktree::check_out` leaves it.
    fn check_out(backend: &FakeBackend, sandbox: &FakeSandbox, lock: &str) {
        backend.checkouts.lock().unwrap().insert(
            sandbox.id.clone(),
            FakeCheckout {
                git: true,
                lock: Some(lock.to_string()),
                marker: None,
                exclude: vec!["# git ls-files --others".into(), "/AGENTS.md".into()],
                hidden: false,
            },
        );
    }

    fn checkout_of(backend: &FakeBackend, sandbox: &FakeSandbox) -> FakeCheckout {
        backend.checkouts.lock().unwrap()[&sandbox.id].clone()
    }

    fn ready_record(plan: &Plan, kind: CacheKind) -> CacheRecord {
        let mut record = CacheRecord::for_plan(plan, "runner-b", now_ms() - 60_000);
        record.state = CacheState::Ready;
        record.artifact = Some(match kind {
            CacheKind::Docker => record.name.clone(),
            CacheKind::E2b => format!("acme-team/{}:default", record.name),
        });
        record
    }

    #[tokio::test]
    async fn a_first_run_installs_in_its_sandbox_and_queues_a_build_for_the_next() {
        let dir = TempDir::new("deps-first");
        let plan = node_plan(&dir.0).await;
        let backend = FakeBackend::new(CacheKind::Docker, Script::default());
        let (caches, store) = caches(backend.clone());
        let events = Arc::new(Recorder::default());
        let run = run_id();
        caches
            .open_run(&run, vec![plan.clone()], events.clone(), true)
            .await;
        assert!(!starts_from_cache(&run));
        let sandbox = create(backend.as_ref(), &run, sandbox_options())
            .await
            .unwrap();
        let fake = backend.provider.sandbox();
        assert!(
            backend.provider.created.lock().unwrap()[0]
                .0
                .volumes
                .is_empty()
        );
        check_out(&backend, &fake, LOCK);
        prepare(sandbox.as_ref(), &run, &CancellationToken::new()).await;
        let finished = events.finished();
        assert_eq!(finished.len(), 1);
        assert_eq!(finished[0].0, StepStatus::Ok);
        assert!(
            finished[0].1.starts_with("Installed in ")
                && finished[0]
                    .1
                    .ends_with("(npm ci). No cache yet: one is being built for the next runs."),
            "{}",
            finished[0].1
        );
        assert!(matches!(
            &events.events.lock().unwrap()[0],
            HarnessEvent::StepStarted { name, server, title, .. }
                if name == STEP_TOOL && server == STEP_SERVER && title == "Install dependencies for acme/app"
        ));
        assert_eq!(
            backend.installs.lock().unwrap()[0],
            "npm ci --no-audit --no-fund"
        );
        // What is installed is recorded, and kept out of git's commits.
        let checkout = checkout_of(&backend, &fake);
        let marker: Marker = serde_json::from_str(checkout.marker.as_deref().unwrap()).unwrap();
        assert_eq!(marker.lock_hash, plan.lock_hash);
        assert_eq!(
            checkout.exclude,
            ["# git ls-files --others", "/AGENTS.md", "node_modules/"]
        );
        // The build ran in a sandbox of its own, with the cache's volume as its workdir.
        caches.wait_builds().await;
        let built = store.get(&plan.id).await.unwrap().expect("a record");
        assert_eq!(built.state, CacheState::Ready, "{:?}", built.error);
        assert_eq!(built.artifact.as_deref(), Some(built.name.as_str()));
        assert_eq!(built.size_bytes, Some(120 * 1024));
        let (options, build) = backend.provider.created.lock().unwrap()[1].clone();
        assert_eq!(options.network, Some(SandboxNetwork::Egress));
        assert_eq!(
            options.volumes,
            [VolumeMount {
                name: built.name.clone(),
                target: "/workspace".into(),
                read_only: false,
                labels: BTreeMap::from([
                    (DEPS_LABEL.to_string(), plan.id.clone()),
                    ("dev.otterflo.deps.repo".to_string(), "acme/app".to_string()),
                ]),
            }]
        );
        assert_eq!(
            options.labels.get(BUILD_LABEL).map(String::as_str),
            Some(plan.id.as_str())
        );
        assert!(build.is_stopped());
        // Its environment holds nothing of the run's: no tokens, no secrets.
        assert!(options.env.is_empty());
        forget(&run);
    }

    #[tokio::test]
    async fn a_run_with_a_ready_cache_restores_it_and_installs_nothing_while_the_lockfiles_match() {
        let dir = TempDir::new("deps-ready");
        let plan = node_plan(&dir.0).await;
        let backend = FakeBackend::new(CacheKind::Docker, Script::default());
        let (caches, store) = caches(backend.clone());
        store
            .put(&ready_record(&plan, CacheKind::Docker))
            .await
            .unwrap();
        let events = Arc::new(Recorder::default());
        let run = run_id();
        caches
            .open_run(&run, vec![plan.clone()], events.clone(), true)
            .await;
        assert!(starts_from_cache(&run));
        let sandbox = create(backend.as_ref(), &run, sandbox_options())
            .await
            .unwrap();
        let options = backend.provider.created.lock().unwrap()[0].0.clone();
        assert_eq!(options.image, "otterflo-sandbox:opencode-2.3.2");
        assert_eq!(options.volumes.len(), 1);
        assert_eq!(options.volumes[0].target, "/opt/otterflo/deps/0");
        assert!(options.volumes[0].read_only);
        check_out(&backend, &backend.provider.sandbox(), LOCK);
        prepare(sandbox.as_ref(), &run, &CancellationToken::new()).await;
        let finished = events.finished();
        assert!(
            finished[0]
                .1
                .starts_with("Restored from the dependency cache in "),
            "{}",
            finished[0].1
        );
        assert!(backend.installs.lock().unwrap().is_empty());
        // Its restore copied from the volume to the checkout's own path.
        let execs = backend.provider.sandbox().execs.lock().unwrap().clone();
        let restore = execs
            .iter()
            .find(|c| c.get(2).map(String::as_str) == Some(RESTORE))
            .unwrap();
        assert_eq!(
            &restore[4..],
            [
                "/opt/otterflo/deps/0/.otterflo-deps",
                "/opt/otterflo/deps/0/app",
                "/workspace/app"
            ]
        );
        // Used now, so the cleanup keeps it; and no build was queued.
        let used = store.get(&plan.id).await.unwrap().unwrap();
        assert!(used.last_used_at > now_ms() - 10_000);
        caches.wait_builds().await;
        assert_eq!(backend.provider.created.lock().unwrap().len(), 1);
        forget(&run);
    }

    #[tokio::test]
    async fn a_task_branch_with_other_lockfiles_installs_on_top_of_the_cache() {
        let dir = TempDir::new("deps-stale");
        let plan = node_plan(&dir.0).await;
        let backend = FakeBackend::new(CacheKind::Docker, Script::default());
        let (caches, store) = caches(backend.clone());
        store
            .put(&ready_record(&plan, CacheKind::Docker))
            .await
            .unwrap();
        let events = Arc::new(Recorder::default());
        let run = run_id();
        caches
            .open_run(&run, vec![plan], events.clone(), true)
            .await;
        let sandbox = create(backend.as_ref(), &run, sandbox_options())
            .await
            .unwrap();
        check_out(
            &backend,
            &backend.provider.sandbox(),
            "{\"lockfileVersion\": 3, \"changed\": true}\n",
        );
        prepare(sandbox.as_ref(), &run, &CancellationToken::new()).await;
        let finished = events.finished();
        assert!(
            finished[0].1.starts_with(
                "Restored from the dependency cache, then installed again because the lockfiles differ from the cache's (npm ci, "
            ),
            "{}",
            finished[0].1
        );
        assert_eq!(backend.installs.lock().unwrap().len(), 1);
        forget(&run);
    }

    #[tokio::test]
    async fn a_sessions_later_run_finds_its_dependencies_installed() {
        let dir = TempDir::new("deps-session");
        let plan = node_plan(&dir.0).await;
        let backend = FakeBackend::new(CacheKind::Docker, Script::default());
        let (caches, _) = caches(backend.clone());
        let first = run_id();
        let events = Arc::new(Recorder::default());
        caches
            .open_run(&first, vec![plan.clone()], events.clone(), true)
            .await;
        let sandbox = create(backend.as_ref(), &first, sandbox_options())
            .await
            .unwrap();
        check_out(&backend, &backend.provider.sandbox(), LOCK);
        prepare(sandbox.as_ref(), &first, &CancellationToken::new()).await;
        forget(&first);
        // The session's next run reuses the sandbox: nothing is installed again.
        let second = run_id();
        let later = Arc::new(Recorder::default());
        caches
            .open_run(&second, vec![plan.clone()], later.clone(), true)
            .await;
        prepare(sandbox.as_ref(), &second, &CancellationToken::new()).await;
        assert_eq!(
            later.finished(),
            [(
                StepStatus::Ok,
                "Already installed in this task's session.".to_string()
            )]
        );
        assert_eq!(backend.installs.lock().unwrap().len(), 1);
        caches.wait_builds().await;
        forget(&second);
    }

    #[tokio::test]
    async fn a_run_whose_shell_rule_is_off_installs_nothing_and_builds_nothing() {
        let dir = TempDir::new("deps-off-rule");
        let plan = node_plan(&dir.0).await;
        let backend = FakeBackend::new(CacheKind::Docker, Script::default());
        let (caches, store) = caches(backend.clone());
        let events = Arc::new(Recorder::default());
        let run = run_id();
        caches
            .open_run(&run, vec![plan.clone()], events.clone(), false)
            .await;
        let sandbox = create(backend.as_ref(), &run, sandbox_options())
            .await
            .unwrap();
        check_out(&backend, &backend.provider.sandbox(), LOCK);
        prepare(sandbox.as_ref(), &run, &CancellationToken::new()).await;
        assert_eq!(
            events.finished(),
            [(
                StepStatus::Ok,
                "Not installed: the shell rule is Off for this run.".to_string()
            )]
        );
        caches.wait_builds().await;
        assert!(backend.installs.lock().unwrap().is_empty());
        assert!(store.get(&plan.id).await.unwrap().is_none());
        forget(&run);
    }

    #[tokio::test]
    async fn a_failed_install_is_an_error_step_and_never_fails_the_run() {
        let dir = TempDir::new("deps-fail");
        let plan = node_plan(&dir.0).await;
        let backend = FakeBackend::new(
            CacheKind::Docker,
            Script {
                install_exit: 1,
                install_stderr: "npm ERR! code ETARGET\nnpm ERR! notarget No matching version found for is-number@99.0.0.\n".into(),
                ..Script::default()
            },
        );
        let (caches, store) = caches(backend.clone());
        let events = Arc::new(Recorder::default());
        let run = run_id();
        caches
            .open_run(&run, vec![plan.clone()], events.clone(), true)
            .await;
        let sandbox = create(backend.as_ref(), &run, sandbox_options())
            .await
            .unwrap();
        check_out(&backend, &backend.provider.sandbox(), LOCK);
        prepare(sandbox.as_ref(), &run, &CancellationToken::new()).await;
        let finished = events.finished();
        assert_eq!(finished[0].0, StepStatus::Error);
        assert_eq!(
            finished[0].1,
            "npm ci failed (exit 1): npm ERR! code ETARGET npm ERR! notarget No matching version found for is-number@99.0.0. The agent can install them itself. A cache is being built for the next runs."
        );
        // Nothing is recorded as installed, so the next run tries again.
        assert!(
            checkout_of(&backend, &backend.provider.sandbox())
                .marker
                .is_none()
        );
        // The build failed the same way: its record says why, and its volume went.
        caches.wait_builds().await;
        let failed = store.get(&plan.id).await.unwrap().unwrap();
        assert_eq!(failed.state, CacheState::Failed);
        assert!(
            failed
                .error
                .as_deref()
                .unwrap()
                .starts_with("npm ci failed (exit 1): ")
        );
        assert_eq!(
            *backend.removed.lock().unwrap(),
            std::slice::from_ref(&failed.name)
        );
        // The next run installs, says why there is no cache, and queues nothing.
        let next = run_id();
        let later = Arc::new(Recorder::default());
        caches
            .open_run(&next, vec![plan], later.clone(), true)
            .await;
        let sandbox = create(backend.as_ref(), &next, sandbox_options())
            .await
            .unwrap();
        let next_sandbox = backend.provider.created.lock().unwrap()[2].1.clone();
        check_out(&backend, &next_sandbox, LOCK);
        prepare(sandbox.as_ref(), &next, &CancellationToken::new()).await;
        let summary = later.finished()[0].1.clone();
        assert!(
            summary.contains("The dependency cache couldn't be built: npm ci failed (exit 1): ")
                && summary.contains("It is tried again after "),
            "{summary}"
        );
        caches.wait_builds().await;
        assert_eq!(backend.provider.created.lock().unwrap().len(), 3);
        forget(&run);
        forget(&next);
    }

    #[tokio::test]
    async fn without_the_internet_an_install_gives_up_at_once_and_says_why() {
        let offline = install_env(SandboxNetwork::None);
        assert_eq!(
            offline.get("npm_config_fetch_retries").map(String::as_str),
            Some("0")
        );
        assert_eq!(
            offline.get("CARGO_NET_RETRY").map(String::as_str),
            Some("0")
        );
        assert!(!install_env(SandboxNetwork::Egress).contains_key("npm_config_fetch_retries"));
        let dir = TempDir::new("deps-offline");
        let mirror = mirror_with(
            &dir.0,
            &[("package.json", "{}"), ("package-lock.json", LOCK)],
            &[],
        )
        .await;
        let plan = plan(&input(&dir.0, &mirror, SandboxNetwork::Internal))
            .await
            .unwrap()
            .unwrap();
        let backend = FakeBackend::new(
            CacheKind::Docker,
            Script {
                install_exit: 1,
                install_stderr: "npm error code ENOTFOUND".into(),
                ..Script::default()
            },
        );
        let (caches, _) = caches(backend.clone());
        let events = Arc::new(Recorder::default());
        let run = run_id();
        caches
            .open_run(&run, vec![plan], events.clone(), true)
            .await;
        let sandbox = create(backend.as_ref(), &run, sandbox_options())
            .await
            .unwrap();
        check_out(&backend, &backend.provider.sandbox(), LOCK);
        prepare(sandbox.as_ref(), &run, &CancellationToken::new()).await;
        let (status, summary) = events.finished()[0].clone();
        assert_eq!(status, StepStatus::Error);
        assert!(
            summary.starts_with("npm ci failed (exit 1): npm error code ENOTFOUND. The sandbox has no internet for this run, so nothing could be downloaded."),
            "{summary}"
        );
        caches.wait_builds().await;
        forget(&run);
    }

    fn task_context(run: &str, rules: Value) -> RunContext {
        let body = serde_json::json!({
            "run": { "id": run, "agent": { "id": "opencode", "name": "OpenCode", "harness": "opencode" }, "status": "queued" },
            "instruction": "Work on DEV-1",
            "model": { "provider": "anthropic", "id": "m", "apiKey": null, "baseUrl": null },
            "mcp": { "url": "http://api:4302/mcp", "token": "ofr_test" },
            "rules": rules, "budget": { "maxCostCents": 100, "maxMinutes": 10 },
            "person": { "userId": "u1", "name": "Alex Morgan" }, "workspace": { "id": "ws-1", "name": "Acme" },
            "folder": "/Engineering",
        });
        RunContext::parse(body.to_string().as_bytes()).unwrap()
    }

    fn checkout(relative: &str, sparse: bool) -> Checkout {
        Checkout {
            mount_id: "4c1f8f4e-1111-4000-8000-000000000001".into(),
            relative: relative.into(),
            repo: "acme/app".into(),
            base_branch: "main".into(),
            branch: "otterflo/DEV-1-fix".into(),
            branch_made: true,
            report: Default::default(),
            url: "http://models.otterflo.internal:4311/acme/app.git".into(),
            token: "ofg_test".into(),
            author_name: "OpenCode for Alex Morgan".into(),
            author_email: "agents@otterflo.invalid".into(),
            commit_message: "DEV-1 Fix".into(),
            sparse,
            server: None,
        }
    }

    #[tokio::test]
    async fn a_task_run_plans_its_repos_from_the_mirrors_at_their_paths() {
        let dir = TempDir::new("deps-open");
        let mirrors = Arc::new(Mirrors::new(dir.0.join("mirrors"), Duration::from_secs(10)));
        let path = mirrors.path("ws-1", "acme/app");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let seed = mirror_with(
            &dir.0,
            &[("package.json", "{}"), ("package-lock.json", LOCK)],
            &[],
        )
        .await;
        std::fs::rename(&seed, &path).unwrap();
        let backend = FakeBackend::new(CacheKind::Docker, Script::default());
        let (caches, _) = caches(backend.clone());
        let sandbox = RunSandbox {
            image: "otterflo-sandbox:opencode-2.3.2",
            workdir: "/workspace",
            checkouts_in: "/workspace",
            network: SandboxNetwork::Egress,
        };
        let run = run_id();
        caches
            .open_for(
                &task_context(&run, serde_json::json!({})),
                &[checkout("projects/app", false), checkout("huge", true)],
                Some(mirrors.clone()),
                sandbox,
                Arc::new(Recorder::default()),
            )
            .await;
        let deps = of_run(&run).expect("registered");
        assert!(deps.installs);
        assert_eq!(deps.repos.len(), 1, "the sparse checkout gets nothing");
        assert_eq!(deps.repos[0].plan.dir, "/workspace/projects/app");
        assert_eq!(deps.repos[0].plan.key.workspace_id, "ws-1");
        forget(&run);
        // A run whose shell rule is Off restores only.
        let off = run_id();
        caches
            .open_for(
                &task_context(&off, serde_json::json!({ "shell": "off" })),
                &[checkout("", false)],
                Some(mirrors.clone()),
                sandbox,
                Arc::new(Recorder::default()),
            )
            .await;
        let deps = of_run(&off).expect("registered");
        assert!(!deps.installs);
        assert_eq!(deps.repos[0].plan.dir, "/workspace");
        forget(&off);
        // A planning run's shell is Off only until its plan is approved (contracts/agent-runs.md,
        // "Plan first"): it installs, as the agent will need its dependencies then.
        for (approved, installs) in [("allowed", true), ("off", false)] {
            let planning = run_id();
            let mut ctx = task_context(&planning, serde_json::json!({ "shell": "off" }));
            ctx.plan = Some(crate::protocol::PlanContext {
                status: "planning".into(),
                rules: serde_json::from_value(serde_json::json!({ "shell": approved })).unwrap(),
            });
            caches
                .open_for(
                    &ctx,
                    &[checkout("", false)],
                    Some(mirrors.clone()),
                    sandbox,
                    Arc::new(Recorder::default()),
                )
                .await;
            assert_eq!(of_run(&planning).expect("registered").installs, installs);
            forget(&planning);
        }
    }

    #[tokio::test]
    async fn on_e2b_a_run_starts_from_the_snapshot_and_without_it_when_it_is_gone() {
        let dir = TempDir::new("deps-e2b");
        let mut plan = node_plan(&dir.0).await;
        plan.key.provider = "e2b".into();
        let backend = FakeBackend::new(CacheKind::E2b, Script::default());
        let store = Arc::new(MemoryCacheStore::default());
        let caches = Arc::new(DepCaches::new(
            backend.clone(),
            store.clone(),
            CacheSettings::defaults(CacheKind::E2b),
            "runner-a",
        ));
        let record = ready_record(&plan, CacheKind::E2b);
        store.put(&record).await.unwrap();
        let events = Arc::new(Recorder::default());
        let run = run_id();
        caches
            .open_run(&run, vec![plan.clone()], events.clone(), true)
            .await;
        let sandbox = create(backend.as_ref(), &run, sandbox_options())
            .await
            .unwrap();
        let options = backend.provider.created.lock().unwrap()[0].0.clone();
        assert_eq!(options.image, record.artifact.clone().unwrap());
        assert!(options.volumes.is_empty());
        // The snapshot holds the dependencies at their places: nothing is copied or installed.
        check_out(&backend, &backend.provider.sandbox(), LOCK);
        prepare(sandbox.as_ref(), &run, &CancellationToken::new()).await;
        assert!(
            events.finished()[0]
                .1
                .starts_with("Restored from the dependency cache in ")
        );
        let execs = backend.provider.sandbox().execs.lock().unwrap().clone();
        assert!(
            !execs
                .iter()
                .any(|c| c.get(2).map(String::as_str) == Some(RESTORE))
        );
        forget(&run);

        // A snapshot E2B no longer has: the sandbox starts from the agent's template instead.
        backend
            .missing
            .lock()
            .unwrap()
            .insert(record.artifact.clone().unwrap());
        let next = run_id();
        let later = Arc::new(Recorder::default());
        caches
            .open_run(&next, vec![plan.clone()], later.clone(), true)
            .await;
        let sandbox = create(backend.as_ref(), &next, sandbox_options())
            .await
            .unwrap();
        let fresh = backend.provider.created.lock().unwrap()[1].clone();
        assert_eq!(fresh.0.image, "otterflo-sandbox:opencode-2.3.2");
        check_out(&backend, &fresh.1, LOCK);
        prepare(sandbox.as_ref(), &next, &CancellationToken::new()).await;
        let summary = later.finished()[0].1.clone();
        assert!(summary.starts_with("Installed in "), "{summary}");
        assert!(
            summary.contains("The dependency cache could not be used (The E2B template"),
            "{summary}"
        );
        assert!(store.get(&plan.id).await.unwrap().is_none());
        forget(&next);

        // A snapshot whose files something covers isn't counted as restored: it installs again.
        backend.missing.lock().unwrap().clear();
        store.put(&record).await.unwrap();
        let covered = run_id();
        let heard = Arc::new(Recorder::default());
        caches
            .open_run(&covered, vec![plan.clone()], heard.clone(), true)
            .await;
        let sandbox = create(backend.as_ref(), &covered, sandbox_options())
            .await
            .unwrap();
        let made = backend.provider.created.lock().unwrap()[2].clone();
        assert_eq!(made.0.image, record.artifact.clone().unwrap());
        check_out(&backend, &made.1, LOCK);
        backend
            .checkouts
            .lock()
            .unwrap()
            .get_mut(&made.1.id)
            .unwrap()
            .hidden = true;
        prepare(sandbox.as_ref(), &covered, &CancellationToken::new()).await;
        let summary = heard.finished()[0].1.clone();
        assert!(summary.starts_with("Installed in "), "{summary}");
        assert!(
            summary.contains("The dependency cache's files weren't in the sandbox."),
            "{summary}"
        );
        forget(&covered);
    }

    #[tokio::test]
    async fn a_build_keeps_the_newest_caches_of_the_repo_and_respects_another_runners_lock() {
        let dir = TempDir::new("deps-build");
        let plan = node_plan(&dir.0).await;
        let backend = FakeBackend::new(CacheKind::Docker, Script::default());
        let (caches, store) = caches(backend.clone());
        let now = now_ms();
        for (id, age) in [("older", 90_000), ("old", 60_000)] {
            store
                .put(&record(id, CacheState::Ready, now - age))
                .await
                .unwrap();
        }
        let report = caches.build(&plan).await.unwrap().expect("built");
        assert_eq!(report.size_bytes, 120 * 1024);
        assert_eq!(
            *backend.kept.lock().unwrap(),
            [format!("{NAME_PREFIX}{}", plan.id)]
        );
        // Two are kept (DEP_CACHE_KEEP=2 here): the new one and "old".
        assert_eq!(*backend.removed.lock().unwrap(), ["otterflo-deps-older"]);
        assert!(store.get("older").await.unwrap().is_none());
        assert!(store.get("old").await.unwrap().is_some());
        // The build's commands: the repo unpacked at the checkout's path, then the prune with
        // the plan's paths.
        let build = backend.provider.sandbox();
        let execs = build.execs.lock().unwrap().clone();
        let prune = execs
            .iter()
            .find(|c| c.get(2).map(String::as_str) == Some(PRUNE))
            .unwrap();
        assert_eq!(
            &prune[4..],
            [
                "docker",
                "/workspace/app",
                "/workspace/.otterflo-deps",
                HOME_BEFORE,
                "/workspace",
                "**/node_modules"
            ]
        );
        let tar = build.files.lock().unwrap().get(SOURCE_TAR).cloned();
        assert!(
            tar.is_some_and(|t| t.len() > 1024),
            "the repo's archive went in"
        );

        // Another runner holds the lock: this one leaves the build to it.
        store
            .lock(&plan.id, "runner-b", Duration::from_secs(60))
            .await
            .unwrap();
        assert_eq!(caches.build(&plan).await.unwrap(), None);
    }

    #[tokio::test]
    async fn a_build_too_large_or_with_nothing_kept_fails_with_the_reason() {
        let dir = TempDir::new("deps-large");
        let plan = node_plan(&dir.0).await;
        for (prune_out, expected) in [
            (
                "kept 1\nsize 2000000\n",
                "too large to restore into a sandbox",
            ),
            (
                "kept 0\nsize 4\n",
                "the install left none of its dependency folders (**/node_modules)",
            ),
        ] {
            let backend = FakeBackend::new(
                CacheKind::Docker,
                Script {
                    prune_out: prune_out.into(),
                    ..Script::default()
                },
            );
            let (caches, store) = caches(backend.clone());
            let error = caches.build(&plan).await.unwrap_err();
            assert!(error.contains(expected), "{error}");
            let record = store.get(&plan.id).await.unwrap().unwrap();
            assert_eq!(record.state, CacheState::Failed);
            assert!(backend.kept.lock().unwrap().is_empty());
            assert!(backend.provider.sandbox().is_stopped());
        }
    }
}
