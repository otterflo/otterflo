//! Drives in Finder: one File Provider domain per account and workspace (contracts/desktop.md,
//! "Drives"), backed by the drive extension in `apps/desktop/macos`.
//!
//! # For the rest of the app
//!
//! `FileProviderDrives` implements [`DriveHost`](crate::drive_host::DriveHost), so `AppState`
//! uses it exactly as it uses `StubDrives`:
//!
//! ```ignore
//! let drives: Arc<dyn DriveHost> = match drives::FileProviderDrives::new(&config) {
//!     Ok(real) => Arc::new(real),
//!     // `tauri dev`: no app bundle, so no extension and no App Group.
//!     Err(error) => Arc::new(StubDrives::new(&config.home, &config.data_dir)),
//! };
//! ```
//!
//! - `FileProviderDrives::new(&Config)`: fails unless the app runs from its bundle with
//!   `Contents/PlugIns/OtterfloDrive.appex` in it. The App Group comes from that extension's
//!   Info.plist (`OtterfloAppGroup`), else `<team id>.com.otterflo.desktop`, else
//!   `OTTERFLO_APP_GROUP`. `OTTERFLO_DRIVE_ENGINE=dev` makes new drives use the dev engine (a
//!   folder on this Mac plays the server; Debug builds of the extension only).
//! - `domains()`: the drives registered on this Mac. `path` is `~/Otterflo/<name>`, a symbolic
//!   link to the folder macOS made in `~/Library/CloudStorage`; `keep_on_this_mac` and `kept`
//!   come from `pins.json`; `on_this_mac` counts downloaded bytes (cached for a minute).
//! - `add_domain(spec)`: registers the drive, or renames it when `display_name` changed (from
//!   `drive_host::display_names`), and places or moves its link. Idempotent.
//! - `remove_domain(id)`: removes the drive. Changes not uploaded yet are kept by macOS in a
//!   folder it picks (logged), everything else downloaded goes; nothing changes on the server.
//!   Warn the person first when `sync_status` shows pending changes.
//! - `keep_on_this_mac(path, on)`: keeps (or stops keeping) a drive or anything in it downloaded.
//!   `path` may be under the link or under `~/Library/CloudStorage`.
//! - `reveal_in_finder(path)`: opens a drive's folder, or shows a file selected in Finder.
//! - `sync_status()`: per drive, from the extension's `status.json`: state, pending changes and
//!   conflicts (each with the file and this Mac's copy beside it).
//! - `item_path(id, node)`: where a drive's item is on this Mac (under its link), for "Open in
//!   Claude Code" on a file; None when macOS doesn't know it.
//! - `engine_state_dir(id)`: the sync engine's state for a drive, for `otterflo_sync`'s
//!   `record_agent_edit` and `read_conflicts`, which the app calls itself.
//! - `pause_sync(on)`: disconnects every drive (Finder shows "Syncing is paused in Otterflo.")
//!   or reconnects them. It stays paused across launches.
//!
//! Everything here waits on macOS, so it runs on tokio's blocking threads.
//!
//! The extension reads each account's session token from the Keychain item `accounts::keychain`
//! writes (service `com.otterflo.desktop.session`, account = user id, group
//! `<team>.com.otterflo.desktop`), and the drive's details from `drives.json` (`shared`).
//!
//! `repos`: each drive's repo folders, cloned by the person's git outside the drive and linked in
//! at their paths (`DriveRepos`, kept by `AppState` for every drive, real or stand-in).

pub mod folder_files;
pub mod links;
pub mod provider;
pub mod repos;
pub mod shared;
pub mod space;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::accounts::store;
use crate::config::{BUNDLE_ID, Config};
use crate::drive_host::{Conflict, DomainSpec, DomainState, DomainSync, DriveHost, SyncState, folder_name};

use self::provider::{DomainInfo, Provider, ROOT_ITEM, RemoveMode, SystemProvider};
use self::shared::{DriveRecord, SharedContainer};

/// The extension inside the app bundle, relative to `Contents`.
pub const EXTENSION_PATH: &str = "PlugIns/OtterfloDrive.appex";
/// The sync engine's id for a drive's root (`rootItemId()` in crates/otterflo-sync).
const ENGINE_ROOT: &str = "root";
/// What Finder shows on a drive while syncing is paused.
pub const PAUSED_REASON: &str = "Syncing is paused in Otterflo.";
/// How long a drive's downloaded size is reused before it is counted again.
const SPACE_TTL: Duration = Duration::from_secs(60);

pub struct FileProviderDrives {
    provider: Arc<dyn Provider>,
    shared: SharedContainer,
    /// `~/Otterflo`.
    links_folder: PathBuf,
    accounts_file: PathBuf,
    api_url: String,
    web_url: String,
    device: String,
    engine: Option<String>,
    /// Serializes changes to drives.json.
    write: tokio::sync::Mutex<()>,
    /// Each drive's CloudStorage folder, which never moves while it is registered.
    clouds: Mutex<HashMap<String, PathBuf>>,
    space: Mutex<HashMap<String, (Instant, u64)>>,
}

impl FileProviderDrives {
    /// The real drives, for the app running from its bundle.
    pub fn new(config: &Config) -> anyhow::Result<Self> {
        let contents = std::env::current_exe()?
            .parent()
            .and_then(Path::parent)
            .map(Path::to_path_buf)
            .ok_or_else(|| anyhow::anyhow!("the app isn't in a bundle"))?;
        let extension = contents.join(EXTENSION_PATH);
        anyhow::ensure!(extension.is_dir(), "the drive extension isn't in this build ({})", extension.display());
        let app_group = extension_app_group(&extension)
            .or_else(|| config.team_id.as_deref().map(|team| format!("{team}.{BUNDLE_ID}")))
            .or_else(|| std::env::var("OTTERFLO_APP_GROUP").ok().filter(|group| !group.is_empty()))
            .ok_or_else(|| anyhow::anyhow!("no App Group: the app and its extension aren't signed with a team"))?;
        let engine = std::env::var("OTTERFLO_DRIVE_ENGINE").ok().filter(|engine| engine == "dev");
        Ok(Self::with_parts(
            Arc::new(SystemProvider),
            SharedContainer::new(&config.home, &app_group),
            &config.home,
            store::file_for(&config.data_dir, &config.api_url),
            config.api_url.as_str(),
            config.web_url.as_str(),
            &config.device_name,
            engine,
        ))
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn with_parts(
        provider: Arc<dyn Provider>,
        shared: SharedContainer,
        home: &Path,
        accounts_file: PathBuf,
        api_url: &str,
        web_url: &str,
        device: &str,
        engine: Option<String>,
    ) -> Self {
        Self {
            provider,
            shared,
            links_folder: home.join("Otterflo"),
            accounts_file,
            api_url: api_url.trim_end_matches('/').to_string(),
            web_url: web_url.trim_end_matches('/').to_string(),
            device: device.to_string(),
            engine,
            write: tokio::sync::Mutex::new(()),
            clouds: Mutex::new(HashMap::new()),
            space: Mutex::new(HashMap::new()),
        }
    }

    /// The App Group, which is also the Keychain access group the extension reads tokens from.
    pub fn app_group(&self) -> &str {
        &self.shared.app_group
    }

    /// The sync engine's state folder for a drive, for the engine's functions the app calls
    /// itself: `otterflo_sync` `record_agent_edit(state_dir, …)` (Claude Code's edits) and
    /// `read_conflicts(state_dir)`.
    pub fn engine_state_dir(&self, domain_id: &str) -> PathBuf {
        self.shared.domain_dir(domain_id).join("engine")
    }

    /// Runs a call to macOS on a blocking thread.
    async fn system<T: Send + 'static>(&self, call: impl FnOnce(&dyn Provider) -> T + Send + 'static) -> anyhow::Result<T> {
        let provider = self.provider.clone();
        Ok(tokio::task::spawn_blocking(move || call(provider.as_ref())).await?)
    }

    async fn registered(&self) -> anyhow::Result<Vec<DomainInfo>> {
        Ok(self.system(|provider| provider.domains()).await??)
    }

    async fn cloud_folder(&self, id: &str) -> anyhow::Result<PathBuf> {
        if let Some(path) = self.clouds.lock().unwrap().get(id) {
            return Ok(path.clone());
        }
        let domain = id.to_string();
        let path = self.system(move |provider| provider.user_visible_path(&domain, ROOT_ITEM)).await??;
        self.clouds.lock().unwrap().insert(id.to_string(), path.clone());
        Ok(path)
    }

    /// The registered drives this app made, with their records.
    async fn ours(&self) -> anyhow::Result<Vec<(DriveRecord, DomainInfo)>> {
        let registered = self.registered().await?;
        let file = self.shared.read_drives()?;
        Ok(file
            .drives
            .into_iter()
            .filter_map(|record| {
                let info = registered.iter().find(|info| info.id == record.domain_id)?.clone();
                Some((record, info))
            })
            .collect())
    }

    /// `~/Otterflo/<name>` when the link is in place, else the CloudStorage folder.
    fn shown_path(record: &DriveRecord, cloud: Option<&Path>) -> PathBuf {
        match (&record.link, cloud) {
            (Some(link), Some(cloud)) if links::points_to(link, cloud) => link.clone(),
            (_, Some(cloud)) => cloud.to_path_buf(),
            (Some(link), None) => link.clone(),
            (None, None) => PathBuf::new(),
        }
    }

    async fn state_of(&self, record: &DriveRecord) -> DomainState {
        let cloud = self.cloud_folder(&record.domain_id).await.ok();
        let path = Self::shown_path(record, cloud.as_deref());
        let kept = self.shared.kept(&record.domain_id).unwrap_or_default();
        let mut kept_paths = Vec::new();
        for item in kept.iter().filter(|item| item.as_str() != ROOT_ITEM) {
            let (domain, item) = (record.domain_id.clone(), item.clone());
            if let Ok(Ok(at)) = self.system(move |provider| provider.user_visible_path(&domain, &item)).await {
                let shown = cloud.as_deref().and_then(|cloud| links::translate(&at, cloud, &path)).unwrap_or(at);
                kept_paths.push(shown);
            }
        }
        kept_paths.sort();
        let on_this_mac = match &cloud {
            Some(cloud) => match self.space_snapshot(&record.domain_id) {
                Some(bytes) => Some(bytes),
                None => {
                    let folder = cloud.clone();
                    let bytes = tokio::task::spawn_blocking(move || space::bytes_on_this_mac(&folder)).await.ok();
                    if let Some(bytes) = bytes {
                        self.space.lock().unwrap().insert(record.domain_id.clone(), (Instant::now(), bytes));
                    }
                    bytes
                }
            },
            None => None,
        };
        DomainState {
            id: record.domain_id.clone(),
            path,
            keep_on_this_mac: kept.iter().any(|item| item == ROOT_ITEM),
            kept: kept_paths,
            on_this_mac,
            total: None,
        }
    }

    fn space_snapshot(&self, id: &str) -> Option<u64> {
        self.space.lock().unwrap().get(id).filter(|(at, _)| at.elapsed() < SPACE_TTL).map(|(_, bytes)| *bytes)
    }

    /// The record the extension starts from, with the account's details from the account store.
    fn record_for(&self, spec: &DomainSpec, previous: Option<&DriveRecord>) -> DriveRecord {
        let accounts = store::load(&self.accounts_file);
        let account = accounts.get(&spec.user_id);
        let workspace = account.and_then(|account| account.workspaces.iter().find(|ws| ws.id == spec.workspace_id));
        DriveRecord {
            domain_id: spec.id.clone(),
            user_id: spec.user_id.clone(),
            email: account.map(|account| account.email.clone()).or_else(|| previous.map(|p| p.email.clone())).unwrap_or_default(),
            workspace_id: spec.workspace_id.clone(),
            workspace_name: workspace
                .map(|ws| ws.name.clone())
                .or_else(|| previous.map(|p| p.workspace_name.clone()))
                .unwrap_or_else(|| spec.display_name.clone()),
            workspace_slug: workspace
                .map(|ws| ws.slug.clone())
                .or_else(|| previous.map(|p| p.workspace_slug.clone()))
                .unwrap_or_else(|| spec.workspace_id.clone()),
            display_name: spec.display_name.clone(),
            api_url: self.api_url.clone(),
            web_url: self.web_url.clone(),
            device: self.device.clone(),
            engine: previous.and_then(|p| p.engine.clone()).or_else(|| self.engine.clone()),
            link: previous.and_then(|p| p.link.clone()),
        }
    }

    /// The drive a path is in, and the same path under its CloudStorage folder.
    async fn locate(&self, path: &Path) -> anyhow::Result<PathBuf> {
        for (record, _) in self.ours().await? {
            let Ok(cloud) = self.cloud_folder(&record.domain_id).await else { continue };
            if path.starts_with(&cloud) {
                return Ok(path.to_path_buf());
            }
            if let Some(link) = &record.link
                && let Some(inside) = links::translate(path, link, &cloud)
            {
                return Ok(inside);
            }
        }
        Err(provider::ProviderError::NotInDrive(path.to_path_buf()).into())
    }
}

/// `OtterfloAppGroup` from the extension's Info.plist, as Xcode filled it in from the team.
#[cfg(target_os = "macos")]
fn extension_app_group(extension: &Path) -> Option<String> {
    use objc2_foundation::{NSBundle, NSString};
    let bundle = NSBundle::bundleWithPath(&NSString::from_str(extension.to_str()?))?;
    let value = bundle.objectForInfoDictionaryKey(&NSString::from_str("OtterfloAppGroup"))?;
    let group = value.downcast::<NSString>().ok()?.to_string();
    // Without a team, Xcode leaves `.com.otterflo.desktop`.
    (!group.starts_with('.') && !group.is_empty()).then_some(group)
}

#[cfg(not(target_os = "macos"))]
fn extension_app_group(_: &Path) -> Option<String> {
    None
}

#[async_trait::async_trait]
impl DriveHost for FileProviderDrives {
    async fn domains(&self) -> anyhow::Result<Vec<DomainState>> {
        let mut states = Vec::new();
        for (record, _) in self.ours().await? {
            states.push(self.state_of(&record).await);
        }
        Ok(states)
    }

    async fn add_domain(&self, spec: &DomainSpec) -> anyhow::Result<DomainState> {
        let _writing = self.write.lock().await;
        let mut file = self.shared.read_drives()?;
        let previous = file.drives.iter().find(|record| record.domain_id == spec.id).cloned();
        let mut record = self.record_for(spec, previous.as_ref());
        // The extension reads its record when it starts, so it goes first.
        file.drives.retain(|other| other.domain_id != spec.id);
        file.drives.push(record.clone());
        self.shared.write_drives(&file)?;

        let (id, name) = (spec.id.clone(), spec.display_name.clone());
        self.system(move |provider| provider.add(&id, &name)).await??;
        if self.shared.is_paused() {
            let id = spec.id.clone();
            let _ = self.system(move |provider| provider.set_paused(&id, Some(PAUSED_REASON))).await;
        }

        match self.cloud_folder(&spec.id).await {
            Ok(cloud) => {
                let taken: Vec<PathBuf> =
                    file.drives.iter().filter(|other| other.domain_id != spec.id).filter_map(|other| other.link.clone()).collect();
                let link = links::choose(&self.links_folder, &folder_name(&spec.display_name), &cloud, record.link.as_deref(), &taken);
                match links::place(&link, &cloud, record.link.as_deref()) {
                    Ok(()) => record.link = Some(link),
                    Err(error) => tracing::warn!("drive {}: no ~/Otterflo link: {error}", spec.id),
                }
            }
            Err(error) => tracing::warn!("drive {}: no folder from macOS yet: {error}", spec.id),
        }
        file.drives.retain(|other| other.domain_id != spec.id);
        file.drives.push(record.clone());
        self.shared.write_drives(&file)?;
        Ok(self.state_of(&record).await)
    }

    async fn remove_domain(&self, id: &str) -> anyhow::Result<()> {
        let _writing = self.write.lock().await;
        let domain = id.to_string();
        let preserved = self.system(move |provider| provider.remove(&domain, RemoveMode::PreserveUnsynced)).await??;
        if let Some(folder) = preserved {
            tracing::info!("drive {id}: changes not uploaded yet were kept in {}", folder.display());
        }
        let mut file = self.shared.read_drives()?;
        if let Some(link) = file.drives.iter().find(|record| record.domain_id == id).and_then(|record| record.link.clone()) {
            links::remove(&link)?;
        }
        file.drives.retain(|record| record.domain_id != id);
        self.shared.write_drives(&file)?;
        self.shared.forget(id)?;
        self.clouds.lock().unwrap().remove(id);
        self.space.lock().unwrap().remove(id);
        Ok(())
    }

    async fn keep_on_this_mac(&self, path: &Path, on: bool) -> anyhow::Result<()> {
        let inside = self.locate(path).await?;
        let (item, domain) = self.system(move |provider| provider.identify(&inside)).await??;
        if self.shared.set_kept(&domain, &item, on)? {
            let id = domain.clone();
            self.system(move |provider| provider.signal_working_set(&id)).await??;
        }
        self.space.lock().unwrap().remove(&domain);
        Ok(())
    }

    async fn reveal_in_finder(&self, path: &Path) -> anyhow::Result<()> {
        let mut open = tokio::process::Command::new("/usr/bin/open");
        // A folder opens; a file shows selected in its folder.
        if !tokio::fs::metadata(path).await.is_ok_and(|meta| meta.is_dir()) {
            open.arg("-R");
        }
        let status = open.arg(path).status().await?;
        anyhow::ensure!(status.success(), "Couldn't show {} in Finder.", path.display());
        Ok(())
    }

    async fn sync_status(&self) -> anyhow::Result<Vec<DomainSync>> {
        let paused = self.shared.is_paused();
        let mut statuses = Vec::new();
        for (record, info) in self.ours().await? {
            let cloud = self.cloud_folder(&record.domain_id).await.ok();
            let shown = Self::shown_path(&record, cloud.as_deref());
            let status = self.shared.read_status(&record.domain_id);
            let state = match (&status, paused, info.user_enabled) {
                (_, true, _) | (_, _, false) => SyncState::Paused,
                (None, ..) => SyncState::Syncing,
                (Some(status), ..) => match status.state.as_str() {
                    "upToDate" => SyncState::Synced,
                    "syncing" => SyncState::Syncing,
                    "offline" => SyncState::Offline,
                    _ => SyncState::Error,
                },
            };
            statuses.push(DomainSync {
                id: record.domain_id.clone(),
                state,
                pending: status.as_ref().map_or(0, |status| status.pending),
                conflicts: status
                    .map(|status| {
                        status
                            .conflict_list
                            .into_iter()
                            .map(|conflict| Conflict {
                                path: shown.join(&conflict.path),
                                copy: shown.join(&conflict.copy),
                                at: conflict.at,
                            })
                            .collect()
                    })
                    .unwrap_or_default(),
            });
        }
        Ok(statuses)
    }

    async fn pause_sync(&self, on: bool) -> anyhow::Result<()> {
        self.shared.set_paused(on)?;
        for (record, _) in self.ours().await? {
            let id = record.domain_id.clone();
            self.system(move |provider| provider.set_paused(&id, on.then_some(PAUSED_REASON))).await??;
        }
        Ok(())
    }

    async fn signal_working_set(&self, domain_id: &str) -> anyhow::Result<()> {
        let id = domain_id.to_string();
        self.system(move |provider| provider.signal_working_set(&id)).await??;
        Ok(())
    }

    async fn item_path(&self, domain_id: &str, node_id: &str) -> anyhow::Result<Option<PathBuf>> {
        let Some((record, _)) = self.ours().await?.into_iter().find(|(record, _)| record.domain_id == domain_id) else {
            return Ok(None);
        };
        // The engine calls the root "root"; File Provider calls it NSFileProviderRootContainerItemIdentifier.
        let item = if node_id.is_empty() || node_id == ENGINE_ROOT { ROOT_ITEM.to_string() } else { node_id.to_string() };
        let domain = domain_id.to_string();
        let Ok(Ok(at)) = self.system(move |provider| provider.user_visible_path(&domain, &item)).await else {
            return Ok(None);
        };
        let cloud = self.cloud_folder(domain_id).await.ok();
        let shown = Self::shown_path(&record, cloud.as_deref());
        Ok(Some(cloud.as_deref().and_then(|cloud| links::translate(&at, cloud, &shown)).unwrap_or(at)))
    }
}

#[cfg(all(test, unix))]
mod tests {
    use std::collections::HashMap;
    use std::path::{Path, PathBuf};
    use std::sync::{Arc, Mutex};

    use super::provider::{DomainInfo, Provider, ProviderError, ROOT_ITEM, RemoveMode};
    use super::shared::SharedContainer;
    use super::*;
    use crate::accounts::store::{Account, AccountList, Workspace};

    /// macOS, played in a temporary home: each domain's folder is
    /// `~/Library/CloudStorage/Otterflo-<id>`, and an item's id is its path inside it.
    struct FakeProvider {
        cloud: PathBuf,
        domains: Mutex<Vec<DomainInfo>>,
        signals: Mutex<Vec<String>>,
        paused: Mutex<HashMap<String, String>>,
        removed: Mutex<Vec<(String, RemoveMode)>>,
    }

    impl FakeProvider {
        fn new(home: &Path) -> Self {
            Self {
                cloud: home.join("Library/CloudStorage"),
                domains: Mutex::default(),
                signals: Mutex::default(),
                paused: Mutex::default(),
                removed: Mutex::default(),
            }
        }
        fn folder(&self, id: &str) -> PathBuf {
            self.cloud.join(format!("Otterflo-{id}"))
        }
    }

    impl Provider for FakeProvider {
        fn domains(&self) -> Result<Vec<DomainInfo>, ProviderError> {
            Ok(self.domains.lock().unwrap().clone())
        }
        fn add(&self, id: &str, display_name: &str) -> Result<(), ProviderError> {
            std::fs::create_dir_all(self.folder(id)).unwrap();
            let mut domains = self.domains.lock().unwrap();
            domains.retain(|domain| domain.id != id);
            domains.push(DomainInfo { id: id.into(), display_name: display_name.into(), user_enabled: true });
            Ok(())
        }
        fn remove(&self, id: &str, mode: RemoveMode) -> Result<Option<PathBuf>, ProviderError> {
            self.domains.lock().unwrap().retain(|domain| domain.id != id);
            self.removed.lock().unwrap().push((id.into(), mode));
            let _ = std::fs::remove_dir_all(self.folder(id));
            Ok(None)
        }
        fn user_visible_path(&self, id: &str, item: &str) -> Result<PathBuf, ProviderError> {
            if !self.domains.lock().unwrap().iter().any(|domain| domain.id == id) {
                return Err(ProviderError::NoDomain(id.into()));
            }
            Ok(if item == ROOT_ITEM { self.folder(id) } else { self.folder(id).join(item) })
        }
        fn identify(&self, path: &Path) -> Result<(String, String), ProviderError> {
            for domain in self.domains.lock().unwrap().iter() {
                if let Ok(rest) = path.strip_prefix(self.folder(&domain.id)) {
                    let item = if rest.as_os_str().is_empty() { ROOT_ITEM.to_string() } else { rest.display().to_string() };
                    return Ok((item, domain.id.clone()));
                }
            }
            Err(ProviderError::NotInDrive(path.into()))
        }
        fn signal_working_set(&self, id: &str) -> Result<(), ProviderError> {
            self.signals.lock().unwrap().push(id.into());
            Ok(())
        }
        fn set_paused(&self, id: &str, reason: Option<&str>) -> Result<(), ProviderError> {
            let mut paused = self.paused.lock().unwrap();
            match reason {
                Some(reason) => paused.insert(id.into(), reason.into()),
                None => paused.remove(id),
            };
            Ok(())
        }
    }

    struct Setup {
        home: tempfile::TempDir,
        provider: Arc<FakeProvider>,
        drives: FileProviderDrives,
    }

    impl Setup {
        fn new(engine: Option<&str>) -> Self {
            let home = tempfile::tempdir().unwrap();
            let provider = Arc::new(FakeProvider::new(home.path()));
            let accounts_file = home.path().join("data/accounts-api.otterflo.com.json");
            let workspace = |id: &str, name: &str, slug: &str| Workspace {
                id: id.into(),
                name: name.into(),
                slug: slug.into(),
                role: "owner".into(),
                logo: None,
                color: None,
            };
            let account = |user: &str, email: &str, workspaces: Vec<Workspace>| Account {
                user_id: user.into(),
                name: "Alex Morgan".into(),
                email: email.into(),
                image: None,
                expires_at: None,
                workspaces,
                needs_sign_in: false,
            };
            let list = AccountList {
                accounts: vec![
                    account(
                        "u1",
                        "alex@acme.example",
                        vec![workspace("w1", "Acme Software", "acme"), workspace("w2", "Sandbox", "sandbox")],
                    ),
                    account("u2", "alex@kestrel.example", vec![workspace("w3", "Sandbox", "kestrel-sandbox")]),
                ],
                active: Some("u1".into()),
            };
            store::save(&accounts_file, &list).unwrap();
            let drives = FileProviderDrives::with_parts(
                provider.clone(),
                SharedContainer::new(home.path(), "TEAM123456.com.otterflo.desktop"),
                home.path(),
                accounts_file,
                "https://api.otterflo.com/",
                "https://app.otterflo.com",
                "Alex’s Mac",
                engine.map(str::to_string),
            );
            Self { home, provider, drives }
        }

        fn spec(&self, user: &str, workspace: &str, name: &str) -> DomainSpec {
            DomainSpec {
                id: crate::drive_host::domain_id(user, workspace),
                user_id: user.into(),
                workspace_id: workspace.into(),
                display_name: name.into(),
            }
        }

        fn link(&self, name: &str) -> PathBuf {
            self.home.path().join("Otterflo").join(name)
        }

        fn shared(&self) -> &SharedContainer {
            &self.drives.shared
        }
    }

    #[tokio::test]
    async fn adding_a_drive_registers_it_and_links_it() {
        let s = Setup::new(None);
        let state = s.drives.add_domain(&s.spec("u1", "w1", "Acme Software")).await.unwrap();
        assert_eq!(state.id, "u1.w1");
        assert_eq!(state.path, s.link("Acme Software"));
        assert_eq!(std::fs::read_link(&state.path).unwrap(), s.provider.folder("u1.w1"));
        assert_eq!(s.provider.domains.lock().unwrap()[0].display_name, "Acme Software");

        let record = &s.shared().read_drives().unwrap().drives[0];
        assert_eq!(record.email, "alex@acme.example");
        assert_eq!(record.workspace_slug, "acme");
        assert_eq!(record.workspace_name, "Acme Software");
        assert_eq!(record.api_url, "https://api.otterflo.com");
        assert_eq!(record.web_url, "https://app.otterflo.com");
        assert_eq!(record.device, "Alex’s Mac");
        assert_eq!(record.engine, None);

        // Idempotent.
        assert_eq!(s.drives.add_domain(&s.spec("u1", "w1", "Acme Software")).await.unwrap().path, state.path);
        assert_eq!(s.drives.domains().await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn a_new_name_renames_the_drive_and_moves_its_link() {
        let s = Setup::new(None);
        s.drives.add_domain(&s.spec("u1", "w2", "Sandbox")).await.unwrap();
        let renamed = s.drives.add_domain(&s.spec("u1", "w2", "Sandbox · alex@acme.example")).await.unwrap();
        assert_eq!(renamed.path, s.link("Sandbox · alex@acme.example"));
        assert!(std::fs::symlink_metadata(s.link("Sandbox")).is_err());
        assert_eq!(s.provider.domains.lock().unwrap()[0].display_name, "Sandbox · alex@acme.example");
        assert_eq!(s.shared().read_drives().unwrap().drives[0].display_name, "Sandbox · alex@acme.example");
    }

    #[tokio::test]
    async fn two_drives_never_share_a_link() {
        let s = Setup::new(None);
        let first = s.drives.add_domain(&s.spec("u1", "w2", "Sandbox")).await.unwrap();
        let second = s.drives.add_domain(&s.spec("u2", "w3", "Sandbox")).await.unwrap();
        assert_eq!(first.path, s.link("Sandbox"));
        assert_eq!(second.path, s.link("Sandbox 2"));
        assert_eq!(s.shared().read_drives().unwrap().drives[1].workspace_slug, "kestrel-sandbox");
    }

    #[tokio::test]
    async fn item_paths_are_under_the_drives_link() {
        let s = Setup::new(None);
        let drive = s.drives.add_domain(&s.spec("u1", "w1", "Acme Software")).await.unwrap();
        assert_eq!(s.drives.item_path("u1.w1", "Marketing/plan.md").await.unwrap(), Some(drive.path.join("Marketing/plan.md")));
        assert_eq!(s.drives.item_path("u1.w1", "root").await.unwrap(), Some(drive.path.clone()));
        assert_eq!(s.drives.item_path("u2.w3", "anything").await.unwrap(), None, "not a drive on this Mac");
    }

    #[tokio::test]
    async fn keep_on_this_mac_writes_pins_and_tells_the_extension() {
        let s = Setup::new(None);
        let drive = s.drives.add_domain(&s.spec("u1", "w1", "Acme Software")).await.unwrap();
        std::fs::create_dir_all(s.provider.folder("u1.w1").join("Marketing")).unwrap();

        s.drives.keep_on_this_mac(&drive.path.join("Marketing"), true).await.unwrap();
        assert_eq!(s.shared().kept("u1.w1").unwrap(), ["Marketing"]);
        assert_eq!(*s.provider.signals.lock().unwrap(), ["u1.w1"]);
        let state = &s.drives.domains().await.unwrap()[0];
        assert_eq!(state.kept, [drive.path.join("Marketing")]);
        assert!(!state.keep_on_this_mac);

        // The whole drive, by its CloudStorage path this time.
        s.drives.keep_on_this_mac(&s.provider.folder("u1.w1"), true).await.unwrap();
        assert!(s.drives.domains().await.unwrap()[0].keep_on_this_mac);
        s.drives.keep_on_this_mac(&drive.path, false).await.unwrap();
        assert!(!s.drives.domains().await.unwrap()[0].keep_on_this_mac);

        // Nothing changed: no signal.
        s.drives.keep_on_this_mac(&drive.path, false).await.unwrap();
        assert_eq!(s.provider.signals.lock().unwrap().len(), 3);
        assert!(s.drives.keep_on_this_mac(&s.home.path().join("Documents"), true).await.is_err());
    }

    #[tokio::test]
    async fn sync_status_comes_from_the_extension() {
        let s = Setup::new(None);
        let drive = s.drives.add_domain(&s.spec("u1", "w1", "Acme Software")).await.unwrap();
        assert_eq!(s.drives.sync_status().await.unwrap()[0].state, SyncState::Syncing, "no status yet: starting");
        std::fs::write(
            s.shared().domain_dir("u1.w1").join("status.json"),
            r#"{"conflictList":[{"at":"2026-11-25T09:38:00Z","copy":"Sales/pricing-faq (Alex’s Mac).md","path":"Sales/pricing-faq.md"}],"conflicts":1,"pending":2,"state":"upToDate","updatedAt":"2026-11-25T09:46:40Z"}"#,
        )
        .unwrap();
        let status = &s.drives.sync_status().await.unwrap()[0];
        assert_eq!(status.state, SyncState::Synced);
        assert_eq!(status.pending, 2);
        assert_eq!(status.conflicts[0].path, drive.path.join("Sales/pricing-faq.md"));
        assert_eq!(status.conflicts[0].copy, drive.path.join("Sales/pricing-faq (Alex’s Mac).md"));

        s.provider.domains.lock().unwrap()[0].user_enabled = false;
        assert_eq!(s.drives.sync_status().await.unwrap()[0].state, SyncState::Paused, "turned off in System Settings");
    }

    #[tokio::test]
    async fn pausing_disconnects_every_drive_and_survives_new_ones() {
        let s = Setup::new(None);
        s.drives.add_domain(&s.spec("u1", "w1", "Acme Software")).await.unwrap();
        s.drives.pause_sync(true).await.unwrap();
        assert_eq!(s.provider.paused.lock().unwrap()["u1.w1"], PAUSED_REASON);
        s.drives.add_domain(&s.spec("u2", "w3", "Sandbox")).await.unwrap();
        assert!(s.provider.paused.lock().unwrap().contains_key("u2.w3"));
        assert!(s.drives.sync_status().await.unwrap().iter().all(|status| status.state == SyncState::Paused));
        s.drives.pause_sync(false).await.unwrap();
        assert!(s.provider.paused.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn removing_a_drive_keeps_unsynced_changes_and_cleans_up() {
        let s = Setup::new(None);
        let drive = s.drives.add_domain(&s.spec("u1", "w1", "Acme Software")).await.unwrap();
        s.drives.keep_on_this_mac(&drive.path, true).await.unwrap();
        s.drives.remove_domain("u1.w1").await.unwrap();
        assert_eq!(*s.provider.removed.lock().unwrap(), [("u1.w1".to_string(), RemoveMode::PreserveUnsynced)]);
        assert!(std::fs::symlink_metadata(&drive.path).is_err(), "the link is gone");
        assert!(!s.shared().domain_dir("u1.w1").exists(), "pins and status are gone");
        assert!(s.shared().read_drives().unwrap().drives.is_empty());
        assert!(s.drives.domains().await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn only_this_apps_registered_drives_count() {
        let s = Setup::new(Some("dev"));
        s.drives.add_domain(&s.spec("u1", "w1", "Acme Software")).await.unwrap();
        assert_eq!(s.shared().read_drives().unwrap().drives[0].engine.as_deref(), Some("dev"));
        assert_eq!(s.drives.engine_state_dir("u1.w1"), s.shared().domain_dir("u1.w1").join("engine"));
        // A domain without a record (another build's), and a record without a domain.
        s.provider.add("other.domain", "Other").unwrap();
        s.provider.domains.lock().unwrap().retain(|domain| domain.id != "u1.w1");
        assert!(s.drives.domains().await.unwrap().is_empty());
    }
}
