//! Agents the runner installs in a sandbox as it starts, instead of baking them into its image
//! (contracts/agent-runs.md, "Templates", "Claude Code at sandbox start").
//!
//! Today that is Claude Code on E2B only (decided by the founder 2026-11-28): its license doesn't
//! yet clear putting it in an E2B template, so the `otterflo-claude-code` template holds none, and
//! each sandbox installs it from npm itself, through the registry proxy on `internal`, at the
//! version sandbox/versions.ts pins and with every package pinned by
//! sandbox/claude-code/package-lock.json (names, URLs and integrity hashes only). Nothing of
//! Claude Code is stored by Otterflo or in any template. Docker images keep it in the image.
//!
//! - **As root, into a folder of root's** (`/opt/otterflo/claude-code`), linked into
//!   /usr/local/bin, so the agent's user can run it but not change it.
//! - **Once per sandbox.** A stamp file says what is installed; a session's later runs, in the same
//!   sandbox, find it and install nothing, and a changed version or lockfile installs again.
//! - **Never in a snapshot.** Only a run's sandbox installs, right before its agent starts; a
//!   dependency cache's build never does, so no E2B snapshot template holds it.

use crate::agents::CLAUDE_CODE_VERSION;
use crate::sandbox::{ErrorCode, ExecOptions, Sandbox, command};
use std::collections::BTreeMap;
use std::time::{Duration, Instant};
use tokio_util::sync::CancellationToken;

/// Where Claude Code is installed in an E2B sandbox.
pub const CLAUDE_CODE_DIR: &str = "/opt/otterflo/claude-code";
/// The file that says what is installed there: the version and the lockfile's hash.
pub const STAMP_FILE: &str = ".otterflo-installed";
/// The npm project the install is made from, and its lockfile (sandbox/README.md).
pub const CLAUDE_CODE_PACKAGE: &str = include_str!("../../../sandbox/claude-code/package.json");
pub const CLAUDE_CODE_LOCK: &str = include_str!("../../../sandbox/claude-code/package-lock.json");
/// The longest an install takes before the run fails.
pub const TIMEOUT: Duration = Duration::from_secs(300);
/// npm's cache for the install, removed after it.
const NPM_CACHE: &str = "/tmp/otterflo-agent-install-npm";
/// Root's commands look here first, and the E2B lockdown makes it root's.
pub const BIN_DIR: &str = "/usr/local/bin";
/// The longest reason a failed install gives.
const MAX_REASON_CHARS: usize = 300;

/// An agent installed at sandbox start.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StartInstall {
    /// For messages: "Claude Code".
    pub name: &'static str,
    pub version: &'static str,
    /// Where it goes, root's.
    pub dir: &'static str,
    /// The project's package.json and package-lock.json.
    pub package: &'static str,
    pub lock: &'static str,
    /// The commands linked into `bin_dir`, by name under node_modules/.bin.
    pub bins: Vec<&'static str>,
    /// Where they are linked: /usr/local/bin.
    pub bin_dir: &'static str,
    pub timeout: Duration,
}

impl StartInstall {
    /// What the stamp file holds once it is installed: the version and the lockfile's SHA-256.
    pub fn stamp(&self) -> String {
        format!(
            "{} {}\n",
            self.version,
            crate::workspace::sha256(self.lock.as_bytes())
        )
    }

    /// The shell script that installs it, as root, with the lockfile on its standard input.
    pub fn script(&self) -> String {
        let dir = quote(self.dir);
        let mut script = format!(
            "set -eu\n\
             rm -rf {dir}\n\
             mkdir -p {dir}\n\
             cat > {dir}/package-lock.json\n\
             printf '%s' {package} > {dir}/package.json\n\
             cd {dir}\n\
             npm ci --omit=dev --ignore-scripts --no-audit --no-fund --no-update-notifier --loglevel=error --cache {cache}\n\
             rm -rf {cache}\n",
            package = quote(self.package),
            cache = quote(NPM_CACHE),
        );
        if !self.bins.is_empty() {
            script.push_str(&format!("mkdir -p {}\n", quote(self.bin_dir)));
        }
        for bin in &self.bins {
            script.push_str(&format!(
                "ln -sf {dir}/node_modules/.bin/{bin} {}/{bin}\n",
                quote(self.bin_dir),
                bin = quote(bin),
            ));
        }
        if let Some(first) = self.bins.first() {
            // The adapter prints its own version: the lockfile installed what it should.
            script.push_str(&format!(
                "test \"$({dir}/node_modules/.bin/{first} --version)\" = {version}\n",
                first = quote(first),
                version = quote(self.version),
            ));
        }
        script.push_str(&format!(
            "chmod -R go-w {dir}\nprintf '%s' {stamp} > {dir}/{STAMP_FILE}\n",
            stamp = quote(&self.stamp()),
        ));
        script
    }
}

/// Claude Code, through @agentclientprotocol/claude-agent-acp, at sandbox/versions.ts's version.
pub fn claude_code() -> StartInstall {
    StartInstall {
        name: "Claude Code",
        version: CLAUDE_CODE_VERSION,
        dir: CLAUDE_CODE_DIR,
        package: CLAUDE_CODE_PACKAGE,
        lock: CLAUDE_CODE_LOCK,
        bins: vec!["claude-agent-acp"],
        bin_dir: BIN_DIR,
        timeout: TIMEOUT,
    }
}

/// What a harness installs at sandbox start on a provider that installs agents at start (E2B):
/// Claude Code only. None for every other harness, and on Docker, whose images have it.
pub fn at_start(harness: &str, provider_installs: bool) -> Option<StartInstall> {
    (provider_installs && harness == "claude-code").then(claude_code)
}

/// What `ensure` did.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Installed {
    /// The sandbox had it: a session's later run.
    Already,
    /// Installed now, in this long.
    Now(Duration),
}

/// Installs the agent in the run's sandbox unless it is there already, before the agent starts.
/// It goes through the registry proxy with the run's token when the sandbox has one
/// (`registry_proxy::env_for`), else straight to npm (`egress`). Err: why it couldn't, for the
/// run's error.
pub async fn ensure(
    sandbox: &dyn Sandbox,
    install: &StartInstall,
    run_id: &str,
    stop: &CancellationToken,
) -> Result<Installed, String> {
    let failed = |why: &str| {
        format!(
            "{} couldn't be installed in the sandbox: {why}",
            install.name
        )
    };
    let stamp = install.stamp();
    match sandbox
        .read_file(&format!("{}/{STAMP_FILE}", install.dir), 4096)
        .await
    {
        Ok(found) if found == stamp.as_bytes() => {
            tracing::info!(
                "Run {run_id}: {} {} is installed in its sandbox already",
                install.name,
                install.version
            );
            return Ok(Installed::Already);
        }
        Ok(_) => {}
        Err(error) if error.code == ErrorCode::NotFound => {}
        Err(error) => return Err(failed(&error.message)),
    }
    let mut env = BTreeMap::from([
        (
            "PATH".to_string(),
            "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin".to_string(),
        ),
        ("HOME".to_string(), "/root".to_string()),
    ]);
    env.extend(crate::registry_proxy::env_for(run_id));
    let started = Instant::now();
    let script = command(&["sh", "-c", &install.script()]);
    let work = sandbox.exec_root(
        &script,
        ExecOptions {
            cwd: Some("/".into()),
            env,
            timeout: Some(install.timeout),
            stdin: Some(install.lock.as_bytes().to_vec()),
        },
    );
    let result = tokio::select! {
        biased;
        _ = stop.cancelled() => return Err("Stopped.".into()),
        result = work => result,
    };
    let result = result.map_err(|error| failed(&error.message))?;
    if result.exit_code != 0 {
        let why = reason_of(&result.stdout_text(), &result.stderr);
        return Err(failed(&if why.is_empty() {
            format!("npm ci failed (exit {}).", result.exit_code)
        } else {
            format!("npm ci failed (exit {}): {why}", result.exit_code)
        }));
    }
    let took = started.elapsed();
    tracing::info!(
        "Run {run_id}: installed {} {} in its sandbox in {:.1} s",
        install.name,
        install.version,
        took.as_secs_f64()
    );
    Ok(Installed::Now(took))
}

/// A word for `sh`, in single quotes.
fn quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', "'\\''"))
}

/// The last lines a failed install printed, without any address's user info (the proxy's token).
fn reason_of(stdout: &str, stderr: &str) -> String {
    let text = format!("{stdout}\n{stderr}");
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    let tail = crate::git_mirror::redact(&lines[lines.len().saturating_sub(3)..].join(" "));
    let count = tail.chars().count();
    if count > MAX_REASON_CHARS {
        let cut: String = tail.chars().skip(count - MAX_REASON_CHARS).collect();
        format!("…{cut}")
    } else {
        tail
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sandbox::ExecResult;
    use crate::sandbox::testing::{FakeSandbox, ROOT};
    use std::sync::{Arc, Mutex};

    type Seen = Arc<Mutex<Vec<(Vec<String>, ExecOptions)>>>;

    /// A sandbox whose root `sh -c` installs answer `exit_code`, writing the stamp when it is 0.
    fn sandbox(exit_code: i64, stderr: &str) -> (Arc<FakeSandbox>, Seen) {
        let sandbox = FakeSandbox::new("/workspace");
        let seen: Seen = Arc::default();
        let (kept, writes) = (seen.clone(), Arc::downgrade(&sandbox));
        let stderr = stderr.to_string();
        *sandbox.on_exec.lock().unwrap() = Some(Box::new(move |command, options| {
            if command.first().map(String::as_str) != Some(ROOT) {
                return None;
            }
            kept.lock()
                .unwrap()
                .push((command.to_vec(), options.clone()));
            if exit_code == 0
                && let Some(sandbox) = writes.upgrade()
            {
                sandbox.put(
                    &format!("{CLAUDE_CODE_DIR}/{STAMP_FILE}"),
                    &claude_code().stamp(),
                );
            }
            Some(ExecResult {
                exit_code,
                stdout: Vec::new(),
                stderr: stderr.clone(),
                truncated: false,
            })
        }));
        (sandbox, seen)
    }

    #[test]
    fn installs_claude_code_on_e2b_only() {
        assert_eq!(at_start("claude-code", true), Some(claude_code()));
        assert_eq!(at_start("claude-code", false), None);
        assert_eq!(at_start("opencode", true), None);
        assert_eq!(at_start(crate::protocol::BUILT_IN_HARNESS, true), None);
    }

    #[test]
    fn pins_the_version_sandbox_versions_sets_with_its_whole_tree_locked() {
        let package: serde_json::Value = serde_json::from_str(CLAUDE_CODE_PACKAGE).unwrap();
        assert_eq!(
            package["dependencies"]["@agentclientprotocol/claude-agent-acp"],
            CLAUDE_CODE_VERSION
        );
        assert_eq!(package["private"], true);
        let lock: serde_json::Value = serde_json::from_str(CLAUDE_CODE_LOCK).unwrap();
        assert_eq!(lock["lockfileVersion"], 3);
        let packages = lock["packages"].as_object().unwrap();
        assert_eq!(packages[""]["dependencies"], package["dependencies"]);
        assert_eq!(
            packages["node_modules/@agentclientprotocol/claude-agent-acp"]["version"],
            CLAUDE_CODE_VERSION
        );
        // Every package from npm, each checked by its hash, none running install scripts.
        for (path, entry) in packages.iter().filter(|(path, _)| !path.is_empty()) {
            let resolved = entry["resolved"].as_str().unwrap_or_default();
            assert!(
                resolved.starts_with("https://registry.npmjs.org/"),
                "{path}: {resolved}"
            );
            assert!(
                entry["integrity"]
                    .as_str()
                    .unwrap_or_default()
                    .starts_with("sha512-"),
                "{path}"
            );
            assert!(entry.get("hasInstallScript").is_none(), "{path}");
        }
        // Claude Code's native binary for E2B's x86_64 Linux, and for arm64 Linux.
        for platform in ["linux-x64", "linux-arm64"] {
            let entry =
                &packages[&format!("node_modules/@anthropic-ai/claude-agent-sdk-{platform}")];
            assert_eq!(entry["optional"], true, "{platform}");
        }
    }

    #[test]
    fn installs_as_root_from_the_lockfile_into_a_folder_of_roots_and_stamps_it_last() {
        let install = claude_code();
        let script = install.script();
        assert!(script.starts_with("set -eu\n"));
        assert!(script.contains("cat > '/opt/otterflo/claude-code'/package-lock.json\n"));
        assert!(script.contains(
            "npm ci --omit=dev --ignore-scripts --no-audit --no-fund --no-update-notifier"
        ));
        assert!(script.contains(
            "ln -sf '/opt/otterflo/claude-code'/node_modules/.bin/'claude-agent-acp' '/usr/local/bin'/'claude-agent-acp'"
        ));
        assert!(script.contains(&format!("= '{CLAUDE_CODE_VERSION}'")));
        assert!(script.contains("chmod -R go-w '/opt/otterflo/claude-code'"));
        // The stamp is written last, so a half-done install is installed again.
        assert!(script.trim_end().ends_with("/.otterflo-installed"));
        // package.json goes in as one quoted word, whatever it holds.
        assert_eq!(quote("it's"), "'it'\\''s'");
        assert!(
            install
                .stamp()
                .starts_with(&format!("{CLAUDE_CODE_VERSION} "))
        );
        assert_eq!(
            install.stamp().len(),
            CLAUDE_CODE_VERSION.len() + 1 + 64 + 1
        );
    }

    #[tokio::test]
    async fn installs_through_the_runs_registry_proxy_once_per_sandbox() {
        const RUN: &str = "run-agent-install";
        crate::registry_proxy::register(
            RUN,
            BTreeMap::from([(
                "HTTPS_PROXY".to_string(),
                "http://otterflo:ofi_secret@models.otterflo.internal:4313".to_string(),
            )]),
        );
        let (sandbox, seen) = sandbox(0, "");
        let stop = CancellationToken::new();
        let first = ensure(sandbox.as_ref(), &claude_code(), RUN, &stop)
            .await
            .unwrap();
        assert!(matches!(first, Installed::Now(_)));
        {
            let seen = seen.lock().unwrap();
            assert_eq!(seen.len(), 1);
            let (command, options) = &seen[0];
            assert_eq!(&command[..3], [ROOT, "sh", "-c"]);
            assert_eq!(command[3], claude_code().script());
            assert_eq!(options.stdin.as_deref(), Some(CLAUDE_CODE_LOCK.as_bytes()));
            assert_eq!(options.timeout, Some(TIMEOUT));
            assert_eq!(
                options.env["HTTPS_PROXY"],
                "http://otterflo:ofi_secret@models.otterflo.internal:4313"
            );
            assert!(options.env["PATH"].contains("/usr/local/bin"));
        }
        // The session's next run, in the same sandbox: nothing to do.
        let again = ensure(sandbox.as_ref(), &claude_code(), RUN, &stop)
            .await
            .unwrap();
        assert_eq!(again, Installed::Already);
        assert_eq!(seen.lock().unwrap().len(), 1);
        // Another version (or lockfile) installs again.
        sandbox.put(&format!("{CLAUDE_CODE_DIR}/{STAMP_FILE}"), "0.0.1 abc\n");
        ensure(sandbox.as_ref(), &claude_code(), RUN, &stop)
            .await
            .unwrap();
        assert_eq!(seen.lock().unwrap().len(), 2);
        crate::registry_proxy::forget(RUN);
    }

    #[tokio::test]
    async fn goes_straight_to_npm_without_the_registry_proxy() {
        let (sandbox, seen) = sandbox(0, "");
        ensure(
            sandbox.as_ref(),
            &claude_code(),
            "run-agent-install-egress",
            &CancellationToken::new(),
        )
        .await
        .unwrap();
        let seen = seen.lock().unwrap();
        assert!(!seen[0].1.env.contains_key("HTTPS_PROXY"));
    }

    #[tokio::test]
    async fn says_why_it_could_not_install_without_the_proxys_token() {
        let (sandbox, _) = sandbox(
            1,
            "npm error code ECONNREFUSED\nnpm error network request to https://registry.npmjs.org/zod failed through http://otterflo:ofi_secret@models.otterflo.internal:4313",
        );
        let error = ensure(
            sandbox.as_ref(),
            &claude_code(),
            "run-agent-install-fails",
            &CancellationToken::new(),
        )
        .await
        .unwrap_err();
        assert!(
            error.starts_with("Claude Code couldn't be installed in the sandbox: npm ci failed (exit 1): npm error code ECONNREFUSED"),
            "{error}"
        );
        assert!(!error.contains("ofi_secret"), "{error}");
        assert!(
            sandbox
                .text(&format!("{CLAUDE_CODE_DIR}/{STAMP_FILE}"))
                .is_none()
        );
    }

    #[tokio::test]
    async fn a_stop_ends_the_install() {
        let (sandbox, _) = sandbox(0, "");
        let stop = CancellationToken::new();
        stop.cancel();
        let done = ensure(
            sandbox.as_ref(),
            &claude_code(),
            "run-agent-install-stop",
            &stop,
        )
        .await;
        assert_eq!(done, Err("Stopped.".to_string()));
        assert!(
            sandbox
                .text(&format!("{CLAUDE_CODE_DIR}/{STAMP_FILE}"))
                .is_none()
        );
    }
}
