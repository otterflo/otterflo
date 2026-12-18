//! Files the app and the drive extension share in the App Group container. The extension's side
//! is `apps/desktop/macos/OtterfloDriveKit/Sources/OtterfloDriveKit/SharedFiles.swift` and
//! `PinStore.swift`; field names and layouts must agree:
//!
//! ```text
//! ~/Library/Group Containers/<team>.com.otterflo.desktop/Drives/
//!   drives.json                every drive on this Mac (only the app writes it)
//!   paused                     present while syncing is paused
//!   <domain id>/pins.json      items kept on this Mac (both sides, under pins.lock)
//!   <domain id>/pins.lock      flock(2) around every read-modify-write of pins.json
//!   <domain id>/status.json    the drive's sync state (only the extension writes it)
//!   <domain id>/engine/        the sync engine's state and chunk cache
//! ```

use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// One drive, as the extension reads it to start (`DriveRecord` in Swift).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveRecord {
    pub domain_id: String,
    pub user_id: String,
    pub email: String,
    pub workspace_id: String,
    pub workspace_name: String,
    pub workspace_slug: String,
    pub display_name: String,
    /// The product API, for storage tokens.
    pub api_url: String,
    /// The web app, for "Copy Otterflo link".
    pub web_url: String,
    /// The Mac's name: device labels and conflict copies.
    pub device: String,
    /// `dev` for the dev engine (Debug builds of the extension only). None: the sync engine.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engine: Option<String>,
    /// The drive's `~/Otterflo` link, so a rename can move it. The app's own; the extension
    /// ignores it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link: Option<PathBuf>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DrivesFile {
    pub version: u32,
    pub drives: Vec<DriveRecord>,
}

impl Default for DrivesFile {
    fn default() -> Self {
        Self { version: 1, drives: Vec::new() }
    }
}

/// A conflict the engine kept both versions of, paths relative to the drive's folder.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusConflict {
    pub path: String,
    pub copy: String,
    #[serde(default)]
    pub at: Option<String>,
}

/// `status.json` (`DriveStatusFile` in Swift).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusFile {
    /// `upToDate`, `syncing`, `offline`, `signedOut` or `error`.
    pub state: String,
    pub pending: u32,
    pub conflicts: u32,
    #[serde(default)]
    pub conflict_list: Vec<StatusConflict>,
    #[serde(default)]
    pub message: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct Pins {
    version: u32,
    kept: Vec<String>,
}

/// The App Group container.
#[derive(Debug, Clone)]
pub struct SharedContainer {
    pub app_group: String,
    pub root: PathBuf,
}

impl SharedContainer {
    /// `~/Library/Group Containers/<app group>`.
    pub fn new(home: &Path, app_group: &str) -> Self {
        Self { app_group: app_group.to_string(), root: home.join("Library/Group Containers").join(app_group) }
    }

    pub fn drives_dir(&self) -> PathBuf {
        self.root.join("Drives")
    }

    pub fn domain_dir(&self, domain_id: &str) -> PathBuf {
        self.drives_dir().join(domain_id)
    }

    pub fn read_drives(&self) -> anyhow::Result<DrivesFile> {
        match fs::read(self.drives_dir().join("drives.json")) {
            Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(DrivesFile::default()),
            Err(error) => Err(error.into()),
        }
    }

    pub fn write_drives(&self, file: &DrivesFile) -> anyhow::Result<()> {
        write_atomic(&self.drives_dir().join("drives.json"), &serde_json::to_vec_pretty(file)?)
    }

    pub fn read_status(&self, domain_id: &str) -> Option<StatusFile> {
        let bytes = fs::read(self.domain_dir(domain_id).join("status.json")).ok()?;
        serde_json::from_slice(&bytes).ok()
    }

    /// The items kept on this Mac (File Provider identifiers).
    pub fn kept(&self, domain_id: &str) -> anyhow::Result<Vec<String>> {
        self.with_pins(domain_id, |kept| Ok((kept.clone(), false)))
    }

    /// Keeps or lets go of one item. True when that changed anything.
    pub fn set_kept(&self, domain_id: &str, item: &str, on: bool) -> anyhow::Result<bool> {
        self.with_pins(domain_id, |kept| {
            let has = kept.iter().any(|id| id == item);
            if has == on {
                return Ok((false, false));
            }
            if on {
                kept.push(item.to_string());
            } else {
                kept.retain(|id| id != item);
            }
            Ok((true, true))
        })
    }

    /// Runs `body` on the kept ids under the lock; writes them back when it says so.
    fn with_pins<T>(&self, domain_id: &str, body: impl FnOnce(&mut Vec<String>) -> anyhow::Result<(T, bool)>) -> anyhow::Result<T> {
        let dir = self.domain_dir(domain_id);
        fs::create_dir_all(&dir)?;
        let lock = OpenOptions::new().read(true).write(true).create(true).truncate(false).open(dir.join("pins.lock"))?;
        lock.lock()?;
        let file = dir.join("pins.json");
        let mut kept = match fs::read(&file) {
            Ok(bytes) if !bytes.is_empty() => serde_json::from_slice::<Pins>(&bytes)?.kept,
            Ok(_) => Vec::new(),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(error) => return Err(error.into()),
        };
        let (result, changed) = body(&mut kept)?;
        if changed {
            kept.sort();
            kept.dedup();
            write_atomic(&file, &serde_json::to_vec(&Pins { version: 1, kept })?)?;
        }
        lock.unlock()?;
        Ok(result)
    }

    pub fn is_paused(&self) -> bool {
        self.drives_dir().join("paused").exists()
    }

    pub fn set_paused(&self, on: bool) -> anyhow::Result<()> {
        let flag = self.drives_dir().join("paused");
        if on {
            write_atomic(&flag, b"")
        } else {
            match fs::remove_file(flag) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.into()),
                _ => Ok(()),
            }
        }
    }

    /// Removes a drive's pins, status and engine state, after its domain is gone.
    pub fn forget(&self, domain_id: &str) -> anyhow::Result<()> {
        let dir = self.domain_dir(domain_id);
        anyhow::ensure!(!domain_id.is_empty() && !domain_id.contains('/') && domain_id != ".." && domain_id != ".", "bad domain id");
        // The generated files for agents are locked (`chflags uchg`): they go first.
        if let Err(error) = crate::agent_files::generated::remove_all(&dir.join("generated")) {
            tracing::warn!("drive {domain_id}: {error}");
        }
        match fs::remove_dir_all(dir) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.into()),
            _ => Ok(()),
        }
    }
}

/// Writes through a temporary file and a rename, so a reader never sees half a file.
fn write_atomic(path: &Path, bytes: &[u8]) -> anyhow::Result<()> {
    let dir = path.parent().ok_or_else(|| anyhow::anyhow!("no parent folder"))?;
    fs::create_dir_all(dir)?;
    let temp = dir.join(format!(".{}.{}.tmp", path.file_name().and_then(|n| n.to_str()).unwrap_or("file"), std::process::id()));
    let mut file = File::create(&temp)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    fs::rename(&temp, path)?;
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    /// The same document as the extension's test (`SharedFilesTests.swift`).
    const DRIVES_JSON: &str = r#"{
      "drives": [
        {
          "apiUrl": "https://api.otterflo.com",
          "device": "Alex’s Mac",
          "displayName": "Alex’s sandbox · alex@acme.example",
          "domainId": "u7Qm2Kx9.0b6f6c1e-2f43-4c55-8d7e-5d1d0c2b9a10",
          "email": "alex@acme.example",
          "userId": "u7Qm2Kx9",
          "webUrl": "https://app.otterflo.com",
          "workspaceId": "0b6f6c1e-2f43-4c55-8d7e-5d1d0c2b9a10",
          "workspaceName": "Alex’s sandbox",
          "workspaceSlug": "alexs-sandbox"
        }
      ],
      "version": 1
    }"#;

    fn container() -> (tempfile::TempDir, SharedContainer) {
        let home = tempfile::tempdir().unwrap();
        let container = SharedContainer::new(home.path(), "TEAM123456.com.otterflo.desktop");
        (home, container)
    }

    #[test]
    fn drives_round_trip_in_the_extensions_format() {
        let (_home, container) = container();
        assert_eq!(container.read_drives().unwrap(), DrivesFile::default());
        let file: DrivesFile = serde_json::from_str(DRIVES_JSON).unwrap();
        assert_eq!(file.drives[0].display_name, "Alex’s sandbox · alex@acme.example");
        container.write_drives(&file).unwrap();
        assert_eq!(container.read_drives().unwrap(), file);
        let written = std::fs::read_to_string(container.drives_dir().join("drives.json")).unwrap();
        assert!(written.contains("\"workspaceSlug\": \"alexs-sandbox\""));
        assert!(!written.contains("\"engine\""), "no engine means the sync engine");
        assert!(container.root.ends_with("Library/Group Containers/TEAM123456.com.otterflo.desktop"));
    }

    #[test]
    fn forgetting_a_drive_removes_its_locked_files_for_agents() {
        use crate::agent_files::generated::{Kind, Planned, apply};
        let (_home, container) = container();
        let generated = container.domain_dir("u.w").join("generated");
        apply(&generated, &[Planned { path: ".codex/config.toml".into(), content: "x".into(), kind: Kind::Pointer, hidden: false }]).unwrap();
        assert!(crate::agent_files::lock::is_locked(&generated.join(".codex/config.toml")));
        container.forget("u.w").unwrap();
        assert!(!container.domain_dir("u.w").exists());
    }

    #[test]
    fn pins_use_the_extensions_format() {
        let (_home, container) = container();
        assert!(container.kept("u.w").unwrap().is_empty());
        assert!(container.set_kept("u.w", "n2", true).unwrap());
        assert!(container.set_kept("u.w", "NSFileProviderRootContainerItemIdentifier", true).unwrap());
        assert!(!container.set_kept("u.w", "n2", true).unwrap(), "already kept");
        assert_eq!(
            std::fs::read_to_string(container.domain_dir("u.w").join("pins.json")).unwrap(),
            r#"{"version":1,"kept":["NSFileProviderRootContainerItemIdentifier","n2"]}"#
        );
        assert!(container.set_kept("u.w", "n2", false).unwrap());
        assert_eq!(container.kept("u.w").unwrap(), ["NSFileProviderRootContainerItemIdentifier"]);
        // What PinStore.swift writes (sorted keys).
        std::fs::write(container.domain_dir("u.w").join("pins.json"), r#"{"kept":["a","b"],"version":1}"#).unwrap();
        assert_eq!(container.kept("u.w").unwrap(), ["a", "b"]);
    }

    #[test]
    fn many_writers_keep_every_pin() {
        let (_home, container) = container();
        std::thread::scope(|scope| {
            for i in 0..20 {
                let container = container.clone();
                scope.spawn(move || container.set_kept("u.w", &format!("n{i}"), true).unwrap());
            }
        });
        assert_eq!(container.kept("u.w").unwrap().len(), 20);
    }

    #[test]
    fn reads_the_extensions_status() {
        let (_home, container) = container();
        assert!(container.read_status("u.w").is_none());
        std::fs::create_dir_all(container.domain_dir("u.w")).unwrap();
        std::fs::write(
            container.domain_dir("u.w").join("status.json"),
            r#"{"conflictList":[{"at":"2026-11-25T09:38:00Z","copy":"Sales/pricing-faq (Alex’s Mac).md","path":"Sales/pricing-faq.md"}],"conflicts":1,"pending":2,"state":"syncing","updatedAt":"2026-11-25T09:46:40Z"}"#,
        )
        .unwrap();
        let status = container.read_status("u.w").unwrap();
        assert_eq!(status.state, "syncing");
        assert_eq!(status.pending, 2);
        assert_eq!(status.conflict_list[0].copy, "Sales/pricing-faq (Alex’s Mac).md");
    }

    #[test]
    fn pausing_and_forgetting() {
        let (_home, container) = container();
        assert!(!container.is_paused());
        container.set_paused(true).unwrap();
        assert!(container.is_paused());
        container.set_paused(false).unwrap();
        container.set_paused(false).unwrap();
        assert!(!container.is_paused());
        container.set_kept("u.w", "n1", true).unwrap();
        container.forget("u.w").unwrap();
        assert!(!container.domain_dir("u.w").exists());
        assert!(container.forget("..").is_err());
    }
}
