//! Installing Claude Code's ACP adapter when the person presses Install on D19's card
//! (contracts/desktop.md, "Installing the adapter"), so that installing and signing in to Claude
//! Code is all a person has to do for "Run my tasks on this Mac".
//!
//! - **The pinned adapter, from npm, on the person's Mac.** `npm ci` from Otterflo's own
//!   `sandbox/claude-code/package.json` and `package-lock.json` (names, versions, npm URLs and
//!   `sha512` integrity only), the same pin E2B sandboxes install at start
//!   (apps/runner/src/agent_install.rs). The app holds no byte of the adapter or the Agent SDK:
//!   npm downloads them on this Mac, checked against the lockfile, as when the person runs
//!   `npm install` themselves.
//! - **Without a Claude Code of its own.** `--omit=optional` leaves out the Agent SDK's native
//!   package (a Claude Code binary for each platform): the adapter always runs the person's own
//!   `claude` (`CLAUDE_CODE_EXECUTABLE`), so none is needed, and none is put on the Mac.
//! - **Into a folder of the app's own,** `~/Library/Application Support/com.otterflo.desktop/
//!   claude-agent-acp`. A stamp there (`.otterflo-installed`) holds the version and the
//!   lockfile's SHA-256; only a copy whose stamp matches this app's pin is used. A `claude-agent-acp`
//!   on the login shell's `PATH` comes first: the person's own install overrides this one.
//! - **No install scripts** (`--ignore-scripts`), npm's cache in a folder of its own, removed
//!   after, and the person's `~/.npmrc` as npm reads it.
//! - **Codex's adapter the same way** ([`Pinned::codex`]): `@agentclientprotocol/codex-acp` from
//!   `sandbox/codex/`, into `codex-acp`, `--omit=optional` leaving out `@openai/codex`'s platform
//!   packages (the Codex binaries): the adapter always runs the person's own `codex` (`CODEX_PATH`).

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde_json::Value;
use sha2::Digest;
use tokio::process::Command;

use super::account::ADAPTER;
use crate::mac_runs::agents::Harness;

/// The pinned project, Otterflo's own files (sandbox/README.md, "Claude Code on E2B").
pub const PACKAGE_JSON: &str = include_str!("../../../../../sandbox/claude-code/package.json");
pub const PACKAGE_LOCK: &str = include_str!("../../../../../sandbox/claude-code/package-lock.json");
/// The adapter's npm package.
pub const PACKAGE: &str = "@agentclientprotocol/claude-agent-acp";
/// The folder in the app's data folder.
pub const FOLDER: &str = "claude-agent-acp";
/// Codex's adapter's pinned project (sandbox/README.md, "Codex's adapter on a Mac").
pub const CODEX_PACKAGE_JSON: &str = include_str!("../../../../../sandbox/codex/package.json");
pub const CODEX_PACKAGE_LOCK: &str = include_str!("../../../../../sandbox/codex/package-lock.json");
pub const CODEX_PACKAGE: &str = "@agentclientprotocol/codex-acp";
/// What is installed there: the version and the lockfile's SHA-256.
pub const STAMP_FILE: &str = ".otterflo-installed";
/// The adapter's `engines.node`.
pub const MIN_NODE: u32 = 22;
/// The longest an install takes.
const TIMEOUT: Duration = Duration::from_secs(300);
/// The most of npm's last lines a failure keeps.
const MAX_REASON_CHARS: usize = 300;

/// What Install installs.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Pinned {
    /// package.json and package-lock.json.
    pub package: String,
    pub lock: String,
    /// The adapter's version, from package.json.
    pub version: String,
    /// The oldest Node.js major version it runs on.
    pub min_node: u32,
    /// Its npm package, its command, the folder in the app's data folder, and what the card and
    /// the errors call it ("Claude Code's ACP adapter").
    pub npm: &'static str,
    pub bin_name: &'static str,
    pub folder_name: &'static str,
    pub label: &'static str,
}

impl Pinned {
    /// This app's pin of Claude Code's adapter.
    pub fn app() -> Self {
        Self::from_files(PACKAGE_JSON, PACKAGE_LOCK, MIN_NODE)
    }

    /// This app's pin of Codex's adapter.
    pub fn codex() -> Self {
        Self::from_files_for(CODEX_PACKAGE, Harness::Codex.adapter(), Harness::Codex.adapter(), "Codex's ACP adapter", CODEX_PACKAGE_JSON, CODEX_PACKAGE_LOCK, MIN_NODE)
    }

    /// This app's pin of an agent's npm adapter. None for Antigravity: `agy acp` is its own ACP
    /// agent, and Install downloads Google's pinned `agy` instead (src/antigravity/install.rs).
    pub fn of(harness: Harness) -> Option<Self> {
        match harness {
            Harness::ClaudeCode => Some(Self::app()),
            Harness::Codex => Some(Self::codex()),
            Harness::Antigravity => None,
        }
    }

    /// Claude Code's adapter from these files (tests make their own).
    pub fn from_files(package: &str, lock: &str, min_node: u32) -> Self {
        Self::from_files_for(PACKAGE, ADAPTER, FOLDER, "Claude Code's ACP adapter", package, lock, min_node)
    }

    pub fn from_files_for(
        npm: &'static str,
        bin_name: &'static str,
        folder_name: &'static str,
        label: &'static str,
        package: &str,
        lock: &str,
        min_node: u32,
    ) -> Self {
        let version = serde_json::from_str::<Value>(package)
            .ok()
            .and_then(|json| json.pointer(&format!("/dependencies/{}", npm.replace('/', "~1"))).and_then(Value::as_str).map(str::to_string))
            .unwrap_or_default();
        Self { package: package.to_string(), lock: lock.to_string(), version, min_node, npm, bin_name, folder_name, label }
    }

    /// Where its command is in an install folder.
    pub fn bin(&self, dir: &Path) -> PathBuf {
        dir.join("node_modules").join(".bin").join(npm_bin_name(self.bin_name))
    }

    /// Its install folder in the app's data folder.
    pub fn folder(&self, data_dir: &Path) -> PathBuf {
        data_dir.join(self.folder_name)
    }

    /// The stamp a finished install writes.
    pub fn stamp(&self) -> String {
        let hash: String = sha2::Sha256::digest(self.lock.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
        format!("{} {hash}\n", self.version)
    }
}

/// Where the adapter's command is in an install folder.
pub fn bin(dir: &Path) -> PathBuf {
    dir.join("node_modules").join(".bin").join(npm_bin_name(ADAPTER))
}

/// npm's launcher for a package's command: `claude-agent-acp`, or `claude-agent-acp.cmd` on Windows.
pub fn npm_bin_name(name: &str) -> String {
    if cfg!(windows) { format!("{name}.cmd") } else { name.to_string() }
}

/// The install folder in the app's data folder.
pub fn folder(data_dir: &Path) -> PathBuf {
    data_dir.join(FOLDER)
}

/// The adapter installed in `dir`, when it is this pin's.
pub fn installed(dir: &Path, pinned: &Pinned) -> Option<PathBuf> {
    let stamp = std::fs::read_to_string(dir.join(STAMP_FILE)).ok()?;
    let bin = pinned.bin(dir);
    (stamp == pinned.stamp() && executable(&bin)).then_some(bin)
}

/// An older install is there (another version or lockfile): Install replaces it.
pub fn outdated(dir: &Path, pinned: &Pinned) -> bool {
    std::fs::read_to_string(dir.join(STAMP_FILE)).is_ok_and(|stamp| stamp != pinned.stamp())
}

/// Why Install didn't work.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InstallError {
    /// `node_not_found` (no Node.js or npm, or too old) or `install_failed`.
    pub code: &'static str,
    pub message: String,
}

impl InstallError {
    fn failed(label: &str, why: impl AsRef<str>) -> Self {
        Self { code: "install_failed", message: format!("{label} couldn't be installed: {}", why.as_ref()) }
    }
}

/// Installs the pinned adapter into `dir` with the login shell's `PATH`'s `npm`, replacing
/// what is there only once the new one works. `env` is added to npm's environment (tests point
/// npm at a local registry). Returns the adapter's command.
pub async fn install(dir: &Path, pinned: &Pinned, path_var: &str, env: &[(String, String)]) -> Result<PathBuf, InstallError> {
    let node = which_in(path_var, "node");
    let npm = which_in(path_var, "npm");
    let (Some(node), Some(npm)) = (node, npm) else {
        return Err(InstallError {
            code: "node_not_found",
            message: format!("Installing {} needs Node.js {} or later, with npm. Install Node.js, then try again.", pinned.label, pinned.min_node),
        });
    };
    let version =
        output(&node, &["--version"], path_var, None, Duration::from_secs(10)).await.ok().map(|out| out.trim().trim_start_matches('v').to_string());
    let major = version.as_deref().and_then(|v| v.split('.').next()).and_then(|major| major.parse::<u32>().ok());
    if major.is_none_or(|major| major < pinned.min_node) {
        return Err(InstallError {
            code: "node_not_found",
            message: format!(
                "{} needs Node.js {} or later; this computer has {}. Update Node.js, then try again.",
                pinned.label,
                pinned.min_node,
                version.map(|v| format!("Node.js {v}")).unwrap_or_else(|| "a Node.js that didn't say its version".into()),
            ),
        });
    }
    let label = pinned.label;
    let parent = dir.parent().ok_or_else(|| InstallError::failed(label, "its folder has no parent."))?;
    let name = dir.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| pinned.folder_name.into());
    let staging = parent.join(format!("{name}.installing"));
    let cache = parent.join(format!("{name}.npm-cache"));
    let result = install_into(&staging, &cache, &npm, pinned, path_var, env).await;
    let _ = std::fs::remove_dir_all(&cache);
    if let Err(error) = result {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(error);
    }
    // The new copy works: it takes the old one's place.
    let old = parent.join(format!("{name}.old"));
    let _ = std::fs::remove_dir_all(&old);
    if dir.exists() {
        std::fs::rename(dir, &old).map_err(|error| InstallError::failed(label, format!("the old copy couldn't be moved aside ({error}).")))?;
    }
    if let Err(error) = std::fs::rename(&staging, dir) {
        let _ = std::fs::rename(&old, dir);
        let _ = std::fs::remove_dir_all(&staging);
        return Err(InstallError::failed(label, format!("the new copy couldn't be put in place ({error}).")));
    }
    let _ = std::fs::remove_dir_all(&old);
    Ok(pinned.bin(dir))
}

async fn install_into(
    staging: &Path,
    cache: &Path,
    npm: &Path,
    pinned: &Pinned,
    path_var: &str,
    env: &[(String, String)],
) -> Result<(), InstallError> {
    let label = pinned.label;
    let _ = std::fs::remove_dir_all(staging);
    let write = |name: &str, text: &str| std::fs::write(staging.join(name), text);
    std::fs::create_dir_all(staging)
        .and_then(|_| write("package.json", &pinned.package))
        .and_then(|_| write("package-lock.json", &pinned.lock))
        .map_err(|error| InstallError::failed(label, format!("its folder couldn't be made ({error}).")))?;
    let cache = cache.display().to_string();
    let args = [
        "ci",
        "--omit=dev",
        "--omit=optional",
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        "--no-update-notifier",
        "--loglevel=error",
        "--cache",
        cache.as_str(),
    ];
    let mut command = npm_command(npm, &args, path_var, staging);
    command.envs(env.iter().map(|(name, value)| (name.as_str(), value.as_str())));
    let ran = tokio::time::timeout(TIMEOUT, command.output())
        .await
        .map_err(|_| InstallError::failed(label, format!("npm ci took longer than {} minutes.", TIMEOUT.as_secs() / 60)))?
        .map_err(|error| InstallError::failed(label, format!("npm didn't start ({error}).")))?;
    if !ran.status.success() {
        let why = reason_of(&String::from_utf8_lossy(&ran.stdout), &String::from_utf8_lossy(&ran.stderr));
        let code = ran.status.code().map(|code| code.to_string()).unwrap_or_else(|| "a signal".into());
        return Err(InstallError::failed(label, if why.is_empty() {
            format!("npm ci failed (exit {code}).")
        } else {
            format!("npm ci failed (exit {code}): {why}")
        }));
    }
    // The adapter says its own version: the lockfile installed what it should. Claude Code's says
    // only the version; Codex's says its name first ("@agentclientprotocol/codex-acp 2.9.0").
    let said = output(&pinned.bin(staging), &["--version"], path_var, Some(staging), Duration::from_secs(30))
        .await
        .map_err(|why| InstallError::failed(label, format!("it doesn't start ({why}).")))?;
    if said.split_whitespace().last() != Some(pinned.version.as_str()) {
        return Err(InstallError::failed(label, format!("it says it is version {}, not {}.", said.trim(), pinned.version)));
    }
    std::fs::write(staging.join(STAMP_FILE), pinned.stamp())
        .map_err(|error| InstallError::failed(label, format!("its stamp couldn't be written ({error}).")))?;
    Ok(())
}

/// npm in `cwd`, with the login shell's `PATH` and none of the `npm_config_*` settings the app's
/// own environment may hold (an app started from `pnpm tauri dev` inherits pnpm's).
fn npm_command(npm: &Path, args: &[&str], path_var: &str, cwd: &Path) -> Command {
    let mut command = crate::platform::command(npm);
    command.args(args).current_dir(cwd).env("PATH", path_var).stdin(Stdio::null()).kill_on_drop(true);
    for (name, _) in std::env::vars_os() {
        if name.to_string_lossy().to_ascii_lowercase().starts_with("npm_config_") {
            command.env_remove(&name);
        }
    }
    command
}

/// A program's standard output, or why it failed.
async fn output(program: &Path, args: &[&str], path_var: &str, cwd: Option<&Path>, limit: Duration) -> Result<String, String> {
    let mut command = crate::platform::command(program);
    command.args(args).env("PATH", path_var).stdin(Stdio::null()).kill_on_drop(true);
    if let Some(cwd) = cwd {
        command.current_dir(cwd);
    }
    let ran = tokio::time::timeout(limit, command.output()).await.map_err(|_| "it didn't answer".to_string())?.map_err(|error| error.to_string())?;
    if !ran.status.success() {
        return Err(format!("exit {}", ran.status.code().unwrap_or(-1)));
    }
    Ok(String::from_utf8_lossy(&ran.stdout).into_owned())
}

/// The first `name` on `PATH` that is an executable file.
pub fn which_in(path_var: &str, name: &str) -> Option<PathBuf> {
    crate::platform::find_program(Some(path_var), name, &[], executable)
}

fn executable(path: &Path) -> bool {
    crate::platform::is_executable(path)
}

/// npm's last lines, without any address's user info (a token in a registry URL).
fn reason_of(stdout: &str, stderr: &str) -> String {
    let text = format!("{stdout}\n{stderr}");
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|line| !line.is_empty()).collect();
    let tail = redact(&lines[lines.len().saturating_sub(3)..].join(" "));
    let count = tail.chars().count();
    if count > MAX_REASON_CHARS { format!("…{}", tail.chars().skip(count - MAX_REASON_CHARS).collect::<String>()) } else { tail }
}

/// `https://user:token@host/…` → `https://host/…`.
fn redact(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find("://") {
        let (head, tail) = rest.split_at(at + 3);
        out.push_str(head);
        let host_end = tail.find(|c: char| c == '/' || c.is_whitespace()).unwrap_or(tail.len());
        match tail[..host_end].rfind('@') {
            Some(user_end) => rest = &tail[user_end + 1..],
            None => rest = tail,
        }
    }
    out.push_str(rest);
    out
}

#[cfg(all(test, unix))]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    use base64::Engine as _;
    use serde_json::json;

    use super::*;

    #[test]
    fn pins_the_adapter_the_sandboxes_install() {
        let pinned = Pinned::app();
        let lock: Value = serde_json::from_str(&pinned.lock).unwrap();
        let entry = &lock["packages"][format!("node_modules/{PACKAGE}")];
        assert_eq!(entry["version"].as_str(), Some(pinned.version.as_str()));
        assert_eq!(entry["license"], "Apache-2.0");
        assert_eq!(entry["bin"][ADAPTER], "dist/index.js");
        assert!(pinned.stamp().starts_with(&format!("{} ", pinned.version)));
        // Every package from npm, with its integrity, and none with an install script.
        for (path, package) in lock["packages"].as_object().unwrap().iter().filter(|(path, _)| !path.is_empty()) {
            assert!(package["resolved"].as_str().unwrap().starts_with("https://registry.npmjs.org/"), "{path}");
            assert!(package["integrity"].as_str().unwrap().starts_with("sha512-"), "{path}");
            assert!(package.get("hasInstallScript").is_none(), "{path}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn pins_codexs_adapter_without_a_codex_of_its_own() {
        let pinned = Pinned::codex();
        assert_eq!((pinned.npm, pinned.bin_name, pinned.folder_name), (CODEX_PACKAGE, "codex-acp", "codex-acp"));
        // The same version the E2B image pins (sandbox/versions.ts).
        let versions = include_str!("../../../../../sandbox/versions.ts");
        assert!(versions.contains(&format!("export const CODEX_VERSION = '{}';", pinned.version)), "{}", pinned.version);
        let lock: Value = serde_json::from_str(&pinned.lock).unwrap();
        let entry = &lock["packages"][format!("node_modules/{CODEX_PACKAGE}")];
        assert_eq!(entry["version"].as_str(), Some(pinned.version.as_str()));
        assert_eq!(entry["license"], "Apache-2.0");
        assert_eq!(entry["bin"]["codex-acp"], "dist/index.js");
        for (path, package) in lock["packages"].as_object().unwrap().iter().filter(|(path, _)| !path.is_empty()) {
            assert!(package["resolved"].as_str().unwrap().starts_with("https://registry.npmjs.org/"), "{path}");
            assert!(package["integrity"].as_str().unwrap().starts_with("sha512-"), "{path}");
            assert!(package.get("hasInstallScript").is_none(), "{path}");
            // Every Codex binary is optional, so --omit=optional leaves it out.
            if path.starts_with("node_modules/@openai/codex-") {
                assert_eq!(package["optional"], true, "{path}");
            }
        }
        assert_eq!(lock["packages"]["node_modules/@openai/codex"]["bin"]["codex"], "bin/codex.js");
        assert_eq!(Pinned::of(Harness::Codex).as_ref(), Some(&pinned));
        assert_eq!(Pinned::of(Harness::Antigravity), None);
        assert_eq!(pinned.folder(Path::new("/data")), PathBuf::from("/data/codex-acp"));
        assert_eq!(pinned.bin(Path::new("/data/codex-acp")), PathBuf::from("/data/codex-acp/node_modules/.bin/codex-acp"));
    }

    #[test]
    fn redacts_user_info_from_npms_words() {
        assert_eq!(redact("GET https://alex:s3cret@npm.acme.example/x failed"), "GET https://npm.acme.example/x failed");
        assert_eq!(redact("no address here"), "no address here");
        assert_eq!(redact("http://a.example/@scope/x and https://u@b.example"), "http://a.example/@scope/x and https://b.example");
        assert_eq!(reason_of("", "npm error code E404\nnpm error 404 Not Found"), "npm error code E404 npm error 404 Not Found");
    }

    fn tools() -> Option<String> {
        let path = std::env::var("PATH").ok()?;
        (which_in(&path, "node").is_some() && which_in(&path, "npm").is_some()).then_some(path)
    }

    /// A stand-in for the adapter's npm package, made here: `claude-agent-acp --version` says
    /// `version`. Returns the tarball's bytes.
    fn fake_package(dir: &Path, version: &str) -> Vec<u8> {
        let package = dir.join(format!("pkg-{version}/package"));
        std::fs::create_dir_all(&package).unwrap();
        let manifest = json!({ "name": PACKAGE, "version": version, "license": "Apache-2.0", "bin": { ADAPTER: "index.js" } });
        std::fs::write(package.join("package.json"), manifest.to_string()).unwrap();
        std::fs::write(
            package.join("index.js"),
            format!("#!/usr/bin/env node\nif (process.argv.includes(\"--version\")) console.log(\"{version}\");\n"),
        )
        .unwrap();
        crate::platform::set_mode(package.join("index.js"), 0o755).unwrap();
        let tarball = dir.join(format!("pkg-{version}.tgz"));
        let made =
            std::process::Command::new("tar").arg("-czf").arg(&tarball).arg("-C").arg(package.parent().unwrap()).arg("package").status().unwrap();
        assert!(made.success());
        std::fs::read(&tarball).unwrap()
    }

    /// A local registry that serves tarballs by path and counts what it was asked. Nothing else
    /// is reached: npm's registry setting points here too.
    struct Registry {
        url: String,
        asked: Arc<Mutex<Vec<String>>>,
    }

    fn registry(files: Vec<(String, Vec<u8>)>) -> Registry {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let asked = Arc::new(Mutex::new(Vec::new()));
        let noted = asked.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let mut request = Vec::new();
                let mut buffer = [0u8; 4096];
                while !request.windows(4).any(|w| w == b"\r\n\r\n") {
                    match stream.read(&mut buffer) {
                        Ok(0) | Err(_) => break,
                        Ok(read) => request.extend_from_slice(&buffer[..read]),
                    }
                }
                let line = String::from_utf8_lossy(&request).lines().next().unwrap_or_default().to_string();
                let path = line.split_whitespace().nth(1).unwrap_or_default().to_string();
                noted.lock().unwrap().push(path.clone());
                let found = files.iter().find(|(served, _)| *served == path);
                let (status, body): (&str, &[u8]) = match found {
                    Some((_, body)) => ("200 OK", body),
                    None => ("404 Not Found", b"{}"),
                };
                let head = format!(
                    "HTTP/1.1 {status}\r\ncontent-type: application/octet-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(head.as_bytes()).and_then(|_| stream.write_all(body));
            }
        });
        Registry { url, asked }
    }

    /// A pin for the stand-in, served by `registry`.
    fn pin(registry: &Registry, version: &str, tarball: &[u8], min_node: u32) -> Pinned {
        let integrity = format!("sha512-{}", base64::engine::general_purpose::STANDARD.encode(sha2::Sha512::digest(tarball)));
        let package = json!({ "name": "otterflo-claude-code", "private": true, "dependencies": { PACKAGE: version } });
        let lock = json!({
            "name": "otterflo-claude-code",
            "lockfileVersion": 3,
            "requires": true,
            "packages": {
                "": { "name": "otterflo-claude-code", "dependencies": { PACKAGE: version } },
                format!("node_modules/{PACKAGE}"): {
                    "version": version,
                    "resolved": format!("{}/{PACKAGE}/-/claude-agent-acp-{version}.tgz", registry.url),
                    "integrity": integrity,
                    "license": "Apache-2.0",
                    "bin": { ADAPTER: "index.js" },
                },
            },
        });
        Pinned::from_files(&package.to_string(), &serde_json::to_string_pretty(&lock).unwrap(), min_node)
    }

    /// npm with nobody's own settings: empty user and global configs, and the local registry.
    fn npm_env(dir: &Path, registry: &Registry) -> Vec<(String, String)> {
        let (user, global) = (dir.join("user-npmrc"), dir.join("global-npmrc"));
        std::fs::write(&user, "").unwrap();
        std::fs::write(&global, "").unwrap();
        vec![
            ("npm_config_userconfig".into(), user.display().to_string()),
            ("npm_config_globalconfig".into(), global.display().to_string()),
            ("npm_config_registry".into(), format!("{}/", registry.url)),
            // A refused tarball isn't fetched again and again.
            ("npm_config_fetch_retries".into(), "0".into()),
        ]
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn installs_the_pinned_adapter_from_the_lockfile_and_replaces_an_older_one() {
        let Some(path) = tools() else {
            eprintln!("skipping: needs node and npm on PATH");
            return;
        };
        let tmp = tempfile::tempdir().unwrap();
        let old = fake_package(tmp.path(), "9.9.8");
        let new = fake_package(tmp.path(), "9.9.9");
        let served = vec![
            (format!("/{PACKAGE}/-/claude-agent-acp-9.9.8.tgz"), old.clone()),
            (format!("/{PACKAGE}/-/claude-agent-acp-9.9.9.tgz"), new.clone()),
        ];
        let registry = registry(served);
        let env = npm_env(tmp.path(), &registry);
        let data = tmp.path().join("Application Support/com.otterflo.desktop");
        std::fs::create_dir_all(&data).unwrap();
        let dir = folder(&data);

        let older = pin(&registry, "9.9.8", &old, 18);
        assert_eq!(installed(&dir, &older), None);
        let bin = install(&dir, &older, &path, &env).await.unwrap();
        assert_eq!(bin, dir.join("node_modules/.bin/claude-agent-acp"));
        assert_eq!(installed(&dir, &older), Some(bin.clone()));
        assert_eq!(std::fs::read_to_string(dir.join(STAMP_FILE)).unwrap(), older.stamp());

        // The app's pin moved on: the old copy isn't used, and Install replaces it.
        let newer = pin(&registry, "9.9.9", &new, 18);
        assert_eq!(installed(&dir, &newer), None);
        assert!(outdated(&dir, &newer));
        install(&dir, &newer, &path, &env).await.unwrap();
        assert_eq!(installed(&dir, &newer), Some(bin.clone()));
        let said = std::process::Command::new(&bin).arg("--version").env("PATH", &path).output().unwrap();
        assert_eq!(String::from_utf8_lossy(&said.stdout).trim(), "9.9.9");
        // Nothing left beside it, and only the local registry asked, for the two tarballs.
        let mut beside: Vec<String> = std::fs::read_dir(&data).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        beside.sort();
        assert_eq!(beside, ["claude-agent-acp"]);
        assert_eq!(
            *registry.asked.lock().unwrap(),
            [format!("/{PACKAGE}/-/claude-agent-acp-9.9.8.tgz"), format!("/{PACKAGE}/-/claude-agent-acp-9.9.9.tgz")]
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn installs_codexs_adapter_from_its_lockfile_into_its_own_folder() {
        let Some(path) = tools() else {
            eprintln!("skipping: needs node and npm on PATH");
            return;
        };
        let tmp = tempfile::tempdir().unwrap();
        // A stand-in for codex-acp: it says its name and version, as the real one does.
        let package = tmp.path().join("codex-pkg/package");
        std::fs::create_dir_all(&package).unwrap();
        let manifest = json!({ "name": CODEX_PACKAGE, "version": "9.9.9", "license": "Apache-2.0", "bin": { "codex-acp": "index.js" } });
        std::fs::write(package.join("package.json"), manifest.to_string()).unwrap();
        std::fs::write(package.join("index.js"), format!("#!/usr/bin/env node\nif (process.argv.includes(\"--version\")) console.log(\"{CODEX_PACKAGE} 9.9.9\");\n")).unwrap();
        crate::platform::set_mode(package.join("index.js"), 0o755).unwrap();
        let tarball_path = tmp.path().join("codex-pkg.tgz");
        let made = std::process::Command::new("tar").arg("-czf").arg(&tarball_path).arg("-C").arg(package.parent().unwrap()).arg("package").status().unwrap();
        assert!(made.success());
        let tarball = std::fs::read(&tarball_path).unwrap();
        let served = format!("/{CODEX_PACKAGE}/-/codex-acp-9.9.9.tgz");
        let registry = registry(vec![(served.clone(), tarball.clone())]);
        let env = npm_env(tmp.path(), &registry);
        let integrity = format!("sha512-{}", base64::engine::general_purpose::STANDARD.encode(sha2::Sha512::digest(&tarball)));
        let manifest = json!({ "name": "otterflo-codex", "private": true, "dependencies": { CODEX_PACKAGE: "9.9.9" } });
        let lock = json!({
            "name": "otterflo-codex",
            "lockfileVersion": 3,
            "requires": true,
            "packages": {
                "": { "name": "otterflo-codex", "dependencies": { CODEX_PACKAGE: "9.9.9" } },
                format!("node_modules/{CODEX_PACKAGE}"): { "version": "9.9.9", "resolved": format!("{}{served}", registry.url), "integrity": integrity, "license": "Apache-2.0", "bin": { "codex-acp": "index.js" } },
            },
        });
        let pinned = Pinned::from_files_for(CODEX_PACKAGE, "codex-acp", "codex-acp", "Codex's ACP adapter", &manifest.to_string(), &lock.to_string(), 18);
        let data = tmp.path().join("Application Support/com.otterflo.desktop");
        std::fs::create_dir_all(&data).unwrap();
        let dir = pinned.folder(&data);
        let bin = install(&dir, &pinned, &path, &env).await.unwrap();
        assert_eq!(bin, data.join("codex-acp/node_modules/.bin/codex-acp"));
        assert_eq!(installed(&dir, &pinned), Some(bin));
        // Its words are Codex's.
        let none = install(&dir, &pinned, "/nonexistent", &env).await.unwrap_err();
        assert_eq!(none.message, "Installing Codex's ACP adapter needs Node.js 18 or later, with npm. Install Node.js, then try again.");
        let tampered = Pinned { lock: lock.to_string().replace(&format!("sha512-{}", &integrity[7..]), "sha512-AAAA"), ..pinned.clone() };
        let refused = install(&dir, &tampered, &path, &env).await.unwrap_err();
        assert!(refused.message.starts_with("Codex's ACP adapter couldn't be installed: npm ci failed"), "{}", refused.message);
    }

    #[tokio::test]
    async fn keeps_what_is_there_when_npm_refuses_and_says_when_node_is_missing_or_old() {
        let Some(path) = tools() else {
            eprintln!("skipping: needs node and npm on PATH");
            return;
        };
        let tmp = tempfile::tempdir().unwrap();
        let good = fake_package(tmp.path(), "9.9.8");
        let registry = registry(vec![(format!("/{PACKAGE}/-/claude-agent-acp-9.9.8.tgz"), good.clone())]);
        let env = npm_env(tmp.path(), &registry);
        let dir = folder(tmp.path());
        let pinned = pin(&registry, "9.9.8", &good, 18);
        install(&dir, &pinned, &path, &env).await.unwrap();

        // A tarball that isn't what the lockfile says: npm refuses it, and the copy stays.
        let tampered = pin(&registry, "9.9.8", b"not the tarball", 18);
        let refused = install(&dir, &tampered, &path, &env).await.unwrap_err();
        assert_eq!(refused.code, "install_failed");
        assert!(refused.message.starts_with("Claude Code's ACP adapter couldn't be installed: npm ci failed (exit 1)"), "{}", refused.message);
        assert_eq!(installed(&dir, &pinned), Some(bin(&dir)));
        assert!(!tmp.path().join("claude-agent-acp.installing").exists());

        // No Node.js on PATH, or one older than the adapter needs.
        let none = install(&dir, &pinned, "/nonexistent", &env).await.unwrap_err();
        assert_eq!(none.code, "node_not_found");
        assert_eq!(none.message, "Installing Claude Code's ACP adapter needs Node.js 18 or later, with npm. Install Node.js, then try again.");
        let old = install(&dir, &Pinned { min_node: 999, ..pinned.clone() }, &path, &env).await.unwrap_err();
        assert_eq!(old.code, "node_not_found");
        assert!(old.message.starts_with("Claude Code's ACP adapter needs Node.js 999 or later; this computer has Node.js "), "{}", old.message);
        assert_eq!(installed(&dir, &pinned), Some(bin(&dir)));
    }
}
