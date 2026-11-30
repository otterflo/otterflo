//! What the app needs from the drives (contracts/desktop.md, "Drives"): File Provider domains,
//! one per account and workspace, their folders, "Keep on this Mac", and their sync state.
//!
//! The domains themselves are registered by `src/drives/` (the File Provider side). Until that
//! module is wired in, `StubDrives` stands in: it keeps the same state in a file and makes each
//! drive's folder as a plain folder under `~/Otterflo`, so everything above it (the bridge,
//! the pages, Claude Code) works end to end. Wiring the real module means implementing
//! `DriveHost` for it and passing it to `AppState::new` (src/lib.rs).

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};

use crate::accounts::store::Account;

/// A drive to register: one account's workspace.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DomainSpec {
    /// `<userId>.<workspaceId>`: the domain's identifier.
    pub id: String,
    pub user_id: String,
    pub workspace_id: String,
    /// The name in Finder (`display_names`).
    pub display_name: String,
}

/// A registered drive, as it is on this Mac.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DomainState {
    pub id: String,
    /// `~/Otterflo/<Workspace>`: the folder the app shows and opens.
    pub path: PathBuf,
    /// The whole drive is kept on this Mac.
    #[serde(default)]
    pub keep_on_this_mac: bool,
    /// Folders inside it kept on this Mac.
    #[serde(default)]
    pub kept: Vec<PathBuf>,
    /// Bytes downloaded on this Mac, when known.
    #[serde(default)]
    pub on_this_mac: Option<u64>,
    /// Bytes in the whole drive, downloaded or not, when known.
    #[serde(default)]
    pub total: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SyncState {
    Synced,
    Syncing,
    Paused,
    Offline,
    Error,
}

/// A file changed both here and in Otterflo (D15). The engine kept Otterflo's version as the
/// file and saved this Mac's beside it as `<name> (<device>).<ext>`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    /// The file, as it is in Otterflo.
    pub path: PathBuf,
    /// This Mac's version, saved beside it.
    pub copy: PathBuf,
    /// When it happened, RFC 3339.
    pub at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DomainSync {
    pub id: String,
    pub state: SyncState,
    /// Changes waiting to upload or download.
    pub pending: u32,
    pub conflicts: Vec<Conflict>,
}

#[async_trait::async_trait]
pub trait DriveHost: Send + Sync {
    /// Every drive registered on this Mac.
    async fn domains(&self) -> anyhow::Result<Vec<DomainState>>;
    /// Registers a drive, or renames one already registered. Idempotent.
    async fn add_domain(&self, spec: &DomainSpec) -> anyhow::Result<DomainState>;
    /// Removes a drive and its downloaded files. Nothing on the server changes.
    async fn remove_domain(&self, id: &str) -> anyhow::Result<()>;
    /// Pins (or unpins) a drive's folder or a folder inside it.
    async fn keep_on_this_mac(&self, path: &Path, on: bool) -> anyhow::Result<()>;
    async fn reveal_in_finder(&self, path: &Path) -> anyhow::Result<()>;
    async fn sync_status(&self) -> anyhow::Result<Vec<DomainSync>>;
    async fn pause_sync(&self, on: bool) -> anyhow::Result<()>;
    /// Where a drive's item (a node id) is on this Mac, for Finder's "Open in Claude Code". None
    /// when it can't be told; the caller then uses the drive's folder.
    async fn item_path(&self, _domain_id: &str, _node_id: &str) -> anyhow::Result<Option<PathBuf>> {
        Ok(None)
    }
    /// Asks a drive's extension to list its items again: its generated files or repo folders
    /// changed (contracts/agents-anywhere.md, "Locking and restoring").
    async fn signal_working_set(&self, _domain_id: &str) -> anyhow::Result<()> {
        Ok(())
    }
}

/// The domain identifier of an account's workspace.
pub fn domain_id(user_id: &str, workspace_id: &str) -> String {
    format!("{user_id}.{workspace_id}")
}

/// Each workspace's name in Finder: its own, with the account's email added when another
/// signed-in account has a workspace of the same name ("Alex's sandbox · alex@acme.example").
pub fn display_names(accounts: &[Account]) -> HashMap<String, String> {
    let mut owners: HashMap<String, Vec<&str>> = HashMap::new();
    for account in accounts {
        for workspace in &account.workspaces {
            let users = owners.entry(workspace.name.trim().to_lowercase()).or_default();
            if !users.contains(&account.user_id.as_str()) {
                users.push(&account.user_id);
            }
        }
    }
    let mut names = HashMap::new();
    for account in accounts {
        for workspace in &account.workspaces {
            let shared = owners.get(&workspace.name.trim().to_lowercase()).is_some_and(|users| users.len() > 1);
            let name = if shared { format!("{} · {}", workspace.name.trim(), account.email) } else { workspace.name.trim().to_string() };
            names.insert(domain_id(&account.user_id, &workspace.id), name);
        }
    }
    names
}

/// A folder name from a display name: no slashes or colons, no leading dot.
pub fn folder_name(display_name: &str) -> String {
    let clean: String = display_name.chars().map(|c| if matches!(c, '/' | ':') || c.is_control() { '-' } else { c }).collect();
    let clean = clean.trim().trim_start_matches('.').trim();
    if clean.is_empty() { "Workspace".into() } else { clean.chars().take(120).collect() }
}

// The stand-in ------------------------------------------------------------------------------

#[derive(Debug, Default, Serialize, Deserialize)]
struct StubState {
    domains: BTreeMap<String, DomainState>,
}

/// Drives as plain folders under `~/Otterflo`, until the File Provider module is wired in.
pub struct StubDrives {
    root: PathBuf,
    state_file: PathBuf,
    state: Mutex<StubState>,
    paused: AtomicBool,
}

impl StubDrives {
    pub fn new(home: &Path, data_dir: &Path) -> Self {
        let state_file = data_dir.join("drives-stub.json");
        let state = std::fs::read(&state_file).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
        Self { root: home.join("Otterflo"), state_file, state: Mutex::new(state), paused: AtomicBool::new(false) }
    }

    fn save(&self, state: &StubState) -> anyhow::Result<()> {
        crate::files::write_private(&self.state_file, &serde_json::to_vec_pretty(state)?)
    }
}

fn folder_size(path: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(path) else { return 0 };
    entries
        .flatten()
        .map(|entry| match entry.file_type() {
            Ok(kind) if kind.is_dir() => folder_size(&entry.path()),
            Ok(kind) if kind.is_file() => entry.metadata().map(|meta| meta.len()).unwrap_or(0),
            _ => 0,
        })
        .sum()
}

#[async_trait::async_trait]
impl DriveHost for StubDrives {
    async fn domains(&self) -> anyhow::Result<Vec<DomainState>> {
        let state = self.state.lock().unwrap();
        Ok(state
            .domains
            .values()
            .map(|domain| {
                let size = folder_size(&domain.path);
                DomainState { on_this_mac: Some(size), total: Some(size), ..domain.clone() }
            })
            .collect())
    }

    async fn add_domain(&self, spec: &DomainSpec) -> anyhow::Result<DomainState> {
        let mut state = self.state.lock().unwrap();
        let wanted = self.root.join(folder_name(&spec.display_name));
        let taken = |path: &Path, state: &StubState| state.domains.values().any(|d| d.id != spec.id && d.path == path);
        let mut path = wanted.clone();
        let mut n = 2;
        while taken(&path, &state) {
            path = PathBuf::from(format!("{} {n}", wanted.display()));
            n += 1;
        }
        match state.domains.get_mut(&spec.id) {
            Some(existing) if existing.path != path && existing.path.exists() && !path.exists() => {
                std::fs::rename(&existing.path, &path)?;
                existing.path = path;
            }
            Some(_) => {}
            None => {
                state.domains.insert(
                    spec.id.clone(),
                    DomainState { id: spec.id.clone(), path, keep_on_this_mac: false, kept: vec![], on_this_mac: None, total: None },
                );
            }
        }
        let domain = state.domains[&spec.id].clone();
        std::fs::create_dir_all(&domain.path)?;
        self.save(&state)?;
        Ok(domain)
    }

    async fn remove_domain(&self, id: &str) -> anyhow::Result<()> {
        let mut state = self.state.lock().unwrap();
        if let Some(domain) = state.domains.remove(id) {
            // Only an empty folder goes: the stand-in never deletes files.
            let _ = std::fs::remove_dir(&domain.path);
        }
        self.save(&state)
    }

    async fn keep_on_this_mac(&self, path: &Path, on: bool) -> anyhow::Result<()> {
        let mut state = self.state.lock().unwrap();
        let domain = state
            .domains
            .values_mut()
            .find(|domain| path.starts_with(&domain.path))
            .ok_or_else(|| anyhow::anyhow!("{} isn't in a drive.", path.display()))?;
        if path == domain.path {
            domain.keep_on_this_mac = on;
        } else {
            domain.kept.retain(|kept| kept != path);
            if on {
                domain.kept.push(path.to_path_buf());
            }
        }
        self.save(&state)
    }

    async fn reveal_in_finder(&self, path: &Path) -> anyhow::Result<()> {
        let status = tokio::process::Command::new("/usr/bin/open").arg(path).status().await?;
        anyhow::ensure!(status.success(), "Couldn't open {} in Finder.", path.display());
        Ok(())
    }

    async fn sync_status(&self) -> anyhow::Result<Vec<DomainSync>> {
        let paused = self.paused.load(Ordering::Relaxed);
        let state = self.state.lock().unwrap();
        Ok(state
            .domains
            .keys()
            .map(|id| DomainSync {
                id: id.clone(),
                state: if paused { SyncState::Paused } else { SyncState::Synced },
                pending: 0,
                conflicts: vec![],
            })
            .collect())
    }

    async fn pause_sync(&self, on: bool) -> anyhow::Result<()> {
        self.paused.store(on, Ordering::Relaxed);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::accounts::store::Workspace;

    fn account(user: &str, email: &str, workspaces: &[(&str, &str)]) -> Account {
        Account {
            user_id: user.into(),
            name: "Alex Morgan".into(),
            email: email.into(),
            image: None,
            expires_at: None,
            workspaces: workspaces
                .iter()
                .map(|(id, name)| Workspace {
                    id: id.to_string(),
                    name: name.to_string(),
                    slug: id.to_string(),
                    role: "owner".into(),
                    logo: None,
                    color: None,
                })
                .collect(),
            needs_sign_in: false,
        }
    }

    #[test]
    fn adds_the_email_only_when_two_accounts_share_a_name() {
        let accounts = [
            account("u1", "alex@acme.example", &[("w1", "Acme Software"), ("w2", "Alex's sandbox")]),
            account("u2", "alex@kestrel.example", &[("w3", "Kestrel Studio"), ("w4", "Alex’s sandbox"), ("w5", "alex's SANDBOX ")]),
        ];
        let names = display_names(&accounts);
        assert_eq!(names["u1.w1"], "Acme Software");
        assert_eq!(names["u1.w2"], "Alex's sandbox · alex@acme.example");
        assert_eq!(names["u2.w3"], "Kestrel Studio");
        // A curly apostrophe is another name; letter case isn't.
        assert_eq!(names["u2.w4"], "Alex’s sandbox");
        assert_eq!(names["u2.w5"], "alex's SANDBOX · alex@kestrel.example");
    }

    #[test]
    fn one_account_never_adds_its_email() {
        let accounts = [account("u1", "alex@acme.example", &[("w1", "Sandbox"), ("w2", "Sandbox")])];
        let names = display_names(&accounts);
        assert_eq!(names["u1.w1"], "Sandbox");
        assert_eq!(names["u1.w2"], "Sandbox");
    }

    #[test]
    fn folder_names_are_safe() {
        assert_eq!(folder_name("Sales/Ops: EU"), "Sales-Ops- EU");
        assert_eq!(folder_name("..hidden"), "hidden");
        assert_eq!(folder_name("  "), "Workspace");
    }

    #[tokio::test]
    async fn the_stand_in_keeps_two_drives_with_one_name_apart() {
        let home = tempfile::tempdir().unwrap();
        let drives = StubDrives::new(home.path(), &home.path().join("data"));
        let spec = |id: &str| DomainSpec { id: id.into(), user_id: "u".into(), workspace_id: id.into(), display_name: "Sandbox".into() };
        let first = drives.add_domain(&spec("a")).await.unwrap();
        let second = drives.add_domain(&spec("b")).await.unwrap();
        assert_eq!(first.path, home.path().join("Otterflo/Sandbox"));
        assert_eq!(second.path, home.path().join("Otterflo/Sandbox 2"));
        assert_eq!(drives.add_domain(&spec("a")).await.unwrap().path, first.path);
        drives.keep_on_this_mac(&first.path.join("Marketing"), true).await.unwrap();
        assert_eq!(drives.domains().await.unwrap()[0].kept, [first.path.join("Marketing")]);
        drives.remove_domain("a").await.unwrap();
        assert!(!first.path.exists());
        assert_eq!(drives.domains().await.unwrap().len(), 1);
    }
}
