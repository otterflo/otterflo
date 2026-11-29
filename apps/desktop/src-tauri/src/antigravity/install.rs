//! Install: Google's official `agy`, pinned, in the app's own folder (contracts/desktop.md,
//! "Antigravity", Installing it).
//!
//! - **What.** The archive Google's own updater manifest names for this Mac
//!   (`storage.googleapis.com/antigravity-public/antigravity-cli/<version>-<build>/darwin-arm/
//!   cli_mac_arm64.tar.gz`, or `darwin-x64`), at the version `pin.json` names: one file,
//!   `antigravity`, kept as `agy`.
//! - **Pinned how.** `pin.json` is Google's manifest for that version (`version`, `url`, `sha512`),
//!   with the archive's size and SHA-256 (Homebrew's cask) beside it, built into the app. Google's
//!   live manifest names only the newest release, so the app never reads it: updates come only
//!   when Otterflo changes the pin, at least 7 days after Google's release (the repository's
//!   package age). `agy`'s own updater is off (`AGY_CLI_DISABLE_AUTO_UPDATE`), and the copy is
//!   read-only.
//! - **Checked.** Size, SHA-512 and SHA-256 while it downloads; the archive must hold exactly one
//!   regular file, `antigravity`; then `agy acp`'s `initialize` must say the pinned version. Made
//!   in `<version>.installing` and put in place only once it works, so a failed install leaves the
//!   old copy as it was.
//! - **Where.** `~/Library/Application Support/com.otterflo.desktop/antigravity/versions/<version>/agy`.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Deserialize;
use sha2::Digest;
use tokio::io::AsyncWriteExt;

use super::auth::{Agy, Launch};

const PIN: &str = include_str!("pin.json");
const STAMP: &str = ".otterflo-installed";
const BIN: &str = "agy";
const ENTRY: &str = "antigravity";
const DOWNLOAD_WAIT: Duration = Duration::from_secs(45 * 60);

/// The pin: Google's manifest for one version, for each Mac.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub struct Pin {
    pub version: String,
    /// The day Google released it (the changelog's date).
    pub released: String,
    pub targets: std::collections::BTreeMap<String, Target>,
}

/// One Mac's archive.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub struct Target {
    pub url: String,
    /// Lowercase hex, as Google's manifest has it.
    pub sha512: String,
    pub sha256: String,
    pub size: u64,
}

impl Pin {
    /// This app's pin.
    pub fn app() -> Self {
        serde_json::from_str(PIN).expect("src/antigravity/pin.json")
    }

    /// The archive for this Mac: `darwin_arm64` or `darwin_amd64`, Google's names.
    pub fn target(&self) -> Option<&Target> {
        let name = match std::env::consts::ARCH {
            "aarch64" => "darwin_arm64",
            "x86_64" => "darwin_amd64",
            _ => return None,
        };
        self.targets.get(name)
    }

    fn stamp(&self, target: &Target) -> String {
        format!("{} {}\n", self.version, target.sha512)
    }
}

/// The app's versions of `agy`.
pub fn versions(data_dir: &Path) -> PathBuf {
    data_dir.join(super::FOLDER).join("versions")
}

/// The pinned `agy`, when Install put it there and it is this pin's.
pub fn installed(data_dir: &Path, pin: &Pin) -> Option<PathBuf> {
    let target = pin.target()?;
    let dir = versions(data_dir).join(&pin.version);
    let bin = dir.join(BIN);
    let stamped = std::fs::read_to_string(dir.join(STAMP)).ok()? == pin.stamp(target);
    (stamped && crate::claude_code::adapter_install::which_in(&dir.display().to_string(), BIN).is_some()).then_some(bin)
}

/// The folder holds another version, which isn't used: Install updates it.
pub fn outdated(data_dir: &Path, pin: &Pin) -> bool {
    installed(data_dir, pin).is_none()
        && std::fs::read_dir(versions(data_dir)).is_ok_and(|entries| entries.flatten().any(|entry| entry.path().join(STAMP).is_file()))
}

/// Why Install didn't work: `install_failed`, with the reason.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstallError {
    pub code: &'static str,
    pub message: String,
}

fn failed(why: impl AsRef<str>) -> InstallError {
    InstallError { code: "install_failed", message: format!("Antigravity couldn't be installed: {}", why.as_ref()) }
}

/// Makes a folder writable again, so it can be removed (Install leaves its copies read-only).
fn remove(dir: &Path) {
    use std::os::unix::fs::PermissionsExt;
    if let Ok(entries) = std::fs::read_dir(dir) {
        let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
        for entry in entries.flatten() {
            let _ = std::fs::set_permissions(entry.path(), std::fs::Permissions::from_mode(0o700));
        }
    }
    let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
    let _ = std::fs::remove_dir_all(dir);
}

async fn tar(args: &[&str], archive: &Path) -> Result<std::process::Output, InstallError> {
    tokio::process::Command::new("/usr/bin/tar")
        .args(args)
        .arg(archive)
        .stdin(std::process::Stdio::null())
        .output()
        .await
        .map_err(|error| failed(format!("tar didn't run ({error})")))
}

/// Downloads `target` into `file`, checking its size and both hashes. `progress` hears 0 to 100.
async fn download(target: &Target, file: &Path, progress: &(dyn Fn(u8) + Send + Sync)) -> Result<(), InstallError> {
    let client = reqwest::Client::builder().timeout(DOWNLOAD_WAIT).build().map_err(|error| failed(error.to_string()))?;
    let mut response = client.get(&target.url).send().await.and_then(|r| r.error_for_status()).map_err(|error| failed(format!("the download from Google failed ({error})")))?;
    let mut out = tokio::fs::File::create(file).await.map_err(|error| failed(error.to_string()))?;
    let (mut sha512, mut sha256, mut size) = (sha2::Sha512::new(), sha2::Sha256::new(), 0u64);
    let mut said = 0u8;
    progress(0);
    while let Some(chunk) = response.chunk().await.map_err(|error| failed(format!("the download from Google stopped ({error})")))? {
        size += chunk.len() as u64;
        if size > target.size {
            return Err(failed("the download from Google failed its size or checksum check. Nothing was installed."));
        }
        sha512.update(&chunk);
        sha256.update(&chunk);
        out.write_all(&chunk).await.map_err(|error| failed(error.to_string()))?;
        let now = (size * 100 / target.size.max(1)).min(100) as u8;
        if now != said {
            said = now;
            progress(now);
        }
    }
    out.flush().await.map_err(|error| failed(error.to_string()))?;
    let hex = |bytes: &[u8]| bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
    if size != target.size || hex(&sha512.finalize()) != target.sha512.to_lowercase() || hex(&sha256.finalize()) != target.sha256.to_lowercase() {
        return Err(failed("the download from Google failed its size or checksum check. Nothing was installed."));
    }
    Ok(())
}

/// Installs the pinned `agy` into the app's folder and checks it. Returns its path.
pub async fn install(data_dir: &Path, pin: &Pin, target: &Target, base: &Path, path_var: Option<&str>, progress: &(dyn Fn(u8) + Send + Sync)) -> Result<PathBuf, InstallError> {
    use std::os::unix::fs::PermissionsExt;
    let versions = versions(data_dir);
    let staging = versions.join(format!("{}.installing", pin.version));
    remove(&staging);
    std::fs::create_dir_all(&staging).map_err(|error| failed(error.to_string()))?;
    let result = async {
        let archive = staging.join("archive.tar.gz");
        download(target, &archive, progress).await?;
        // Exactly one regular file, `antigravity`: no links, no folders, nothing else.
        let listed = tar(&["-tvzf"], &archive).await?;
        let lines: Vec<String> = String::from_utf8_lossy(&listed.stdout).lines().map(str::to_string).filter(|line| !line.trim().is_empty()).collect();
        let names = tar(&["-tzf"], &archive).await?;
        if !listed.status.success() || lines.len() != 1 || !lines[0].starts_with('-') || String::from_utf8_lossy(&names.stdout).trim() != ENTRY {
            return Err(failed("Google's archive isn't the one file Otterflo expects. Nothing was installed."));
        }
        let extracted = tokio::process::Command::new("/usr/bin/tar")
            .arg("-xzf")
            .arg(&archive)
            .arg("-C")
            .arg(&staging)
            .arg(ENTRY)
            .output()
            .await
            .map_err(|error| failed(format!("tar didn't run ({error})")))?;
        let entry = staging.join(ENTRY);
        if !extracted.status.success() || !std::fs::symlink_metadata(&entry).is_ok_and(|meta| meta.is_file()) {
            return Err(failed("Google's archive couldn't be unpacked."));
        }
        let _ = std::fs::remove_file(&archive);
        let bin = staging.join(BIN);
        std::fs::rename(&entry, &bin).map_err(|error| failed(error.to_string()))?;
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).map_err(|error| failed(error.to_string()))?;
        check(&bin, &pin.version, &staging, base, path_var).await?;
        std::fs::write(staging.join(STAMP), pin.stamp(target)).map_err(|error| failed(error.to_string()))?;
        Ok(())
    }
    .await;
    if let Err(error) = result {
        remove(&staging);
        return Err(error);
    }
    let dir = versions.join(&pin.version);
    remove(&dir);
    std::fs::rename(&staging, &dir).map_err(|error| failed(error.to_string()))?;
    // Read-only, so nothing (`agy`'s own updater included) replaces it in place.
    let _ = std::fs::set_permissions(dir.join(BIN), std::fs::Permissions::from_mode(0o555));
    let _ = std::fs::set_permissions(dir.join(STAMP), std::fs::Permissions::from_mode(0o444));
    let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o555));
    // Other versions go.
    if let Ok(entries) = std::fs::read_dir(&versions) {
        for entry in entries.flatten().filter(|entry| entry.file_name().to_string_lossy() != pin.version) {
            remove(&entry.path());
        }
    }
    Ok(dir.join(BIN))
}

/// `agy acp`'s `initialize`, in a throwaway profile: it must say the pinned version.
async fn check(bin: &Path, version: &str, staging: &Path, base: &Path, path_var: Option<&str>) -> Result<(), InstallError> {
    let launch = Launch { agy: bin.to_path_buf(), profile: super::Profile { dir: staging.join("check") }, base: base.to_path_buf(), path_var: path_var.map(str::to_string) };
    let agy = Agy::start(&launch).map_err(|error| failed(error.message))?;
    let init = agy.initialize().await;
    agy.end().await;
    remove(&staging.join("check"));
    let init = init.map_err(|error| failed(format!("agy didn't answer ({})", error.message)))?;
    let said = super::auth::version_of(&init);
    let protocol = init.get("protocolVersion").and_then(serde_json::Value::as_u64);
    if said.as_deref().and_then(super::parse_version) != super::parse_version(version) || !matches!(protocol, Some(1 | 2)) {
        return Err(failed(format!("agy says it is {}, not {version}. Nothing was installed.", said.unwrap_or_else(|| "another version".into()))));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    use super::*;

    #[test]
    fn pins_a_release_at_least_seven_days_old_and_at_least_1_5_12() {
        let pin = Pin::app();
        assert!(super::super::parse_version(&pin.version).unwrap() >= [1, 5, 12]);
        assert!(pin.released.as_str() <= "2026-11-21", "{}", pin.released);
        for (name, folder, file) in [("darwin_arm64", "darwin-arm", "cli_mac_arm64"), ("darwin_amd64", "darwin-x64", "cli_mac_x64")] {
            let target = &pin.targets[name];
            let prefix = format!("https://storage.googleapis.com/antigravity-public/antigravity-cli/{}-", pin.version);
            let rest = target.url.strip_prefix(&prefix).unwrap();
            let (build, path) = rest.split_once('/').unwrap();
            assert!(build.chars().all(|c| c.is_ascii_digit()), "{}", target.url);
            assert_eq!(path, format!("{folder}/{file}.tar.gz"));
            assert_eq!((target.sha512.len(), target.sha256.len()), (128, 64));
            assert!(target.size > 50_000_000);
        }
        assert!(pin.target().is_some());
    }

    /// Serves `body` once per connection at any path, as a plain HTTP server would.
    async fn serve(body: Vec<u8>) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let body = body.clone();
                tokio::spawn(async move {
                    let mut request = vec![0u8; 4096];
                    let _ = socket.read(&mut request).await;
                    let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                    let _ = socket.write_all(head.as_bytes()).await;
                    let _ = socket.write_all(&body).await;
                });
            }
        });
        format!("http://{address}/antigravity-public/cli_mac_arm64.tar.gz")
    }

    /// A stand-in release: an archive holding `files` (a fake `antigravity` answering as `version`).
    fn archive(dir: &Path, version: &str, extra: bool) -> Vec<u8> {
        let src = dir.join(format!("src-{version}-{extra}"));
        std::fs::create_dir_all(&src).unwrap();
        let agy = super::super::auth::tests::fake_agy(&src, version);
        std::fs::rename(&agy, src.join(ENTRY)).unwrap();
        let mut names = vec![ENTRY.to_string()];
        if extra {
            std::fs::write(src.join("README"), "hi").unwrap();
            names.push("README".into());
        }
        let out = dir.join(format!("{version}-{extra}.tar.gz"));
        assert!(std::process::Command::new("/usr/bin/tar").arg("-czf").arg(&out).arg("-C").arg(&src).args(&names).status().unwrap().success());
        std::fs::read(out).unwrap()
    }

    fn target_of(url: String, body: &[u8]) -> Target {
        let hex = |bytes: &[u8]| bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
        Target { url, sha512: hex(&sha2::Sha512::digest(body)), sha256: hex(&sha2::Sha256::digest(body)), size: body.len() as u64 }
    }

    fn pin_of(version: &str, target: &Target) -> Pin {
        let mut targets = std::collections::BTreeMap::new();
        targets.insert("darwin_arm64".to_string(), target.clone());
        targets.insert("darwin_amd64".to_string(), target.clone());
        Pin { version: version.into(), released: "2026-11-21".into(), targets }
    }

    #[tokio::test]
    async fn installs_the_pinned_agy_checked_and_read_only_and_replaces_an_older_one() {
        let dir = tempfile::tempdir().unwrap();
        let (data, base) = (dir.path().join("data"), dir.path().join("tmp/otterflo-agy"));
        let seen = Arc::new(Mutex::new(Vec::new()));
        let noted = seen.clone();
        let progress = move |percent: u8| noted.lock().unwrap().push(percent);
        for version in ["1.5.12", "1.5.14"] {
            let body = archive(dir.path(), version, false);
            let target = target_of(serve(body.clone()).await, &body);
            let pin = pin_of(version, &target);
            let bin = install(&data, &pin, &target, &base, Some("/usr/bin:/bin"), &progress).await.unwrap();
            assert_eq!(installed(&data, &pin).as_deref(), Some(bin.as_path()));
            assert!(!outdated(&data, &pin));
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&bin).unwrap().permissions().mode() & 0o777, 0o555);
        }
        let left: Vec<String> = std::fs::read_dir(versions(&data)).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(left, vec!["1.5.14"]);
        let heard = seen.lock().unwrap().clone();
        assert_eq!((heard.first(), heard.last()), (Some(&0), Some(&100)));
        // An app with a newer pin sees the old copy as one to update.
        let newer = pin_of("1.5.15", &Pin::app().targets["darwin_arm64"]);
        assert!(installed(&data, &newer).is_none() && outdated(&data, &newer));
    }

    #[tokio::test]
    async fn refuses_a_download_that_isnt_what_the_pin_says_and_keeps_the_old_copy() {
        let dir = tempfile::tempdir().unwrap();
        let (data, base) = (dir.path().join("data"), dir.path().join("tmp/otterflo-agy"));
        let good = archive(dir.path(), "1.5.14", false);
        let target = target_of(serve(good.clone()).await, &good);
        let pin = pin_of("1.5.14", &target);
        let bin = install(&data, &pin, &target, &base, None, &|_| {}).await.unwrap();
        // Another archive under the same pin: its hash isn't the pinned one.
        let other = archive(dir.path(), "1.5.14", true);
        let wrong = Target { url: serve(other.clone()).await, ..target.clone() };
        let refused = install(&data, &pin, &wrong, &base, None, &|_| {}).await.unwrap_err();
        assert_eq!(refused.code, "install_failed");
        assert!(refused.message.contains("size or checksum"), "{}", refused.message);
        assert_eq!(installed(&data, &pin), Some(bin));
        // Its hash pinned, but two files in it.
        let two = target_of(serve(other.clone()).await, &other);
        let message = install(&data, &pin_of("1.5.14", &two), &two, &base, None, &|_| {}).await.unwrap_err().message;
        assert!(message.contains("isn't the one file"), "{message}");
        // The right layout, but agy says another version.
        let body = archive(dir.path(), "1.5.9", false);
        let liar = target_of(serve(body.clone()).await, &body);
        let message = install(&data, &pin_of("1.5.14", &liar), &liar, &base, None, &|_| {}).await.unwrap_err().message;
        assert!(message.contains("agy says it is 1.5.9, not 1.5.14"), "{message}");
        assert!(!versions(&data).join("1.5.14.installing").exists());
    }
}
