//! Boxes: one conversation's own corner of a person's cloud machine (contracts/agent-runs.md, "A
//! person's cloud machine", "Conversations on a machine"). A box is a mount and process namespace
//! the runner makes as root, kept by a `sleep` that is its process 1, with the box's own home,
//! `/tmp`, Claude Code projects and shell snapshots, `/etc/claude-code` (the run's managed
//! settings), the view's folders and the command namespace's records bind-mounted over the
//! machine's. Only Claude Code's sign-in (its config folder) and its install are shared.
//!
//! Inside each box the commands Claude Code runs go through a wrapper (`CLAUDE_CODE_SHELL_PREFIX`)
//! into one command namespace the box keeps ("Hardening"): a `bwrap` holder the agent's user
//! starts, with its own processes, no new user namespaces, and an empty folder in place of the
//! config folder. The holder's process is recorded in a root-owned file; the wrapper refuses to
//! run a command when the holder is gone.
//!
//! A box is a `Sandbox` for the rest of the runner: its root commands run inside its namespaces
//! (`nsenter`), and the agent's as the agent's user there (`setpriv`), so the workspace view and
//! the harness work in it unchanged.

use crate::e2b::E2bSandbox;
use crate::sandbox::{
    ErrorCode, ExecOptions, ExecResult, Sandbox, SandboxError, SandboxFile, SandboxProcess, command,
};
use async_trait::async_trait;
use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;

/// The machine's one Claude Code config folder (`CLAUDE_CONFIG_DIR`), outside every box's home.
/// The runner never reads or writes a file in it.
pub const CLAUDE_CONFIG: &str = "/var/lib/otterflo-claude";
/// The boxes' own folders, root's, hidden inside every box.
pub const BOXES: &str = "/var/lib/otterflo-boxes";
/// Inside a box: the command namespace's record, root's.
pub const HOLDER_DIR: &str = "/run/otterflo-box";
pub const HOLDER_PID: &str = "/run/otterflo-box/commands.pid";
/// The wrapper every command Claude Code runs goes through, root's.
pub const WRAPPER: &str = "/usr/local/libexec/otterflo-command";
/// What the wrapper says when the holder is gone.
pub const REFUSED: &str = "Otterflo's command sandbox isn't running, so this command didn't run.";
pub const AGENT_HOME: &str = "/home/agent";
const PATH: &str = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
/// The template's tools a machine needs, checked when it is set up.
const TOOLS: &str = "unshare nsenter setpriv pgrep bwrap fusermount3 otterflo-fuse";

/// A box's name from its session's id (or a run's, for a run without a session): letters,
/// digits and dashes, at most 64.
pub fn box_name(id: &str) -> String {
    let name: String = id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .take(64)
        .collect::<String>()
        .to_lowercase();
    if name.is_empty() { "box".into() } else { name }
}

fn is_claude_config(path: &str) -> bool {
    let path = path.trim_end_matches('/');
    path == CLAUDE_CONFIG
        || path.starts_with(&format!("{CLAUDE_CONFIG}/"))
        || path == format!("{AGENT_HOME}/.claude")
        || path.starts_with(&format!("{AGENT_HOME}/.claude/"))
        || path == format!("{AGENT_HOME}/.claude.json")
}

fn config_refused(path: &str) -> SandboxError {
    SandboxError::new(
        ErrorCode::Invalid,
        format!("{path} is in Claude Code's own config folder, which Otterflo never touches."),
    )
}

/// As root, once per machine (and again harmlessly): the template's tools, Claude Code's config
/// folder, the boxes' folder, and the wrapper (from standard input). Exits 3 naming a missing tool.
pub fn machine_setup_script() -> String {
    format!(
        r#"set -eu
for t in {TOOLS}; do command -v "$t" >/dev/null 2>&1 || {{ echo "this machine's template has no $t" >&2; exit 3; }}; done
install -d -m 0700 -o agent -g agent {CLAUDE_CONFIG} {CLAUDE_CONFIG}/projects {CLAUDE_CONFIG}/shell-snapshots
install -d -m 0700 -o root -g root {BOXES}
install -d -m 0755 -o root -g root /usr/local/libexec
cat > {WRAPPER}.new
chown root:root {WRAPPER}.new
chmod 0755 {WRAPPER}.new
mv -f {WRAPPER}.new {WRAPPER}
"#
    )
}

/// The wrapper, as `CLAUDE_CODE_SHELL_PREFIX` runs it: the command line in `$1`, run by bash in
/// the box's command namespace, joined with `nsenter`. The joiner keeps the agent's user, which
/// isn't root in that namespace, so the command has no capabilities there. A missing holder, or a
/// recorded process in the box's own user namespace, refuses the command.
pub fn wrapper_script() -> String {
    format!(
        r#"#!/bin/sh
p=$(cat {HOLDER_PID} 2>/dev/null) || p=""
case "$p" in ''|*[!0-9]*) echo "{REFUSED}" >&2; exit 126 ;; esac
if [ ! -d "/proc/$p" ] || [ "$(readlink "/proc/$p/ns/user" 2>/dev/null)" = "$(readlink /proc/self/ns/user)" ]; then
  echo "{REFUSED}" >&2; exit 126
fi
dir="$PWD"
exec nsenter --target "$p" --user --mount --pid --preserve-credentials -- /bin/bash -c 'cd "$1" 2>/dev/null; eval "$2"' otterflo-command "$dir" "$1"
"#
    )
}

/// As root on the machine: makes box `$1` and prints its process 1. Its own home, `/tmp`,
/// Claude Code projects and shell snapshots, `/etc/claude-code`, the view's folders and the
/// command namespace's records are bind-mounted over the machine's; its mounts are private to it,
/// then shared within it, so a mount made later (the workspace view) reaches its command
/// namespace too; every box's folders are hidden.
pub fn box_script() -> String {
    format!(
        r#"set -eu
id="$1"; b="{BOXES}/$id"
install -d -m 0700 -o root -g root {BOXES} "$b"
install -d -m 0700 -o agent -g agent "$b/home" "$b/projects" "$b/shell-snapshots"
install -d -m 1777 "$b/tmp"
install -d -m 0755 -o root -g root "$b/view-state" "$b/view-run" "$b/etc-claude-code" "$b/run-box"
install -d -m 0700 -o agent -g agent {CLAUDE_CONFIG} {CLAUDE_CONFIG}/projects {CLAUDE_CONFIG}/shell-snapshots
install -d -m 0755 /var/lib/otterflo-view /run/otterflo-view /workspace /etc/claude-code {HOLDER_DIR}
setsid -f env OTTERFLO_BOX="$id" unshare --mount --pid --fork --mount-proc --propagation private -- sh -c '
b="$1"
mount --bind "$b/home" {AGENT_HOME}
mount --bind "$b/tmp" /tmp
mount --bind "$b/tmp" /var/tmp
mount --bind "$b/projects" {CLAUDE_CONFIG}/projects
mount --bind "$b/shell-snapshots" {CLAUDE_CONFIG}/shell-snapshots
mount --bind "$b/view-state" /var/lib/otterflo-view
mount --bind "$b/view-run" /run/otterflo-view
mount --bind "$b/etc-claude-code" /etc/claude-code
mount --bind "$b/run-box" {HOLDER_DIR}
mount -t tmpfs -o mode=0700 tmpfs {BOXES}
mount --make-rshared /
exec sleep infinity' sh "$b" < /dev/null > /dev/null 2>&1
i=0
while [ "$i" -lt 50 ]; do
  for p in $(pgrep -x sleep); do
    if tr '\0' '\n' < /proc/$p/environ 2>/dev/null | grep -qx "OTTERFLO_BOX=$id" && grep -qE '^NSpid:[[:space:]]+[0-9]+[[:space:]]+1$' /proc/$p/status; then echo "$p"; exit 0; fi
  done
  sleep 0.1; i=$((i + 1))
done
echo "no box init" >&2; exit 1
"#
    )
}

/// As the agent's user inside a box: starts the command namespace's holder and prints its
/// process (as the box sees it). Claude Code's shell snapshots, which it sources before each
/// command, are there read only; the rest of the config folder is an empty folder.
pub fn holder_script() -> String {
    format!(
        r#"(setsid bwrap --unshare-user --disable-userns --bind / / --dev-bind /dev /dev --proc /proc --unshare-pid --tmpfs {CLAUDE_CONFIG} --ro-bind {CLAUDE_CONFIG}/shell-snapshots {CLAUDE_CONFIG}/shell-snapshots -- sleep infinity >/dev/null 2>&1 < /dev/null &)
me=$(readlink /proc/self/ns/pid)
i=0
while [ "$i" -lt 50 ]; do
  for p in $(pgrep -u "$(id -u)" -x sleep); do
    if [ "$(readlink /proc/$p/ns/pid 2>/dev/null)" != "$me" ]; then echo "$p"; exit 0; fi
  done
  sleep 0.1; i=$((i + 1))
done
echo "no holder" >&2; exit 1
"#
    )
}

/// As root inside a box: whether its holder still runs, as the wrapper checks it.
fn holder_alive_script(uid: u32) -> String {
    format!(
        r#"p=$(cat {HOLDER_PID} 2>/dev/null) || exit 1
[ -n "$p" ] && [ -d "/proc/$p" ] && [ "$(stat -c %u "/proc/$p")" = "{uid}" ] && [ "$(readlink "/proc/$p/ns/user")" != "$(readlink /proc/1/ns/user)" ]
"#
    )
}

fn root_options(seconds: u64, stdin: Option<Vec<u8>>) -> ExecOptions {
    ExecOptions {
        cwd: Some("/".into()),
        timeout: Some(Duration::from_secs(seconds)),
        stdin,
        ..Default::default()
    }
}

fn said(result: &ExecResult) -> String {
    let text = format!("{}{}", result.stdout_text(), result.stderr);
    text.trim().chars().take(400).collect()
}

/// The agent's user's ids on the machine.
pub async fn agent_ids(machine: &E2bSandbox) -> Result<(u32, u32), String> {
    let out = machine
        .exec_root(
            &command(&["sh", "-c", "id -u agent && id -g agent"]),
            root_options(30, None),
        )
        .await
        .map_err(|e| e.message)?;
    let ids: Vec<u32> = out
        .stdout_text()
        .split_whitespace()
        .filter_map(|n| n.parse().ok())
        .collect();
    match ids.as_slice() {
        [uid, gid] => Ok((*uid, *gid)),
        _ => Err(format!("The machine has no agent's user: {}", said(&out))),
    }
}

/// Sets the machine up for boxes (`machine_setup_script`), with the wrapper.
pub async fn set_up(machine: &E2bSandbox) -> Result<(), String> {
    let out = machine
        .exec_root(
            &command(&["sh", "-c", &machine_setup_script()]),
            root_options(60, Some(wrapper_script().into_bytes())),
        )
        .await
        .map_err(|e| e.message)?;
    match out.exit_code {
        0 => Ok(()),
        3 => Err(format!(
            "This machine can't hold boxes: {}. Its template must be the Claude Code template, otterflo-claude-code:{}.",
            said(&out),
            crate::e2b_templates::CLAUDE_CODE_TEMPLATE_TAG
        )),
        _ => Err(format!("The machine could not be set up: {}", said(&out))),
    }
}

/// One box of a machine.
pub struct BoxSandbox {
    inner: Arc<E2bSandbox>,
    pub name: String,
    /// Its process 1, as the machine sees it.
    pub init: u32,
    uid: u32,
    gid: u32,
}

impl BoxSandbox {
    /// Makes box `name` on the machine.
    pub async fn make(inner: Arc<E2bSandbox>, name: &str) -> Result<BoxSandbox, String> {
        let (uid, gid) = agent_ids(&inner).await?;
        let out = inner
            .exec_root(
                &command(&["sh", "-c", &box_script(), "sh", name]),
                root_options(60, None),
            )
            .await
            .map_err(|e| e.message)?;
        if out.exit_code != 0 {
            return Err(format!("The box could not be made: {}", said(&out)));
        }
        let init = out
            .stdout_text()
            .trim()
            .parse::<u32>()
            .map_err(|_| format!("The box could not be made: {}", said(&out)))?;
        Ok(BoxSandbox {
            inner,
            name: name.to_string(),
            init,
            uid,
            gid,
        })
    }

    /// The box `name` whose process 1 is `init`, when it still runs (a paused machine keeps its
    /// boxes; one resumed from its disk, without its memory, doesn't).
    pub async fn attach(inner: Arc<E2bSandbox>, name: &str, init: u32) -> Option<BoxSandbox> {
        let check = format!(
            "kill -0 {init} 2>/dev/null && tr '\\0' '\\n' < /proc/{init}/environ | grep -qx 'OTTERFLO_BOX={}'",
            box_name(name)
        );
        let out = inner
            .exec_root(&command(&["sh", "-c", &check]), root_options(30, None))
            .await
            .ok()?;
        if out.exit_code != 0 {
            return None;
        }
        let (uid, gid) = agent_ids(&inner).await.ok()?;
        Some(BoxSandbox {
            inner,
            name: name.to_string(),
            init,
            uid,
            gid,
        })
    }

    /// Ends box `name`: its process 1 (and with it everything in it, the view's daemon too), then
    /// its folders.
    pub async fn end(inner: &E2bSandbox, name: &str, init: Option<u32>) {
        let name = box_name(name);
        let kill = init
            .map(|init| format!("if tr '\\0' '\\n' < /proc/{init}/environ 2>/dev/null | grep -qx 'OTTERFLO_BOX={name}'; then kill -9 {init}; sleep 0.3; fi; "))
            .unwrap_or_default();
        let script = format!("{kill}rm -rf -- '{BOXES}/{name}'");
        if let Err(error) = inner
            .exec_root(&command(&["sh", "-c", &script]), root_options(60, None))
            .await
        {
            tracing::warn!("Box {name}: could not be ended: {}", error.message);
        }
    }

    fn enter(&self) -> Vec<String> {
        command(&[
            "nsenter",
            "--target",
            &self.init.to_string(),
            "--mount",
            "--pid",
            "--",
        ])
    }

    fn as_agent(&self) -> Vec<String> {
        let mut cmd = self.enter();
        cmd.extend(command(&[
            "setpriv",
            &format!("--reuid={}", self.uid),
            &format!("--regid={}", self.gid),
            "--init-groups",
            "--",
        ]));
        cmd
    }

    async fn root(
        &self,
        script: &str,
        seconds: u64,
        stdin: Option<Vec<u8>>,
    ) -> Result<ExecResult, SandboxError> {
        self.exec_root(
            &command(&["sh", "-c", script]),
            root_options(seconds, stdin),
        )
        .await
    }

    /// The box's command namespace: kept when its holder still runs, else started again.
    pub async fn ensure_holder(&self) -> Result<(), String> {
        let alive = self
            .root(&holder_alive_script(self.uid), 30, None)
            .await
            .map_err(|e| e.message)?;
        if alive.exit_code == 0 {
            return Ok(());
        }
        let started = self
            .exec(
                &command(&["sh", "-c", &holder_script()]),
                ExecOptions {
                    cwd: Some("/".into()),
                    timeout: Some(Duration::from_secs(30)),
                    ..Default::default()
                },
            )
            .await
            .map_err(|e| e.message)?;
        let pid = started.stdout_text().trim().to_string();
        if started.exit_code != 0 || pid.parse::<u32>().is_err() {
            return Err(format!(
                "The box's command sandbox could not start: {}",
                said(&started)
            ));
        }
        let recorded = self
            .root(
                &format!("printf '%s\\n' {pid} > {HOLDER_PID}.new && chown root:root {HOLDER_PID}.new && chmod 0644 {HOLDER_PID}.new && mv -f {HOLDER_PID}.new {HOLDER_PID}"),
                30,
                None,
            )
            .await
            .map_err(|e| e.message)?;
        if recorded.exit_code != 0 {
            return Err(format!(
                "The box's command sandbox could not be recorded: {}",
                said(&recorded)
            ));
        }
        Ok(())
    }
}

#[async_trait]
impl Sandbox for BoxSandbox {
    fn id(&self) -> &str {
        self.inner.id()
    }

    fn workdir(&self) -> &str {
        crate::workspace_view::MOUNTPOINT
    }

    async fn exec(&self, cmd: &[String], options: ExecOptions) -> Result<ExecResult, SandboxError> {
        let mut full = self.as_agent();
        full.extend(cmd.iter().cloned());
        let mut options = options;
        options
            .env
            .entry("HOME".into())
            .or_insert_with(|| AGENT_HOME.into());
        options
            .env
            .entry("PATH".into())
            .or_insert_with(|| PATH.into());
        // nsenter starts at the box's root; the command's own folder comes after.
        if let Some(cwd) = options.cwd.take().filter(|cwd| cwd != "/") {
            let at = self.as_agent().len();
            full.splice(at..at, command(&["env", "-C", &cwd]));
        }
        options.cwd = Some("/".into());
        self.inner.exec_root(&full, options).await
    }

    async fn exec_root(
        &self,
        cmd: &[String],
        options: ExecOptions,
    ) -> Result<ExecResult, SandboxError> {
        let mut full = self.enter();
        full.extend(cmd.iter().cloned());
        self.inner.exec_root(&full, options).await
    }

    async fn spawn(
        &self,
        cmd: &[String],
        cwd: Option<&str>,
        env: &BTreeMap<String, String>,
    ) -> Result<SandboxProcess, SandboxError> {
        let mut full = self.as_agent();
        if let Some(cwd) = cwd {
            full.extend(command(&["env", "-C", cwd]));
        }
        full.extend(cmd.iter().cloned());
        let mut env = env.clone();
        env.entry("HOME".into())
            .or_insert_with(|| AGENT_HOME.into());
        env.entry("PATH".into()).or_insert_with(|| PATH.into());
        self.inner
            .spawn_as(Some("root"), &full, Some("/"), &env)
            .await
    }

    async fn write_files(&self, files: Vec<SandboxFile>) -> Result<(), SandboxError> {
        for file in files {
            if is_claude_config(&file.path) {
                return Err(config_refused(&file.path));
            }
            let path = if file.path.starts_with('/') {
                file.path.clone()
            } else {
                format!("{}/{}", self.workdir(), file.path)
            };
            let (owner, mode) = if file.read_only {
                ("root:agent", file.mode.unwrap_or(0o640))
            } else {
                ("agent:agent", file.mode.unwrap_or(0o644))
            };
            let out = self
                .exec_root(
                    &command(&[
                        "sh",
                        "-c",
                        "set -e; mkdir -p \"$(dirname \"$1\")\"; cat > \"$1.otterflo\"; chown \"$2\" \"$1.otterflo\"; chmod \"$3\" \"$1.otterflo\"; mv -f \"$1.otterflo\" \"$1\"",
                        "sh",
                        &path,
                        owner,
                        &format!("{mode:o}"),
                    ]),
                    root_options(120, Some(file.content)),
                )
                .await?;
            if out.exit_code != 0 {
                return Err(SandboxError::new(
                    ErrorCode::DockerError,
                    format!("{path} could not be written in the box: {}", said(&out)),
                ));
            }
        }
        Ok(())
    }

    async fn read_file(&self, path: &str, max_bytes: u64) -> Result<Vec<u8>, SandboxError> {
        if is_claude_config(path) {
            return Err(config_refused(path));
        }
        let out = self
            .exec_root(
                &command(&[
                    "sh",
                    "-c",
                    "[ -f \"$1\" ] || exit 3; [ \"$(stat -c %s \"$1\")\" -le \"$2\" ] || exit 4; cat \"$1\"",
                    "sh",
                    path,
                    &max_bytes.to_string(),
                ]),
                root_options(120, None),
            )
            .await?;
        match out.exit_code {
            0 => Ok(out.stdout),
            3 => Err(SandboxError::new(
                ErrorCode::NotFound,
                format!("{path} is not in the box."),
            )),
            4 => Err(SandboxError::new(
                ErrorCode::TooLarge,
                format!("{path} is larger than {max_bytes} bytes."),
            )),
            _ => Err(SandboxError::new(
                ErrorCode::DockerError,
                format!("{path} could not be read in the box: {}", said(&out)),
            )),
        }
    }

    /// A box is kept by its machine, not by the run.
    async fn keep_until(&self, _until_ms: i64) -> Result<(), SandboxError> {
        Ok(())
    }

    /// A box outlives its runs: the machine's sweeps and Start fresh end it.
    async fn stop(&self) -> Result<(), SandboxError> {
        Ok(())
    }

    /// The machine pauses, not one of its boxes.
    async fn pause(&self) -> Result<(), SandboxError> {
        Ok(())
    }

    /// The machine's own names for the run-token proxies (`run_hosts.rs`).
    fn host_label(&self) -> Option<String> {
        self.inner.host_label()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_a_box_from_its_session_safely() {
        assert_eq!(
            box_name("6F1C2D3E-0000-4000-8000-00000000000A"),
            "6f1c2d3e-0000-4000-8000-00000000000a"
        );
        assert_eq!(box_name("../../etc"), "etc");
        assert_eq!(box_name("$(rm -rf /)"), "rm-rf");
        assert_eq!(box_name(""), "box");
        assert_eq!(box_name(&"a".repeat(100)).len(), 64);
    }

    #[test]
    fn never_touches_claude_codes_config_folder() {
        for path in [
            "/var/lib/otterflo-claude",
            "/var/lib/otterflo-claude/.credentials.json",
            "/var/lib/otterflo-claude/.claude.json",
            "/home/agent/.claude/.credentials.json",
            "/home/agent/.claude.json",
        ] {
            assert!(is_claude_config(path), "{path}");
        }
        for path in [
            "/etc/claude-code/managed-settings.json",
            "/etc/claude-code/CLAUDE.md",
            "/var/lib/otterflo-claudex",
            "/workspace/notes.md",
        ] {
            assert!(!is_claude_config(path), "{path}");
        }
    }

    #[test]
    fn the_wrapper_joins_the_holder_or_refuses() {
        let script = wrapper_script();
        assert!(script.contains(HOLDER_PID));
        assert!(
            script.contains("nsenter --target \"$p\" --user --mount --pid --preserve-credentials")
        );
        assert!(script.contains(REFUSED));
        assert!(script.contains("exit 126"));
        // A non-number or the box's own user namespace refuses, never runs the command bare.
        assert!(script.contains("*[!0-9]*"));
        assert!(script.contains("readlink /proc/self/ns/user"));
        assert!(!script.contains("exec /bin/bash -c \"$1\""));
    }

    #[test]
    fn the_holder_hides_the_config_folder_and_makes_no_user_namespaces() {
        let script = holder_script();
        assert!(script.contains("--unshare-user --disable-userns"));
        assert!(script.contains(&format!("--tmpfs {CLAUDE_CONFIG}")));
        assert!(script.contains("--unshare-pid"));
        // Commands keep the box's network, so localhost servers still answer.
        assert!(!script.contains("--unshare-net"));
        assert!(script.contains("--bind / /"));
    }

    #[test]
    fn a_box_has_its_own_settings_projects_and_records_and_shares_mounts_within() {
        let script = box_script();
        for line in [
            "mount --bind \"$b/etc-claude-code\" /etc/claude-code",
            "mount --bind \"$b/projects\" /var/lib/otterflo-claude/projects",
            "mount --bind \"$b/shell-snapshots\" /var/lib/otterflo-claude/shell-snapshots",
            "mount --bind \"$b/run-box\" /run/otterflo-box",
            "mount --make-rshared /",
            "--propagation private",
            "mount -t tmpfs -o mode=0700 tmpfs /var/lib/otterflo-boxes",
        ] {
            assert!(script.contains(line), "{line}");
        }
        // The view's own setup unmounts whatever is at /workspace, so the box mounts nothing there.
        assert!(!script.contains("mount --bind /workspace"));
    }
}
