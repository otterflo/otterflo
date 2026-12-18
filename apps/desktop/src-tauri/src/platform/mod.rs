//! What differs between macOS, Windows and Linux (contracts/desktop.md, "Windows and Linux"), in one
//! place: which OS this is and what the pages call things there, where the app keeps its data,
//! starting programs without a console window, file modes, folder links, opening things in the
//! person's own apps, and the computer's name.
//!
//! The platform services each sit behind one small seam with an implementation per OS: saved
//! sign-ins (the `accounts::keychain::SecretStore` trait: the Keychain, Windows Credential Manager,
//! the Secret Service), keeping the computer awake (the `power::Power` trait: IOKit,
//! `SetThreadExecutionState`, logind), start at login (the [`login::StartAtLogin`] trait), and
//! notifications (`notifications::show`), the folder picker (`folders::picker::choose`) and the
//! tray ([`tray_available`]).

use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use serde::Serialize;

pub mod helpers;
pub mod instance;
pub mod login;
#[cfg(target_os = "linux")]
pub mod linux;
#[cfg(windows)]
pub mod windows;

/// The OS the app was built for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Os {
    Macos,
    Windows,
    Linux,
}

pub const OS: Os = if cfg!(target_os = "macos") {
    Os::Macos
} else if cfg!(windows) {
    Os::Windows
} else {
    Os::Linux
};

impl Os {
    /// Its name, for the user agent: `macOS`, `Windows`, `Linux`.
    pub fn name(self) -> &'static str {
        match self {
            Os::Macos => "macOS",
            Os::Windows => "Windows",
            Os::Linux => "Linux",
        }
    }

    /// The person's file manager, as the pages name it.
    pub fn file_manager(self) -> &'static str {
        match self {
            Os::Macos => "Finder",
            Os::Windows => "File Explorer",
            Os::Linux => "Files",
        }
    }

    /// Whether a workspace can be a drive (File Provider): the Mac only. Windows and Linux have
    /// workspace folders only, for now.
    pub fn drives(self) -> bool {
        self == Os::Macos
    }
}

/// `platform()` on the bridge: what the desktop pages adapt to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    pub os: Os,
    /// `aarch64` or `x86_64`.
    pub arch: &'static str,
    pub drives: bool,
    pub file_manager: &'static str,
}

pub fn info() -> Info {
    Info { os: OS, arch: std::env::consts::ARCH, drives: OS.drives(), file_manager: OS.file_manager() }
}

/// What sentences call the computer the app runs on. "This computer" on every OS: Settings ›
/// This computer, "Run my tasks on this computer".
pub const THIS_COMPUTER: &str = "this computer";

/// The app's own data (accounts without tokens, folders, connections):
/// `~/Library/Application Support/com.otterflo.desktop` on a Mac,
/// `%LOCALAPPDATA%\com.otterflo.desktop` on Windows, `~/.local/share/com.otterflo.desktop` on Linux
/// (`$XDG_DATA_HOME` when set): the folders Tauri uses for the app's own data there.
pub fn data_dir(home: &Path, bundle_id: &str) -> PathBuf {
    data_dir_with(home, bundle_id, |name| std::env::var_os(name).filter(|value| !value.is_empty()).map(PathBuf::from))
}

pub fn data_dir_with(home: &Path, bundle_id: &str, var: impl Fn(&str) -> Option<PathBuf>) -> PathBuf {
    match OS {
        Os::Macos => home.join("Library/Application Support").join(bundle_id),
        Os::Windows => var("LOCALAPPDATA").filter(|dir| dir.is_absolute()).unwrap_or_else(|| home.join("AppData").join("Local")).join(bundle_id),
        Os::Linux => var("XDG_DATA_HOME").filter(|dir| dir.is_absolute()).unwrap_or_else(|| home.join(".local").join("share")).join(bundle_id),
    }
}

/// Where the app's log goes (`crate::logs`): `~/Library/Logs/Otterflo` on a Mac, as Console lists
/// it; `%LOCALAPPDATA%\com.otterflo.desktop\logs` on Windows; `~/.local/state/com.otterflo.desktop/logs`
/// on Linux (`$XDG_STATE_HOME` when set), where the XDG folders keep logs.
pub fn log_dir(home: &Path, bundle_id: &str) -> PathBuf {
    log_dir_with(home, bundle_id, |name| std::env::var_os(name).filter(|value| !value.is_empty()).map(PathBuf::from))
}

pub fn log_dir_with(home: &Path, bundle_id: &str, var: impl Fn(&str) -> Option<PathBuf>) -> PathBuf {
    match OS {
        Os::Macos => home.join("Library/Logs/Otterflo"),
        Os::Windows => data_dir_with(home, bundle_id, var).join("logs"),
        Os::Linux => var("XDG_STATE_HOME").filter(|dir| dir.is_absolute()).unwrap_or_else(|| home.join(".local").join("state")).join(bundle_id).join("logs"),
    }
}

/// A path as people read it: `~/Otterflo/Acme` under the home folder on macOS and Linux; the whole
/// path on Windows (`C:\Users\alex\Otterflo\acme`), where `~` means nothing.
pub fn display_path(home: &Path, path: &Path) -> String {
    if OS == Os::Windows {
        return path.display().to_string();
    }
    match path.strip_prefix(home) {
        Ok(rest) if rest.as_os_str().is_empty() => "~".to_string(),
        Ok(rest) => format!("~/{}", rest.display()),
        Err(_) => path.display().to_string(),
    }
}

/// `CREATE_NO_WINDOW`: a console program the app starts (git, node, Claude Code) gets no window of
/// its own on Windows.
#[cfg(windows)]
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// `CREATE_NEW_PROCESS_GROUP`, so a run's agent and what it starts end together.
#[cfg(windows)]
pub const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
/// `CREATE_NEW_CONSOLE`: a terminal the person asked for gets a window.
#[cfg(windows)]
pub const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;

/// A program the app starts in the background: no console window on Windows.
pub fn command(program: impl AsRef<OsStr>) -> tokio::process::Command {
    #[allow(unused_mut)]
    let mut command = tokio::process::Command::new(program);
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    command
}

/// [`command`], for the standard library's `Command`.
pub fn std_command(program: impl AsRef<OsStr>) -> std::process::Command {
    #[allow(unused_mut)]
    let mut command = std::process::Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// Starts `command` in a process group of its own, so [`end_process`] ends what it started too.
pub fn own_group(command: &mut tokio::process::Command) -> &mut tokio::process::Command {
    #[cfg(unix)]
    command.process_group(0);
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP);
    command
}

/// Ends a child started with [`own_group`] and everything it started: `TERM` to its group, then
/// `KILL` after 3 seconds (macOS, Linux); `taskkill /T /F` on its tree (Windows).
pub async fn end_process(child: &mut tokio::process::Child) {
    use std::process::Stdio;
    use std::time::Duration;
    let Some(pid) = child.id() else { return };
    #[cfg(unix)]
    {
        let group = format!("-{pid}");
        let signal = |name: &'static str| {
            let group = group.clone();
            async move {
                let _ = command("/bin/kill").args([name, "--", &group]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().await;
            }
        };
        signal("-TERM").await;
        if tokio::time::timeout(Duration::from_secs(3), child.wait()).await.is_ok() {
            return;
        }
        signal("-KILL").await;
    }
    #[cfg(windows)]
    {
        let taskkill = system32("taskkill.exe");
        let _ = command(taskkill).args(["/PID", &pid.to_string(), "/T", "/F"]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().await;
    }
    let _ = child.start_kill();
    let _ = tokio::time::timeout(Duration::from_secs(2), child.wait()).await;
}

/// A program in Windows' own folder (`C:\Windows\System32\<name>`), never one found on `PATH`.
#[cfg(windows)]
pub fn system32(name: &str) -> PathBuf {
    let root = std::env::var_os("SystemRoot").map(PathBuf::from).filter(|root| root.is_absolute()).unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    root.join("System32").join(name)
}

/// Sets a file's mode (macOS, Linux). Windows has no modes: its folders under the person's profile
/// are theirs alone already.
pub fn set_mode(path: impl AsRef<Path>, mode: u32) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))
    }
    #[cfg(not(unix))]
    {
        let _ = (path.as_ref(), mode);
        Ok(())
    }
}

/// A file's mode bits, or none on Windows.
pub fn mode_of(meta: &std::fs::Metadata) -> Option<u32> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        Some(meta.permissions().mode() & 0o7777)
    }
    #[cfg(not(unix))]
    {
        let _ = meta;
        None
    }
}

/// Whether `path` is a program to run: an executable file (macOS, Linux); on Windows a file whose
/// extension runs (`.exe`, `.cmd`, `.bat`, `.com`).
pub fn is_executable(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else { return false };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        path.extension().and_then(OsStr::to_str).is_some_and(|ext| ["exe", "cmd", "bat", "com"].iter().any(|runs| runs.eq_ignore_ascii_case(ext)))
    }
}

/// The names a program goes by on disk: `claude` on macOS and Linux; on Windows `claude.exe`, then
/// npm's `claude.cmd` and `claude.bat`.
pub fn program_names(name: &str) -> Vec<String> {
    if OS == Os::Windows {
        if Path::new(name).extension().is_some() {
            return vec![name.to_string()];
        }
        return ["exe", "cmd", "bat"].iter().map(|ext| format!("{name}.{ext}")).collect();
    }
    vec![name.to_string()]
}

/// A `PATH` value's folders, absolute ones only, in order (`:` on macOS and Linux, `;` on Windows).
pub fn path_dirs(path_var: &str) -> Vec<PathBuf> {
    std::env::split_paths(path_var).filter(|dir| dir.is_absolute()).collect()
}

/// The first `name` that runs: in each absolute `PATH` folder in order, under each of its
/// [`program_names`], then each of `places` (full paths; on Windows also with a program extension).
pub fn find_program(path_var: Option<&str>, name: &str, places: &[PathBuf], runs: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    let names = program_names(name);
    let on_path = path_var.into_iter().flat_map(path_dirs).flat_map(|dir| names.iter().map(move |name| dir.join(name)).collect::<Vec<_>>());
    let elsewhere = places.iter().flat_map(|place| {
        let mut all = vec![place.clone()];
        if OS == Os::Windows && place.extension().is_none() {
            all.extend(["exe", "cmd", "bat"].iter().map(|ext| place.with_extension(ext)));
        }
        all
    });
    on_path.chain(elsewhere).find(|candidate| runs(candidate))
}

/// `canonicalize`, as other programs read paths: on Windows without the `\\?\` it adds (git and
/// people's tools don't take those), unless the path needs it (longer than Windows' old limit).
pub fn canonical(path: impl AsRef<Path>) -> std::io::Result<PathBuf> {
    let real = std::fs::canonicalize(path)?;
    #[cfg(windows)]
    {
        let plain = windows::plain(&real);
        if plain.as_os_str().len() < 260 {
            return Ok(plain);
        }
    }
    Ok(real)
}

/// A link at `link` to the folder `target`: a symbolic link on macOS and Linux; a directory junction
/// on Windows, which needs no Developer Mode (symbolic links there do).
pub fn link_folder(target: &Path, link: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(target, link)
    }
    #[cfg(windows)]
    {
        windows::junction(target, link)
    }
}

/// Opens a web address in the person's default browser.
pub fn open_url(url: &str) -> std::io::Result<()> {
    #[cfg(target_os = "macos")]
    let mut open = {
        let mut open = std_command("/usr/bin/open");
        open.arg(url);
        open
    };
    #[cfg(windows)]
    let mut open = {
        let mut open = std_command(system32("rundll32.exe"));
        open.arg("url.dll,FileProtocolHandler").arg(url);
        open
    };
    #[cfg(target_os = "linux")]
    let mut open = {
        let mut open = std_command("xdg-open");
        open.arg(url);
        open
    };
    open.stdin(std::process::Stdio::null()).spawn().map(|_| ())
}

/// Shows `path` in the file manager: a folder opens; a file shows selected in its folder (Finder,
/// File Explorer; on Linux, the file manager's `ShowItems` when it has one, else its folder opens).
pub async fn reveal(path: &Path) -> anyhow::Result<()> {
    let is_dir = tokio::fs::metadata(path).await.is_ok_and(|meta| meta.is_dir());
    #[cfg(target_os = "macos")]
    {
        let mut open = command("/usr/bin/open");
        if !is_dir {
            open.arg("-R");
        }
        let status = open.arg(path).status().await?;
        anyhow::ensure!(status.success(), "Couldn't show {} in Finder.", path.display());
    }
    #[cfg(windows)]
    {
        windows::reveal(path, is_dir)?;
    }
    #[cfg(target_os = "linux")]
    {
        if is_dir || !linux::show_items(path) {
            let folder = if is_dir { path } else { path.parent().unwrap_or(path) };
            let status = command("xdg-open").arg(folder).stdin(std::process::Stdio::null()).status().await?;
            anyhow::ensure!(status.success(), "Couldn't show {} in Files.", path.display());
        }
    }
    Ok(())
}

/// Opens a terminal window in `folder` (Windows and Linux), running `program` there when given
/// (`claude`, for Open in Claude Code), else the person's shell. The folder is the new window's
/// working folder, never part of a command line. Windows: PowerShell in a console of its own
/// (Windows Terminal when it is the default terminal). Linux: the desktop's terminal, the first of
/// the usual ones found on `PATH`.
pub fn open_terminal(folder: &Path, program: Option<&str>) -> anyhow::Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let powershell = system32("WindowsPowerShell").join("v1.0").join("powershell.exe");
        let mut terminal = std::process::Command::new(powershell);
        terminal.arg("-NoExit");
        if let Some(program) = program {
            terminal.args(["-Command", program]);
        }
        terminal.current_dir(folder).creation_flags(CREATE_NEW_CONSOLE).spawn()?;
        Ok(())
    }
    #[cfg(target_os = "linux")]
    {
        let path = std::env::var("PATH").ok();
        // Each terminal and how it is told the program to run.
        let terminals: [(&str, &[&str]); 10] = [
            ("x-terminal-emulator", &["-e"]),
            ("gnome-terminal", &["--"]),
            ("ptyxis", &["--"]),
            ("kgx", &["--"]),
            ("konsole", &["-e"]),
            ("xfce4-terminal", &["-x"]),
            ("tilix", &["-e"]),
            ("alacritty", &["-e"]),
            ("kitty", &[]),
            ("xterm", &["-e"]),
        ];
        for (name, run) in terminals {
            let Some(found) = find_program(path.as_deref(), name, &[], is_executable) else { continue };
            let mut terminal = std::process::Command::new(found);
            if let Some(program) = program {
                terminal.args(run).arg(program);
            }
            terminal.current_dir(folder).stdin(std::process::Stdio::null()).spawn()?;
            return Ok(());
        }
        anyhow::bail!("No terminal was found. Install one, such as GNOME Terminal or Konsole.")
    }
    #[cfg(target_os = "macos")]
    {
        let _ = (folder, program);
        anyhow::bail!("the Mac opens Terminal through claude_code::open")
    }
}

/// Opens `folder` in an editor's own command (`code`, `cursor`) found on `PATH` (Windows and
/// Linux; also VS Code's own install folder on Windows). The folder is one argument.
pub fn open_editor(command_name: &str, label: &str, folder: &Path) -> anyhow::Result<()> {
    let mut places = Vec::new();
    if OS == Os::Windows
        && let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from).filter(|dir| dir.is_absolute())
    {
        places.push(local.join("Programs").join("Microsoft VS Code").join("bin").join(format!("{command_name}.cmd")));
        places.push(local.join("Programs").join("cursor").join("resources").join("app").join("bin").join(format!("{command_name}.cmd")));
    }
    let editor = find_program(std::env::var("PATH").ok().as_deref(), command_name, &places, is_executable)
        .ok_or_else(|| anyhow::anyhow!("Couldn't find {label}'s `{command_name}` command. Install {label}, or add its command to your PATH."))?;
    std_command(editor).arg(folder).stdin(std::process::Stdio::null()).spawn()?;
    Ok(())
}

/// The computer's name, as people know it: the Mac's from System Settings › Sharing; Windows'
/// (`COMPUTERNAME`); on Linux the pretty host name when set, else the host name.
pub fn device_name() -> String {
    let name = match OS {
        Os::Macos => {
            let from = |program: &str, args: &[&str]| {
                std_command(program)
                    .args(args)
                    .output()
                    .ok()
                    .filter(|out| out.status.success())
                    .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_string())
                    .filter(|name| !name.is_empty())
            };
            from("/usr/sbin/scutil", &["--get", "ComputerName"]).or_else(|| from("/bin/hostname", &["-s"]))
        }
        Os::Windows => std::env::var("COMPUTERNAME").ok(),
        Os::Linux => std::fs::read_to_string("/etc/machine-info")
            .ok()
            .and_then(|info| pretty_hostname(&info))
            .or_else(|| std::fs::read_to_string("/proc/sys/kernel/hostname").ok().map(|name| name.trim().to_string())),
    };
    crate::config::clean_device_name(name.as_deref().unwrap_or(""))
}

/// `PRETTY_HOSTNAME="Alex's Laptop"` from `/etc/machine-info`.
pub fn pretty_hostname(info: &str) -> Option<String> {
    info.lines()
        .filter_map(|line| line.trim().strip_prefix("PRETTY_HOSTNAME="))
        .map(|value| value.trim().trim_matches('"').trim_matches('\'').to_string())
        .find(|value| !value.is_empty())
}

/// Whether the tray can show the app's icon: always on macOS and Windows; on Linux only with an
/// AppIndicator library and a desktop that shows such icons (GNOME needs an extension). Without
/// one, the workbench stays in the taskbar instead of hiding.
pub fn tray_available() -> bool {
    #[cfg(target_os = "linux")]
    {
        linux::tray_available()
    }
    #[cfg(not(target_os = "linux"))]
    {
        true
    }
}

/// Programs that tests write and run.
#[cfg(all(test, unix))]
pub(crate) mod tests_support {
    use std::io::Write;
    use std::path::Path;
    use std::process::{Command, Stdio};

    /// Writes `text` to `path` as a program (mode 0o755) that can run at once. `tee` writes it, in
    /// a process of its own, so this process never has it open for writing. Tests start processes
    /// on several threads, and a child started while this process had the file open keeps that
    /// descriptor until it runs its own program. Linux won't run a file that any process has open
    /// for writing ("Text file busy"), so a program written here and run at once sometimes didn't
    /// start.
    pub fn write_program(path: &Path, text: &str) {
        let mut tee = Command::new("tee").arg(path).stdin(Stdio::piped()).stdout(Stdio::null()).spawn().unwrap();
        tee.stdin.take().unwrap().write_all(text.as_bytes()).unwrap();
        assert!(tee.wait().unwrap().success(), "tee didn't write {}", path.display());
        super::set_mode(path, 0o755).unwrap();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_pages_learn_the_os() {
        let info = serde_json::to_value(info()).unwrap();
        assert_eq!(info["drives"], serde_json::json!(cfg!(target_os = "macos")));
        let os = info["os"].as_str().unwrap();
        assert_eq!(os, if cfg!(target_os = "macos") { "macos" } else if cfg!(windows) { "windows" } else { "linux" });
        assert!(["Finder", "File Explorer", "Files"].contains(&info["fileManager"].as_str().unwrap()));
        assert!(["aarch64", "x86_64"].contains(&info["arch"].as_str().unwrap()));
    }

    #[test]
    fn the_data_folder_is_tauris_on_each_os() {
        let none = |_: &str| None;
        if cfg!(target_os = "macos") {
            let home = Path::new("/Users/alex");
            assert_eq!(data_dir_with(home, "com.otterflo.desktop", none), home.join("Library/Application Support/com.otterflo.desktop"));
        } else if cfg!(windows) {
            let home = Path::new(r"C:\Users\alex");
            assert_eq!(data_dir_with(home, "com.otterflo.desktop", none), PathBuf::from(r"C:\Users\alex\AppData\Local\com.otterflo.desktop"));
        } else {
            let home = Path::new("/home/alex");
            assert_eq!(data_dir_with(home, "com.otterflo.desktop", none), PathBuf::from("/home/alex/.local/share/com.otterflo.desktop"));
            let set = |name: &str| (name == "XDG_DATA_HOME").then(|| PathBuf::from("/data/alex"));
            assert_eq!(data_dir_with(home, "com.otterflo.desktop", set), PathBuf::from("/data/alex/com.otterflo.desktop"));
        }
    }

    #[test]
    fn the_log_is_where_each_os_keeps_logs() {
        let none = |_: &str| None;
        if cfg!(target_os = "macos") {
            assert_eq!(log_dir_with(Path::new("/Users/alex"), "com.otterflo.desktop", none), PathBuf::from("/Users/alex/Library/Logs/Otterflo"));
        } else if cfg!(windows) {
            let home = Path::new(r"C:\Users\alex");
            assert_eq!(log_dir_with(home, "com.otterflo.desktop", none), PathBuf::from(r"C:\Users\alex\AppData\Local\com.otterflo.desktop\logs"));
        } else {
            let home = Path::new("/home/alex");
            assert_eq!(log_dir_with(home, "com.otterflo.desktop", none), PathBuf::from("/home/alex/.local/state/com.otterflo.desktop/logs"));
            let set = |name: &str| (name == "XDG_STATE_HOME").then(|| PathBuf::from("/state/alex"));
            assert_eq!(log_dir_with(home, "com.otterflo.desktop", set), PathBuf::from("/state/alex/com.otterflo.desktop/logs"));
        }
    }

    #[test]
    fn programs_go_by_their_names_on_each_os() {
        if cfg!(windows) {
            assert_eq!(program_names("claude"), ["claude.exe", "claude.cmd", "claude.bat"]);
            assert_eq!(program_names("git.exe"), ["git.exe"]);
            assert_eq!(path_dirs(r"C:\Windows;relative;C:\Program Files\Git\cmd"), [PathBuf::from(r"C:\Windows"), PathBuf::from(r"C:\Program Files\Git\cmd")]);
        } else {
            assert_eq!(program_names("claude"), ["claude"]);
            assert_eq!(path_dirs("/usr/bin:relative::/opt/homebrew/bin"), [PathBuf::from("/usr/bin"), PathBuf::from("/opt/homebrew/bin")]);
        }
    }

    #[test]
    fn paths_read_as_people_know_them() {
        if cfg!(windows) {
            let home = Path::new(r"C:\Users\alex");
            assert_eq!(display_path(home, &home.join(r"Otterflo\acme")), r"C:\Users\alex\Otterflo\acme");
        } else {
            let home = Path::new("/home/alex");
            assert_eq!(display_path(home, &home.join("Otterflo/acme")), "~/Otterflo/acme");
            assert_eq!(display_path(home, home), "~");
            assert_eq!(display_path(home, Path::new("/mnt/data/acme")), "/mnt/data/acme");
        }
    }

    #[test]
    fn reads_the_pretty_host_name() {
        assert_eq!(pretty_hostname("CHASSIS=laptop\nPRETTY_HOSTNAME=\"Alex's Laptop\"\n").as_deref(), Some("Alex's Laptop"));
        assert_eq!(pretty_hostname("PRETTY_HOSTNAME=\n"), None);
        assert_eq!(pretty_hostname(""), None);
    }

    #[test]
    fn a_folder_link_reaches_its_folder() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("clone");
        std::fs::create_dir_all(&target).unwrap();
        std::fs::write(target.join("README.md"), b"# Acme").unwrap();
        let link = dir.path().join("web");
        link_folder(&target, &link).unwrap();
        assert_eq!(std::fs::read(link.join("README.md")).unwrap(), b"# Acme");
        assert!(std::fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
    }

    #[cfg(unix)]
    #[test]
    fn programs_run_when_their_mode_says_so() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("claude");
        std::fs::write(&file, b"#!/bin/sh\n").unwrap();
        set_mode(&file, 0o644).unwrap();
        assert!(!is_executable(&file));
        set_mode(&file, 0o755).unwrap();
        assert!(is_executable(&file));
        assert_eq!(mode_of(&std::fs::metadata(&file).unwrap()), Some(0o755));
        assert!(!is_executable(dir.path()));
    }

    #[cfg(windows)]
    #[test]
    fn programs_run_by_their_extension() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["claude.cmd", "notes.txt"] {
            std::fs::write(dir.path().join(name), b"x").unwrap();
        }
        assert!(is_executable(&dir.path().join("claude.cmd")));
        assert!(!is_executable(&dir.path().join("notes.txt")));
        assert!(!is_executable(dir.path()));
    }
}
