//! Updates (contracts/desktop.md, "Updates"). A minute after it starts, and every 6 hours, the app
//! reads Otterflo's update feed (tauri.conf.json, `plugins.updater.endpoints`:
//! `https://releases.otterflo.com/desktop/latest.json`). A newer release downloads in the
//! background and is checked against the update key in tauri.conf.json (`plugins.updater.pubkey`)
//! and the version it was signed for (`requireSignedVersion`), so a feed that pairs a new version
//! with an older build is refused. Then the menu bar extra's menu says "Restart to update to …";
//! choosing it, or Quit Otterflo, puts the new app in place.
//!
//! On Windows (the NSIS installer) and in a Linux AppImage the update installs the same way. A
//! `.deb` or `.rpm` belongs to the system's package manager, which needs an administrator: there
//! the app only looks, and the menu says "A new version is ready: download it", which opens that
//! package's download in the browser ([`Install`]).
//!
//! Without an update key (until the release key exists) release builds never look. Debug builds
//! look only at a feed named in `OTTERFLO_UPDATE_FEED`, checked with `OTTERFLO_UPDATE_PUBKEY` or
//! the configured key: never Otterflo's own feed, so a development build never replaces itself
//! with a release.

use std::sync::Mutex;
use std::time::Duration;

use tauri::menu::MenuItem;
use tauri::{AppHandle, Manager, Runtime, Wry};
use serde::Serialize;
use tauri_plugin_updater::{Update, UpdaterExt};
use url::Url;

/// The first look, after the app has started its drives and accounts.
pub const FIRST_CHECK_AFTER: Duration = Duration::from_secs(60);
/// Then this often.
pub const CHECK_EVERY: Duration = Duration::from_secs(6 * 60 * 60);
/// A look, with its download, gives up after this long and tries again at the next one.
pub const GIVE_UP_AFTER: Duration = Duration::from_secs(15 * 60);
/// The menu item's id (src/tray.rs).
pub const MENU_ID: &str = "update";

/// Where the app looks and which key checks what it finds. `None` fields are tauri.conf.json's.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Source {
    pub endpoints: Option<Vec<Url>>,
    pub pubkey: Option<String>,
}

/// Whether this build looks for updates, and where: `None` when it doesn't.
/// `configured_key` is tauri.conf.json's `plugins.updater.pubkey`; `var` reads the environment.
pub fn source(debug: bool, configured_key: &str, var: impl Fn(&str) -> Option<String>) -> Option<Source> {
    let configured_key = configured_key.trim();
    if !debug {
        return (!configured_key.is_empty()).then_some(Source { endpoints: None, pubkey: None });
    }
    let feed = Url::parse(var("OTTERFLO_UPDATE_FEED")?.trim()).ok()?;
    let key = var("OTTERFLO_UPDATE_PUBKEY")
        .map(|key| key.trim().to_string())
        .filter(|key| !key.is_empty())
        .or_else(|| (!configured_key.is_empty()).then(|| configured_key.to_string()))?;
    Some(Source { endpoints: Some(vec![feed]), pubkey: Some(key) })
}

/// The update key tauri.conf.json names, or "" when it names none.
pub fn configured_key<R: Runtime>(app: &AppHandle<R>) -> String {
    app.config().plugins.0.get("updater").and_then(|updater| updater.get("pubkey")).and_then(|key| key.as_str()).unwrap_or_default().to_string()
}

/// Looks at the feed: the release to install, when it is newer than this app.
pub async fn find<R: Runtime>(app: &AppHandle<R>, source: &Source) -> tauri_plugin_updater::Result<Option<Update>> {
    let mut builder = app.updater_builder().timeout(GIVE_UP_AFTER);
    if let Some(endpoints) = &source.endpoints {
        builder = builder.endpoints(endpoints.clone())?;
    }
    if let Some(key) = &source.pubkey {
        builder = builder.pubkey(key.clone());
    }
    builder.build()?.check().await
}

/// Downloads `update` and checks its signature: the bytes to install.
pub async fn download(update: &Update) -> tauri_plugin_updater::Result<Vec<u8>> {
    update.download(|_, _| {}, || {}).await
}

/// Where every release's packages are, under their stable names (the cloud's release upload).
pub const DOWNLOADS: &str = "https://releases.otterflo.com/desktop";

/// How this app takes a release.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Install {
    /// Downloaded in the background and put in place on restart: the Mac app, the Windows
    /// installer's app, an AppImage.
    InPlace,
    /// The package manager's (`.deb`, `.rpm`): the person downloads the new package from here.
    Download(String),
}

/// How the app installed by `bundle` (`tauri::utils::platform::bundle_type`) on `arch` takes a
/// release. A `.deb` and an `.rpm` get their own package's download.
pub fn install_for(bundle: Option<&str>, arch: &str) -> Install {
    let deb_arch = if arch == "aarch64" { "arm64" } else { "amd64" };
    match bundle {
        Some("deb") => Install::Download(format!("{DOWNLOADS}/Otterflo_{deb_arch}.deb")),
        Some("rpm") => Install::Download(format!("{DOWNLOADS}/Otterflo_{arch}.rpm")),
        Some("msi") => Install::Download("https://github.com/otterflo/otterflo/releases/latest".into()),
        _ => Install::InPlace,
    }
}

/// This app's.
pub fn this_install() -> Install {
    let bundle = tauri::utils::platform::bundle_type().map(|bundle| bundle.to_string());
    install_for(bundle.as_deref(), std::env::consts::ARCH)
}

/// What the menu item says.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Phase {
    Idle,
    Checking,
    UpToDate,
    Downloading(String),
    Ready(String),
    Installing(String),
    /// A newer release, for an app the package manager installed: choosing it opens the download.
    Available(String),
    Failed,
}

/// The menu item's words, and whether it can be chosen.
pub fn label(phase: &Phase) -> (String, bool) {
    match phase {
        Phase::Idle => ("Check for updates…".into(), true),
        Phase::Checking => ("Checking for updates…".into(), false),
        Phase::UpToDate => ("Otterflo is up to date".into(), true),
        Phase::Downloading(version) => (format!("Downloading Otterflo {version}…"), false),
        Phase::Ready(version) => (format!("Restart to update to {version}"), true),
        Phase::Installing(version) => (format!("Updating to {version}…"), false),
        Phase::Available(_) => ("A new version is ready: download it".into(), true),
        Phase::Failed => ("Couldn't check for updates. Try again".into(), true),
    }
}

/// What the menu bar panel shows (`window.otterfloDesktopShell.updates()`, src/bridge.js): the
/// native menu item's words, whether it can be chosen, and this app's version.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub label: String,
    pub enabled: bool,
    pub current: String,
}

/// The app's updates: where it looks, what the menu says, and a downloaded release.
pub struct Updates {
    source: Option<Source>,
    phase: Mutex<Phase>,
    ready: Mutex<Option<(Update, Vec<u8>)>>,
    item: Mutex<Option<MenuItem<Wry>>>,
    /// Told each time the phase moves, so the menu bar panel reads it again (src/lib.rs).
    notifier: Mutex<Option<Box<dyn Fn() + Send + Sync>>>,
}

impl Updates {
    pub fn new(source: Option<Source>) -> Self {
        Self { source, phase: Mutex::new(Phase::Idle), ready: Mutex::new(None), item: Mutex::new(None), notifier: Mutex::new(None) }
    }

    /// Called each time the phase moves (src/lib.rs: the pages' `updates` change).
    pub fn set_notifier(&self, notifier: impl Fn() + Send + Sync + 'static) {
        *self.notifier.lock().unwrap() = Some(Box::new(notifier));
    }

    /// What the menu bar panel shows, for an app at version `current`; `None` in a build that
    /// doesn't look for updates (the panel then shows no row, as the menu shows no item).
    pub fn status(&self, current: &str) -> Option<Status> {
        if !self.enabled() {
            return None;
        }
        let (label, enabled) = label(&self.phase());
        Some(Status { label, enabled, current: current.to_string() })
    }

    /// Whether this build looks for updates (the menu shows the item only then).
    pub fn enabled(&self) -> bool {
        self.source.is_some()
    }

    pub fn phase(&self) -> Phase {
        self.phase.lock().unwrap().clone()
    }

    /// The menu item that says where updates are (src/tray.rs makes it).
    pub fn set_item(&self, item: MenuItem<Wry>) {
        let (text, enabled) = label(&self.phase());
        let _ = item.set_text(text);
        let _ = item.set_enabled(enabled);
        *self.item.lock().unwrap() = Some(item);
    }

    fn set_phase(&self, phase: Phase) {
        *self.phase.lock().unwrap() = phase.clone();
        self.show(&phase);
    }

    fn show(&self, phase: &Phase) {
        let (text, enabled) = label(phase);
        if let Some(item) = self.item.lock().unwrap().as_ref() {
            let _ = item.set_text(text);
            let _ = item.set_enabled(enabled);
        }
        if let Some(notifier) = self.notifier.lock().unwrap().as_ref() {
            notifier();
        }
    }

    /// Moves to `Checking` unless a look is under way or a release is ready.
    fn begin(&self) -> bool {
        {
            let mut phase = self.phase.lock().unwrap();
            if matches!(*phase, Phase::Checking | Phase::Downloading(_) | Phase::Ready(_) | Phase::Installing(_) | Phase::Available(_)) {
                return false;
            }
            *phase = Phase::Checking;
        }
        self.show(&Phase::Checking);
        true
    }
}

/// Looks now and then every [`CHECK_EVERY`], when this build looks at all.
pub fn start(app: &AppHandle) {
    let Some(updates) = app.try_state::<Updates>() else { return };
    if !updates.enabled() {
        tracing::info!("updates: off (no update key in this build)");
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK_AFTER).await;
        loop {
            check(&app).await;
            tokio::time::sleep(CHECK_EVERY).await;
        }
    });
}

/// One look, and the download of what it finds. Does nothing while another runs or a release is
/// ready to install.
pub async fn check(app: &AppHandle) {
    let updates = app.state::<Updates>();
    let Some(source) = updates.source.clone() else { return };
    if !updates.begin() {
        return;
    }
    let update = match find(app, &source).await {
        Ok(Some(update)) => update,
        Ok(None) => {
            tracing::info!("updates: up to date");
            return updates.set_phase(Phase::UpToDate);
        }
        Err(error) => {
            tracing::warn!("updates: couldn't read the feed: {error}");
            return updates.set_phase(Phase::Failed);
        }
    };
    let version = update.version.clone();
    if let Install::Download(_) = this_install() {
        tracing::info!(version = %version, "updates: a new version is out; this package is the package manager's to update");
        return updates.set_phase(Phase::Available(version));
    }
    updates.set_phase(Phase::Downloading(version.clone()));
    match download(&update).await {
        Ok(bytes) => {
            tracing::info!(version = %version, "updates: downloaded and checked");
            *updates.ready.lock().unwrap() = Some((update, bytes));
            updates.set_phase(Phase::Ready(version));
        }
        Err(error) => {
            tracing::warn!(version = %version, "updates: the download didn't check out: {error}");
            updates.set_phase(Phase::Failed);
        }
    }
}

/// The menu item: installs a ready release and restarts, or looks now.
pub fn chosen(app: &AppHandle) {
    if let (Phase::Available(_), Install::Download(url)) = (app.state::<Updates>().phase(), this_install()) {
        if let Err(error) = crate::platform::open_url(&url) {
            tracing::warn!("updates: couldn't open the download: {error}");
        }
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        match install(&app).await {
            Some(true) => app.restart(),
            Some(false) => {}
            None => check(&app).await,
        }
    });
}

/// Quit Otterflo: puts a ready release in place first, then quits.
pub fn quit(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        install(&app).await;
        app.exit(0);
    });
}

/// Puts the downloaded release in place of this app: `None` when none is ready, `Some(false)` when
/// it failed (the app stays as it was). Off the main thread: an app in a folder the person can't
/// write asks for an administrator's password, which needs the main thread free.
async fn install(app: &AppHandle) -> Option<bool> {
    let updates = app.try_state::<Updates>()?;
    let (update, bytes) = updates.ready.lock().unwrap().take()?;
    let version = update.version.clone();
    updates.set_phase(Phase::Installing(version.clone()));
    let installed = tauri::async_runtime::spawn_blocking(move || update.install(bytes)).await;
    let failed = match installed {
        Ok(Ok(())) => None,
        Ok(Err(error)) => Some(error.to_string()),
        Err(error) => Some(error.to_string()),
    };
    if let Some(error) = failed {
        tracing::warn!(version = %version, "updates: couldn't install: {error}");
        updates.set_phase(Phase::Failed);
        return Some(false);
    }
    tracing::info!(version = %version, "updates: installed");
    Some(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk=";

    fn env<'a>(vars: &'a [(&'a str, &'a str)]) -> impl Fn(&str) -> Option<String> + 'a {
        move |name| vars.iter().find(|(key, _)| *key == name).map(|(_, value)| value.to_string())
    }

    #[test]
    fn release_builds_look_at_the_configured_feed_once_there_is_a_key() {
        assert_eq!(source(false, "", env(&[])), None);
        assert_eq!(source(false, "  ", env(&[])), None);
        assert_eq!(source(false, KEY, env(&[])), Some(Source { endpoints: None, pubkey: None }));
        // The environment never moves a release build's feed or key.
        let moved = env(&[("OTTERFLO_UPDATE_FEED", "http://127.0.0.1:9/latest.json"), ("OTTERFLO_UPDATE_PUBKEY", "other")]);
        assert_eq!(source(false, KEY, moved), Some(Source { endpoints: None, pubkey: None }));
        assert_eq!(source(false, "", env(&[("OTTERFLO_UPDATE_PUBKEY", "other")])), None);
    }

    #[test]
    fn debug_builds_look_only_at_a_feed_they_are_given() {
        assert_eq!(source(true, KEY, env(&[])), None);
        let feed = Url::parse("http://127.0.0.1:4600/desktop/latest.json").unwrap();
        assert_eq!(
            source(true, KEY, env(&[("OTTERFLO_UPDATE_FEED", "http://127.0.0.1:4600/desktop/latest.json")])),
            Some(Source { endpoints: Some(vec![feed.clone()]), pubkey: Some(KEY.into()) })
        );
        assert_eq!(
            source(true, "", env(&[("OTTERFLO_UPDATE_FEED", "http://127.0.0.1:4600/desktop/latest.json"), ("OTTERFLO_UPDATE_PUBKEY", " test-key ")])),
            Some(Source { endpoints: Some(vec![feed]), pubkey: Some("test-key".into()) })
        );
        // A feed but no key at all, or a feed that isn't an address: no look.
        assert_eq!(source(true, "", env(&[("OTTERFLO_UPDATE_FEED", "http://127.0.0.1:4600/desktop/latest.json")])), None);
        assert_eq!(source(true, KEY, env(&[("OTTERFLO_UPDATE_FEED", "not an address")])), None);
    }

    #[test]
    fn the_menu_item_says_where_updates_are() {
        assert_eq!(label(&Phase::Idle), ("Check for updates…".into(), true));
        assert_eq!(label(&Phase::Checking), ("Checking for updates…".into(), false));
        assert_eq!(label(&Phase::UpToDate), ("Otterflo is up to date".into(), true));
        assert_eq!(label(&Phase::Downloading("0.3.0".into())), ("Downloading Otterflo 0.3.0…".into(), false));
        assert_eq!(label(&Phase::Ready("0.3.0".into())), ("Restart to update to 0.3.0".into(), true));
        assert_eq!(label(&Phase::Installing("0.3.0".into())), ("Updating to 0.3.0…".into(), false));
        assert_eq!(label(&Phase::Failed), ("Couldn't check for updates. Try again".into(), true));
        assert_eq!(label(&Phase::Available("0.30.0".into())), ("A new version is ready: download it".into(), true));
    }

    #[test]
    fn packages_the_system_installed_are_downloaded_by_hand() {
        assert_eq!(install_for(Some("deb"), "x86_64"), Install::Download("https://releases.otterflo.com/desktop/Otterflo_amd64.deb".into()));
        assert_eq!(install_for(Some("deb"), "aarch64"), Install::Download("https://releases.otterflo.com/desktop/Otterflo_arm64.deb".into()));
        assert_eq!(install_for(Some("rpm"), "x86_64"), Install::Download("https://releases.otterflo.com/desktop/Otterflo_x86_64.rpm".into()));
        assert_eq!(install_for(Some("rpm"), "aarch64"), Install::Download("https://releases.otterflo.com/desktop/Otterflo_aarch64.rpm".into()));
        for in_place in [Some("nsis"), Some("appimage"), Some("app"), None] {
            assert_eq!(install_for(in_place, "x86_64"), Install::InPlace);
        }
    }

    #[test]
    fn one_look_at_a_time_and_none_once_a_release_is_ready() {
        let updates = Updates::new(Some(Source { endpoints: None, pubkey: None }));
        assert!(updates.begin());
        assert_eq!(updates.phase(), Phase::Checking);
        assert!(!updates.begin());
        updates.set_phase(Phase::Downloading("0.3.0".into()));
        assert!(!updates.begin());
        updates.set_phase(Phase::Ready("0.3.0".into()));
        assert!(!updates.begin());
        updates.set_phase(Phase::Failed);
        assert!(updates.begin());
        updates.set_phase(Phase::UpToDate);
        assert!(updates.begin());
    }

    #[test]
    fn the_panel_reads_what_the_menu_says_and_hears_each_move() {
        assert_eq!(Updates::new(None).status("0.5.0"), None);
        let updates = Updates::new(Some(Source { endpoints: None, pubkey: None }));
        assert_eq!(updates.status("0.5.0"), Some(Status { label: "Check for updates…".into(), enabled: true, current: "0.5.0".into() }));
        let heard = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let count = heard.clone();
        updates.set_notifier(move || {
            count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        });
        assert!(updates.begin());
        updates.set_phase(Phase::Ready("0.6.0".into()));
        assert_eq!(heard.load(std::sync::atomic::Ordering::SeqCst), 2);
        assert_eq!(updates.status("0.5.0"), Some(Status { label: "Restart to update to 0.6.0".into(), enabled: true, current: "0.5.0".into() }));
    }
}
