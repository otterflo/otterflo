//! `otterflo-runner update` (contracts/run-locations.md, "Updates"): asks the API which runner
//! release it serves (`GET /v1/runner/release`), and when that is newer than this one, checks its
//! signature and SHA-256, swaps the binary in place and lets systemd start it again.
//!
//! - `--check` only says whether there is one.
//! - `--when-idle` is the daily timer's (`otterflo-runner-update.timer`): nothing with
//!   `RUNNER_AUTO_UPDATE=off`, and it updates only once no run is on the runner's record
//!   (`runs.json`), waiting up to an hour for that.
//! - The binary that was replaced stays beside the new one as `otterflo-runner.previous`.
//! - Nothing of a release runs before its signature and SHA-256 are checked. The new binary then
//!   has to say its version (`otterflo-runner version`) before it replaces this one, which also
//!   catches a build for another architecture.

use super::layout::{self, Settings};
use super::release::{self, Release};
use super::{VERSION, http_client};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const USAGE: &str = "\
Usage: otterflo-runner update [--check] [--when-idle] [--allow-unsigned]

Updates this runner to the release its Otterflo server names, after checking its signature and
SHA-256, then restarts the service.

  --check           Only say whether there is a newer release
  --when-idle       Update only once no run is going (what the daily timer runs)
  --allow-unsigned  For a build without Otterflo's release key: check the SHA-256 only";

#[derive(Clone, Debug)]
pub struct Options {
    pub api: String,
    pub data_dir: PathBuf,
    /// The binary to replace: this one.
    pub binary: PathBuf,
    pub check: bool,
    pub when_idle: bool,
    pub allow_unsigned: bool,
    pub auto_update: bool,
    /// How long `--when-idle` waits for the runs to end, and how often it looks.
    pub idle_wait: Duration,
    pub idle_every: Duration,
    /// Restart `otterflo-runner.service` after the swap.
    pub restart: bool,
}

impl Options {
    pub fn parse(args: &[String], settings: &Settings) -> Result<Option<Options>, String> {
        let (mut check, mut when_idle, mut allow_unsigned) = (false, false, false);
        for arg in args {
            match arg.as_str() {
                "--check" => check = true,
                "--when-idle" => when_idle = true,
                "--allow-unsigned" => allow_unsigned = true,
                "-h" | "--help" => return Ok(None),
                other => return Err(format!("{other} isn't an option of update.\n\n{USAGE}")),
            }
        }
        let api = settings.api_url().ok_or_else(|| {
            "This runner doesn't know its Otterflo API: set OTTERFLO_API_URL, or sign it in with `otterflo-runner login`."
                .to_string()
        })?;
        let binary = std::env::current_exe()
            .map_err(|error| format!("This runner can't find its own binary ({error})."))?;
        Ok(Some(Options {
            api,
            data_dir: settings.data_dir(),
            binary,
            check,
            when_idle,
            allow_unsigned,
            auto_update: !matches!(
                settings
                    .get("RUNNER_AUTO_UPDATE")
                    .map(str::to_lowercase)
                    .as_deref(),
                Some("off" | "false" | "no")
            ),
            idle_wait: Duration::from_secs(3600),
            idle_every: Duration::from_secs(30),
            restart: true,
        }))
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Outcome {
    /// This is the release the server names, or a later one.
    Latest,
    /// `--check`: a newer one is out.
    Available(String),
    Updated {
        from: String,
        to: String,
    },
    /// `--when-idle`: runs kept going for the whole wait.
    Busy,
    /// `--when-idle` with `RUNNER_AUTO_UPDATE=off`.
    Off,
}

/// The runs on the runner's record (`runs.json`): working on them, or still ending them.
pub fn runs_on_record(data_dir: &Path) -> usize {
    std::fs::read(data_dir.join("runs.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .and_then(|file| {
            file.get("runs")
                .and_then(|runs| runs.as_array())
                .map(Vec::len)
        })
        .unwrap_or(0)
}

/// Checks a release before anything of it is downloaded: its signature with any one of `keys`,
/// or, without any, only when the caller allows that.
pub fn check_release(
    release: &Release,
    keys: &[Vec<u8>],
    allow_unsigned: bool,
) -> Result<(), String> {
    match keys {
        [_, ..] => release.verify_any(keys),
        [] if allow_unsigned => Ok(()),
        [] => Err("This build of otterflo-runner has no release key built in, so it can't check a release's signature. Install a release build, or pass --allow-unsigned to check the SHA-256 only.".into()),
    }
}

pub async fn update(
    options: &Options,
    keys: &[Vec<u8>],
    out: &mut (dyn Write + Send),
) -> Result<Outcome, String> {
    if options.when_idle && !options.auto_update {
        let _ = writeln!(
            out,
            "Updates are off on this runner (RUNNER_AUTO_UPDATE=off)."
        );
        return Ok(Outcome::Off);
    }
    let client = http_client()?;
    let release = release::fetch(&client, &options.api).await?;
    if !release::newer(&release.version, VERSION) {
        let _ = writeln!(out, "otterflo-runner {VERSION} is the latest release.");
        return Ok(Outcome::Latest);
    }
    check_release(&release, keys, options.allow_unsigned)?;
    let arch = release::this_arch().ok_or_else(|| {
        format!(
            "Otterflo has no runner builds for {}.",
            std::env::consts::ARCH
        )
    })?;
    let asset = release
        .asset(arch)
        .ok_or_else(|| format!("Release {} has no build for {arch}.", release.version))?;
    if options.check {
        let _ = writeln!(
            out,
            "otterflo-runner {} is out; this is {VERSION}. Run `sudo otterflo-runner update`.",
            release.version
        );
        return Ok(Outcome::Available(release.version));
    }
    if options.when_idle && !wait_until_idle(options, out).await {
        return Ok(Outcome::Busy);
    }
    let _ = writeln!(
        out,
        "Downloading otterflo-runner {} for {arch}…",
        release.version
    );
    let dir = options.binary.parent().unwrap_or(Path::new("/"));
    let name = options
        .binary
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("otterflo-runner");
    let new = dir.join(format!(".{name}.new"));
    release::download(&client, asset, &new).await?;
    // A release's build is the runner alone, or a .tar.gz with the view's daemon beside it.
    let fuse = match unpack(&new, dir) {
        Ok(fuse) => fuse,
        Err(error) => {
            let _ = std::fs::remove_file(&new);
            return Err(error);
        }
    };
    if let Err(error) = says_version(&new, &release.version) {
        let _ = std::fs::remove_file(&new);
        if let Some(fuse) = &fuse {
            let _ = std::fs::remove_file(fuse);
        }
        return Err(error);
    }
    if let Err(error) = swap(&options.binary, &new) {
        let _ = std::fs::remove_file(&new);
        return Err(error);
    }
    if let Some(fuse) = fuse
        && let Err(error) = swap(&dir.join(FUSE_BINARY), &fuse)
    {
        let _ = std::fs::remove_file(&fuse);
        let _ = writeln!(
            out,
            "The workspace view's daemon wasn't updated ({error}); runs on this server copy their folders in until it is."
        );
    }
    let _ = writeln!(
        out,
        "Updated otterflo-runner from {VERSION} to {}.",
        release.version
    );
    if options.restart {
        restart(out);
    }
    Ok(Outcome::Updated {
        from: VERSION.into(),
        to: release.version,
    })
}

async fn wait_until_idle(options: &Options, out: &mut (dyn Write + Send)) -> bool {
    let deadline = tokio::time::Instant::now() + options.idle_wait;
    let mut said = false;
    loop {
        let runs = runs_on_record(&options.data_dir);
        if runs == 0 {
            return true;
        }
        if !said {
            let _ = writeln!(out, "Waiting for {runs} run(s) to end before updating…");
            said = true;
        }
        if tokio::time::Instant::now() + options.idle_every > deadline {
            let _ = writeln!(
                out,
                "Runs kept going, so the runner wasn't updated. The timer tries again tomorrow."
            );
            return false;
        }
        tokio::time::sleep(options.idle_every).await;
    }
}

/// The workspace view's daemon, shipped beside the runner (contracts/run-locations.md,
/// "Install").
pub const FUSE_BINARY: &str = "otterflo-fuse";

/// A release's build as downloaded at `file`: the runner itself, or a `.tar.gz` holding
/// `otterflo-runner` and `otterflo-fuse` and nothing else. For an archive, the runner takes
/// `file`'s place and the daemon goes beside it (`.otterflo-fuse.new` in `dir`), which is
/// returned. Nothing of an archive with other entries, links or folders is kept.
pub fn unpack(file: &Path, dir: &Path) -> Result<Option<PathBuf>, String> {
    let head = std::fs::read(file)
        .map(|bytes| bytes.into_iter().take(2).collect::<Vec<u8>>())
        .map_err(|e| format!("{} can't be read ({e}).", file.display()))?;
    if head != [0x1f, 0x8b] {
        return Ok(None);
    }
    let tar = |args: &[&str]| {
        std::process::Command::new("tar")
            .args(args)
            .output()
            .map_err(|e| format!("tar didn't run ({e})."))
    };
    let listed = tar(&["-tvzf", &file.to_string_lossy()])?;
    if !listed.status.success() {
        return Err("The release's archive can't be read. Nothing was installed.".into());
    }
    let mut names = Vec::new();
    for line in String::from_utf8_lossy(&listed.stdout).lines() {
        let name = line.split_whitespace().last().unwrap_or("");
        let name = name.strip_prefix("./").unwrap_or(name);
        if !line.starts_with('-') || !["otterflo-runner", FUSE_BINARY].contains(&name) {
            return Err(format!(
                "The release's archive holds {name:?}, not just otterflo-runner and otterflo-fuse. Nothing was installed."
            ));
        }
        names.push(name.to_string());
    }
    if !names.iter().any(|name| name == "otterflo-runner") {
        return Err("The release's archive has no otterflo-runner. Nothing was installed.".into());
    }
    let out = dir.join(".otterflo-release.new");
    let _ = std::fs::remove_dir_all(&out);
    std::fs::create_dir(&out).map_err(|e| format!("{} couldn't be made ({e}).", out.display()))?;
    let extracted = tar(&[
        "-xzf",
        &file.to_string_lossy(),
        "-C",
        &out.to_string_lossy(),
        "--no-same-owner",
        "--no-same-permissions",
    ])?;
    let done = (|| {
        if !extracted.status.success() {
            return Err(
                "The release's archive couldn't be unpacked. Nothing was installed.".to_string(),
            );
        }
        std::fs::rename(out.join("otterflo-runner"), file)
            .map_err(|e| format!("The runner couldn't be taken out of the archive ({e})."))?;
        if names.iter().any(|name| name == FUSE_BINARY) {
            let fuse = dir.join(format!(".{FUSE_BINARY}.new"));
            std::fs::rename(out.join(FUSE_BINARY), &fuse).map_err(|e| {
                format!("otterflo-fuse couldn't be taken out of the archive ({e}).")
            })?;
            return Ok(Some(fuse));
        }
        Ok(None)
    })();
    let _ = std::fs::remove_dir_all(&out);
    done
}

/// `ETXTBSY`: a file just written can't run yet while a process forked meanwhile still holds it.
const TEXT_FILE_BUSY: i32 = 26;

/// The new binary has to run here and name the release's version.
fn says_version(binary: &Path, version: &str) -> Result<(), String> {
    // Another thread may fork while the file was open for writing, and its child keeps the file
    // until it execs ("Text file busy"): a moment later it runs.
    let mut tries = 0u64;
    let output = loop {
        match std::process::Command::new(binary).arg("version").output() {
            Ok(output) => break output,
            Err(error) if error.raw_os_error() == Some(TEXT_FILE_BUSY) && tries < 5 => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_millis(50 * tries));
            }
            Err(error) => {
                return Err(format!(
                    "The downloaded runner doesn't run here ({error}). Nothing was installed."
                ));
            }
        }
    };
    let said = String::from_utf8_lossy(&output.stdout);
    if output.status.success() && said.split_whitespace().any(|word| word == version) {
        Ok(())
    } else {
        Err(format!(
            "The downloaded runner doesn't say it is {version} (it said {:?}). Nothing was installed.",
            said.trim()
        ))
    }
}

/// Puts `new` in place of `binary` in one rename, keeping the old one as `<binary>.previous`.
fn swap(binary: &Path, new: &Path) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(new, std::fs::Permissions::from_mode(0o755))
            .map_err(|error| format!("{} couldn't be made runnable ({error}).", new.display()))?;
    }
    let previous = binary.with_file_name(format!(
        "{}.previous",
        binary
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("otterflo-runner")
    ));
    let _ = std::fs::remove_file(&previous);
    if binary.exists() {
        std::fs::hard_link(binary, &previous)
            .or_else(|_| std::fs::copy(binary, &previous).map(|_| ()))
            .map_err(|error| format!("{} couldn't be kept ({error}).", previous.display()))?;
    }
    std::fs::rename(new, binary).map_err(|error| {
        format!(
            "{} couldn't be replaced ({error}). Run the update with sudo.",
            binary.display()
        )
    })
}

/// Restarts the service when it is running, as systemd would after a crash.
fn restart(out: &mut (dyn Write + Send)) {
    let active = std::process::Command::new("systemctl")
        .args(["is-active", "--quiet", layout::SERVICE])
        .status()
        .is_ok_and(|status| status.success());
    if !active {
        let _ = writeln!(out, "Restart the runner to use it.");
        return;
    }
    match std::process::Command::new("systemctl")
        .args(["restart", "--no-block", layout::SERVICE])
        .status()
    {
        Ok(status) if status.success() => {
            let _ = writeln!(out, "Restarting {}.", layout::SERVICE);
        }
        _ => {
            let _ = writeln!(
                out,
                "Restart it with `sudo systemctl restart {}`.",
                layout::SERVICE
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::release::tests::{public_key, sha256, sign};
    use super::super::testing::FakeApi;
    use super::*;

    /// A stand-in for a new runner: a script that says its version.
    fn new_runner(version: &str) -> Vec<u8> {
        format!("#!/bin/sh\n[ \"$1\" = version ] && echo \"otterflo-runner {version}\"\n")
            .into_bytes()
    }

    fn release(api: &FakeApi, version: &str, bytes: Vec<u8>, signed: bool) -> Release {
        let arch = release::this_arch().unwrap();
        let mut release = Release {
            version: version.into(),
            assets: vec![release::Asset {
                arch: arch.into(),
                url: api.serve_asset("otterflo-runner", bytes.clone()),
                sha256: sha256(&bytes),
            }],
            signature: None,
        };
        if signed {
            sign(&mut release);
        }
        release
    }

    fn publish(api: &FakeApi, release: &Release) {
        api.set_release(Some(serde_json::json!({
            "version": release.version,
            "assets": release.assets.iter().map(|a| serde_json::json!({ "arch": a.arch, "url": a.url, "sha256": a.sha256 })).collect::<Vec<_>>(),
            "signature": release.signature,
        })));
    }

    struct Installed {
        dir: PathBuf,
        options: Options,
    }

    fn installed(api: &FakeApi, name: &str) -> Installed {
        let dir =
            std::env::temp_dir().join(format!("otterflo-update-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("bin")).unwrap();
        std::fs::create_dir_all(dir.join("data")).unwrap();
        std::fs::write(dir.join("bin/otterflo-runner"), b"the old runner").unwrap();
        let options = Options {
            api: api.url.clone(),
            data_dir: dir.join("data"),
            binary: dir.join("bin/otterflo-runner"),
            check: false,
            when_idle: false,
            allow_unsigned: false,
            auto_update: true,
            idle_wait: Duration::from_millis(200),
            idle_every: Duration::from_millis(20),
            restart: false,
        };
        Installed { dir, options }
    }

    #[tokio::test]
    async fn swaps_in_a_newer_signed_release_and_keeps_the_old_binary() {
        let api = FakeApi::start().await;
        let at = installed(&api, "newer");
        publish(&api, &release(&api, "99.0.0", new_runner("99.0.0"), true));
        let mut out = Vec::new();
        let outcome = update(&at.options, &[public_key()], &mut out)
            .await
            .unwrap();
        assert_eq!(
            outcome,
            Outcome::Updated {
                from: VERSION.into(),
                to: "99.0.0".into()
            }
        );
        assert_eq!(
            std::fs::read(&at.options.binary).unwrap(),
            new_runner("99.0.0")
        );
        assert_eq!(
            std::fs::read(at.dir.join("bin/otterflo-runner.previous")).unwrap(),
            b"the old runner"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&at.options.binary)
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o755);
        }
        assert!(!at.dir.join("bin/.otterflo-runner.new").exists());
        assert!(
            String::from_utf8(out)
                .unwrap()
                .contains("Updated otterflo-runner from")
        );
        std::fs::remove_dir_all(&at.dir).unwrap();
    }

    #[tokio::test]
    async fn stays_on_the_latest_and_only_says_so_with_check() {
        let api = FakeApi::start().await;
        let mut at = installed(&api, "latest");
        publish(&api, &release(&api, VERSION, new_runner(VERSION), true));
        assert_eq!(
            update(&at.options, &[public_key()], &mut Vec::new()).await,
            Ok(Outcome::Latest)
        );
        publish(&api, &release(&api, "99.0.0", new_runner("99.0.0"), true));
        at.options.check = true;
        let mut out = Vec::new();
        assert_eq!(
            update(&at.options, &[public_key()], &mut out).await,
            Ok(Outcome::Available("99.0.0".into()))
        );
        assert!(
            String::from_utf8(out)
                .unwrap()
                .contains("otterflo-runner 99.0.0 is out")
        );
        assert_eq!(api.downloads(), 0);
        assert_eq!(
            std::fs::read(&at.options.binary).unwrap(),
            b"the old runner"
        );
        std::fs::remove_dir_all(&at.dir).unwrap();
    }

    #[tokio::test]
    async fn refuses_a_release_whose_signature_or_sha256_doesnt_match() {
        let api = FakeApi::start().await;
        let at = installed(&api, "refused");
        // Signed with the key, then the binary changed: the SHA-256 differs.
        let tampered = release(&api, "99.0.0", new_runner("99.0.0"), true);
        api.serve_asset("otterflo-runner", b"#!/bin/sh\necho owned\n".to_vec());
        publish(&api, &tampered);
        let error = update(&at.options, &[public_key()], &mut Vec::new())
            .await
            .unwrap_err();
        assert!(
            error.contains("SHA-256") && error.contains("Nothing was installed"),
            "{error}"
        );
        // A SHA-256 changed to match, without the key's signature.
        let mut resigned = release(&api, "99.0.0", b"#!/bin/sh\necho owned\n".to_vec(), false);
        resigned.signature = tampered.signature.clone();
        publish(&api, &resigned);
        let error = update(&at.options, &[public_key()], &mut Vec::new())
            .await
            .unwrap_err();
        assert!(
            error.contains("doesn't match Otterflo's release key"),
            "{error}"
        );
        // Not signed at all.
        publish(&api, &release(&api, "99.0.0", new_runner("99.0.0"), false));
        let error = update(&at.options, &[public_key()], &mut Vec::new())
            .await
            .unwrap_err();
        assert!(error.contains("isn't signed"), "{error}");
        assert_eq!(
            std::fs::read(&at.options.binary).unwrap(),
            b"the old runner"
        );
        assert!(!at.dir.join("bin/.otterflo-runner.new").exists());
        std::fs::remove_dir_all(&at.dir).unwrap();
    }

    #[tokio::test]
    async fn without_a_built_in_key_updates_only_when_told_to() {
        let api = FakeApi::start().await;
        let mut at = installed(&api, "unsigned");
        publish(&api, &release(&api, "99.0.0", new_runner("99.0.0"), false));
        let error = update(&at.options, &[], &mut Vec::new()).await.unwrap_err();
        assert!(error.contains("no release key built in"), "{error}");
        assert_eq!(api.downloads(), 0, "nothing downloaded before the check");
        at.options.allow_unsigned = true;
        let outcome = update(&at.options, &[], &mut Vec::new()).await.unwrap();
        assert!(matches!(outcome, Outcome::Updated { .. }), "{outcome:?}");
        std::fs::remove_dir_all(&at.dir).unwrap();
    }

    #[tokio::test]
    async fn refuses_a_binary_that_doesnt_say_the_releases_version() {
        let api = FakeApi::start().await;
        let at = installed(&api, "wrong");
        publish(&api, &release(&api, "99.0.0", new_runner("98.0.0"), true));
        let error = update(&at.options, &[public_key()], &mut Vec::new())
            .await
            .unwrap_err();
        assert!(error.contains("doesn't say it is 99.0.0"), "{error}");
        assert_eq!(
            std::fs::read(&at.options.binary).unwrap(),
            b"the old runner"
        );
        assert!(!at.dir.join("bin/.otterflo-runner.new").exists());
        std::fs::remove_dir_all(&at.dir).unwrap();
    }

    #[tokio::test]
    async fn the_timer_waits_for_runs_to_end_and_respects_auto_update_off() {
        let api = FakeApi::start().await;
        let mut at = installed(&api, "idle");
        publish(&api, &release(&api, "99.0.0", new_runner("99.0.0"), true));
        at.options.when_idle = true;
        std::fs::write(
            at.options.data_dir.join("runs.json"),
            br#"{"runs":[{"runId":"r1"}]}"#,
        )
        .unwrap();
        assert_eq!(runs_on_record(&at.options.data_dir), 1);
        let mut out = Vec::new();
        assert_eq!(
            update(&at.options, &[public_key()], &mut out).await,
            Ok(Outcome::Busy)
        );
        assert!(
            String::from_utf8(out)
                .unwrap()
                .contains("Waiting for 1 run(s) to end")
        );
        assert_eq!(
            std::fs::read(&at.options.binary).unwrap(),
            b"the old runner"
        );
        // The run ends while it waits.
        let data = at.options.data_dir.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(60)).await;
            std::fs::write(data.join("runs.json"), br#"{"runs":[]}"#).unwrap();
        });
        let outcome = update(&at.options, &[public_key()], &mut Vec::new())
            .await
            .unwrap();
        assert!(matches!(outcome, Outcome::Updated { .. }), "{outcome:?}");
        at.options.auto_update = false;
        assert_eq!(
            update(&at.options, &[public_key()], &mut Vec::new()).await,
            Ok(Outcome::Off)
        );
        std::fs::remove_dir_all(&at.dir).unwrap();
    }

    /// A release archive made with the system's tar, as the release build makes it.
    fn archive(dir: &Path, files: &[(&str, Vec<u8>)]) -> Vec<u8> {
        let src = dir.join("archive-src");
        let _ = std::fs::remove_dir_all(&src);
        std::fs::create_dir_all(&src).unwrap();
        for (name, bytes) in files {
            std::fs::write(src.join(name), bytes).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(src.join(name), std::fs::Permissions::from_mode(0o755))
                    .unwrap();
            }
        }
        let out = dir.join("release.tar.gz");
        let mut args = vec![
            "-czf".to_string(),
            out.to_string_lossy().into_owned(),
            "-C".into(),
            src.to_string_lossy().into_owned(),
        ];
        args.extend(files.iter().map(|(name, _)| name.to_string()));
        assert!(
            std::process::Command::new("tar")
                .args(&args)
                .status()
                .unwrap()
                .success()
        );
        let bytes = std::fs::read(&out).unwrap();
        std::fs::remove_dir_all(&src).unwrap();
        std::fs::remove_file(&out).unwrap();
        bytes
    }

    #[tokio::test]
    async fn a_release_archive_brings_the_views_daemon_beside_the_runner() {
        let api = FakeApi::start().await;
        let at = installed(&api, "archive");
        std::fs::write(at.dir.join("bin/otterflo-fuse"), b"the old daemon").unwrap();
        let bytes = archive(
            &at.dir,
            &[
                ("otterflo-runner", new_runner("99.0.0")),
                (
                    "otterflo-fuse",
                    b"#!/bin/sh\necho the new daemon\n".to_vec(),
                ),
            ],
        );
        publish(&api, &release(&api, "99.0.0", bytes, true));
        let outcome = update(&at.options, &[public_key()], &mut Vec::new())
            .await
            .unwrap();
        assert!(matches!(outcome, Outcome::Updated { .. }), "{outcome:?}");
        assert_eq!(
            std::fs::read(&at.options.binary).unwrap(),
            new_runner("99.0.0")
        );
        assert_eq!(
            std::fs::read(at.dir.join("bin/otterflo-fuse")).unwrap(),
            b"#!/bin/sh\necho the new daemon\n"
        );
        assert_eq!(
            std::fs::read(at.dir.join("bin/otterflo-fuse.previous")).unwrap(),
            b"the old daemon"
        );
        // An archive with anything else in it installs nothing.
        let at = installed(&api, "archive-bad");
        let bytes = archive(
            &at.dir,
            &[
                ("otterflo-runner", new_runner("99.0.0")),
                ("install.sh", b"echo owned".to_vec()),
            ],
        );
        publish(&api, &release(&api, "99.0.0", bytes, true));
        let error = update(&at.options, &[public_key()], &mut Vec::new())
            .await
            .unwrap_err();
        assert!(
            error.contains("not just otterflo-runner and otterflo-fuse"),
            "{error}"
        );
        assert_eq!(
            std::fs::read(&at.options.binary).unwrap(),
            b"the old runner"
        );
        assert!(!at.dir.join("bin/install.sh").exists());
        std::fs::remove_dir_all(&at.dir).unwrap();
    }

    #[test]
    fn reads_its_options() {
        let settings = Settings::from_vars(std::collections::HashMap::from([
            (
                "OTTERFLO_API_URL".into(),
                "https://api.otterflo.example".into(),
            ),
            ("RUNNER_AUTO_UPDATE".into(), "off".into()),
        ]));
        let options = Options::parse(&["--when-idle".into()], &settings)
            .unwrap()
            .unwrap();
        assert!(options.when_idle && !options.auto_update && !options.check);
        assert!(Options::parse(&["--now".into()], &settings).is_err());
        let error = Options::parse(&[], &Settings::from_vars(Default::default())).unwrap_err();
        assert!(error.contains("doesn't know its Otterflo API"), "{error}");
    }
}
