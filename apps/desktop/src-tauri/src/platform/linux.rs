//! Linux's side of the platform services, over D-Bus where the desktop offers them: the Secret
//! Service for saved sign-ins (GNOME Keyring, KWallet), freedesktop notifications, systemd-logind's
//! inhibitor to keep the computer awake during runs (best effort), the file manager's `ShowItems`,
//! the AppIndicator tray, GTK's folder picker (the desktop portal's when there is one) and XDG
//! autostart.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use dbus::arg::{RefArg, Variant};
use dbus::blocking::Connection;
use dbus::Path as ObjectPath;

use crate::accounts::keychain::{MemoryStore, SecretStore};
use crate::power::{Power, Reading, Source};

const CALL_FOR: Duration = Duration::from_secs(5);

// --- The file manager --------------------------------------------------------------------------

/// `org.freedesktop.FileManager1.ShowItems`: the file selected in its folder (Nautilus, Dolphin,
/// Nemo and others). False when no file manager answers.
pub fn show_items(path: &Path) -> bool {
    let Ok(url) = url::Url::from_file_path(path) else { return false };
    let Ok(bus) = Connection::new_session() else { return false };
    let proxy = bus.with_proxy("org.freedesktop.FileManager1", "/org/freedesktop/FileManager1", CALL_FOR);
    proxy.method_call::<(), _, _, _>("org.freedesktop.FileManager1", "ShowItems", (vec![url.to_string()], "")).is_ok()
}

// --- The tray ----------------------------------------------------------------------------------

/// The AppIndicator libraries the tray loads, newest first.
const INDICATOR_LIBRARIES: [&str; 2] = ["libayatana-appindicator3.so.1", "libappindicator3.so.1"];

/// Whether the tray can show the app: an AppIndicator library to load, and a desktop that shows
/// indicators (a `StatusNotifierWatcher` on the session bus: KDE, Cinnamon, Xfce, and GNOME with
/// the AppIndicator extension, which Ubuntu turns on).
pub fn tray_available() -> bool {
    let library = INDICATOR_LIBRARIES.iter().any(|name| unsafe { libloading::Library::new(name) }.is_ok());
    library && name_has_owner("org.kde.StatusNotifierWatcher")
}

fn name_has_owner(name: &str) -> bool {
    let Ok(bus) = Connection::new_session() else { return false };
    let proxy = bus.with_proxy("org.freedesktop.DBus", "/org/freedesktop/DBus", CALL_FOR);
    proxy.method_call::<(bool,), _, _, _>("org.freedesktop.DBus", "NameHasOwner", (name,)).is_ok_and(|(owned,)| owned)
}

// --- Saved sign-ins: the Secret Service --------------------------------------------------------

/// The sentence shown once when no keyring answers.
pub const NO_KEYRING: &str =
    "No keyring is running, so Otterflo can't save your sign-in and you'll sign in again next time. Install GNOME Keyring or KWallet to stay signed in.";

/// Tokens in the Secret Service's default collection, one item per account, found by the
/// attributes `service` (`com.otterflo.desktop.session`) and `account` (the user id), as libsecret
/// stores them. Without a keyring (a bare window manager, a server), tokens stay in memory for this
/// session and the person is told once.
pub struct SecretService {
    service: &'static str,
    memory: MemoryStore,
    warned: AtomicBool,
    warn: Box<dyn Fn(&str) + Send + Sync>,
}

type Secret = (ObjectPath<'static>, Vec<u8>, Vec<u8>, String);

impl SecretService {
    pub fn new(service: &'static str, warn: impl Fn(&str) + Send + Sync + 'static) -> Self {
        Self { service, memory: MemoryStore::default(), warned: AtomicBool::new(false), warn: Box::new(warn) }
    }

    fn attributes<'a>(&'a self, account: &'a str) -> HashMap<&'a str, &'a str> {
        HashMap::from([("service", self.service), ("account", account), ("application", "otterflo")])
    }

    fn no_keyring(&self, error: &anyhow::Error) {
        tracing::warn!("secret service: {error}");
        if !self.warned.swap(true, Ordering::SeqCst) {
            (self.warn)(NO_KEYRING);
        }
    }

    /// The bus, a plain session (the bus is local, so the secret needs no second encryption), and
    /// the items for `account`, unlocked.
    fn open(&self, account: &str) -> anyhow::Result<(Connection, ObjectPath<'static>, Vec<ObjectPath<'static>>)> {
        let bus = Connection::new_session()?;
        let service = bus.with_proxy("org.freedesktop.secrets", "/org/freedesktop/secrets", CALL_FOR);
        let (_, session): (Variant<Box<dyn RefArg>>, ObjectPath<'static>) =
            service.method_call("org.freedesktop.Secret.Service", "OpenSession", ("plain", Variant(Box::new(String::new()) as Box<dyn RefArg>)))?;
        let (unlocked, locked): (Vec<ObjectPath<'static>>, Vec<ObjectPath<'static>>) =
            service.method_call("org.freedesktop.Secret.Service", "SearchItems", (self.attributes(account),))?;
        let mut items = unlocked;
        if !locked.is_empty() {
            items.extend(unlock(&bus, locked)?);
        }
        Ok((bus, session, items))
    }

    fn get_from_keyring(&self, account: &str) -> anyhow::Result<Option<String>> {
        let (bus, session, items) = self.open(account)?;
        let Some(item) = items.into_iter().next() else { return Ok(None) };
        let proxy = bus.with_proxy("org.freedesktop.secrets", item, CALL_FOR);
        let (secret,): (Secret,) = proxy.method_call("org.freedesktop.Secret.Item", "GetSecret", (session,))?;
        Ok(Some(String::from_utf8(secret.2)?))
    }

    fn set_in_keyring(&self, account: &str, label: &str, token: &str) -> anyhow::Result<()> {
        let (bus, session, _) = self.open(account)?;
        let collection = bus.with_proxy("org.freedesktop.secrets", "/org/freedesktop/secrets/aliases/default", CALL_FOR);
        let attributes: HashMap<String, String> = self.attributes(account).into_iter().map(|(key, value)| (key.to_string(), value.to_string())).collect();
        let properties: HashMap<&str, Variant<Box<dyn RefArg>>> = HashMap::from([
            ("org.freedesktop.Secret.Item.Label", Variant(Box::new(label.to_string()) as Box<dyn RefArg>)),
            ("org.freedesktop.Secret.Item.Attributes", Variant(Box::new(attributes) as Box<dyn RefArg>)),
        ]);
        let secret: Secret = (session, Vec::new(), token.as_bytes().to_vec(), "text/plain".to_string());
        let (_, prompt): (ObjectPath<'static>, ObjectPath<'static>) =
            collection.method_call("org.freedesktop.Secret.Collection", "CreateItem", (properties, secret, true))?;
        if &*prompt != "/" {
            complete_prompt(&bus, prompt)?;
        }
        Ok(())
    }

    fn delete_from_keyring(&self, account: &str) -> anyhow::Result<()> {
        let (bus, _, items) = self.open(account)?;
        for item in items {
            let proxy = bus.with_proxy("org.freedesktop.secrets", item, CALL_FOR);
            let (prompt,): (ObjectPath<'static>,) = proxy.method_call("org.freedesktop.Secret.Item", "Delete", ())?;
            if &*prompt != "/" {
                complete_prompt(&bus, prompt)?;
            }
        }
        Ok(())
    }
}

/// Unlocks `items`, asking the person through the keyring's own prompt when it needs one.
fn unlock(bus: &Connection, items: Vec<ObjectPath<'static>>) -> anyhow::Result<Vec<ObjectPath<'static>>> {
    let service = bus.with_proxy("org.freedesktop.secrets", "/org/freedesktop/secrets", CALL_FOR);
    let (unlocked, prompt): (Vec<ObjectPath<'static>>, ObjectPath<'static>) = service.method_call("org.freedesktop.Secret.Service", "Unlock", (items.clone(),))?;
    if &*prompt == "/" {
        return Ok(unlocked);
    }
    complete_prompt(bus, prompt)?;
    Ok(items)
}

/// Shows the keyring's prompt and waits up to two minutes for the person's answer.
fn complete_prompt(bus: &Connection, prompt: ObjectPath<'static>) -> anyhow::Result<()> {
    use dbus::message::MatchRule;
    let (done, answered) = mpsc::channel::<bool>();
    let rule = MatchRule::new_signal("org.freedesktop.Secret.Prompt", "Completed").with_path(prompt.clone());
    let token = bus.add_match(rule, move |(dismissed, _): (bool, Variant<Box<dyn RefArg>>), _, _| {
        let _ = done.send(!dismissed);
        false
    })?;
    let proxy = bus.with_proxy("org.freedesktop.secrets", prompt, CALL_FOR);
    proxy.method_call::<(), _, _, _>("org.freedesktop.Secret.Prompt", "Prompt", ("",))?;
    let deadline = std::time::Instant::now() + Duration::from_secs(120);
    let answer = loop {
        bus.process(Duration::from_millis(250))?;
        if let Ok(answer) = answered.try_recv() {
            break answer;
        }
        if std::time::Instant::now() > deadline {
            break false;
        }
    };
    let _ = bus.remove_match(token);
    anyhow::ensure!(answer, "the keyring stayed locked");
    Ok(())
}

impl SecretStore for SecretService {
    fn get(&self, account: &str) -> anyhow::Result<Option<String>> {
        if let Some(token) = self.memory.get(account)? {
            return Ok(Some(token));
        }
        match self.get_from_keyring(account) {
            Ok(found) => Ok(found),
            Err(error) => {
                self.no_keyring(&error);
                Ok(None)
            }
        }
    }

    fn set(&self, account: &str, label: &str, token: &str) -> anyhow::Result<()> {
        match self.set_in_keyring(account, label, token) {
            Ok(()) => self.memory.delete(account),
            Err(error) => {
                self.no_keyring(&error);
                self.memory.set(account, label, token)
            }
        }
    }

    fn delete(&self, account: &str) -> anyhow::Result<()> {
        self.memory.delete(account)?;
        if let Err(error) = self.delete_from_keyring(account) {
            self.no_keyring(&error);
        }
        Ok(())
    }
}

// --- Notifications -----------------------------------------------------------------------------

/// What the notifications thread is asked to do.
struct Show {
    id: String,
    title: String,
    body: String,
    answer: tokio::sync::oneshot::Sender<Result<(), String>>,
}

static SHOW: OnceLock<Mutex<mpsc::Sender<Show>>> = OnceLock::new();

/// `org.freedesktop.Notifications` from one thread that owns the session bus connection: it posts
/// each notice (replacing the one still showing with the same id) and hears clicks
/// (`ActionInvoked` with the `default` action), which go to `on_click` with the page's id.
pub fn start_notifications(on_click: Box<dyn Fn(String) + Send + Sync>) {
    let (send, receive) = mpsc::channel::<Show>();
    if SHOW.set(Mutex::new(send)).is_err() {
        return;
    }
    let _ = std::thread::Builder::new().name("otterflo-notifications".into()).spawn(move || notifications_thread(receive, on_click));
}

fn notifications_thread(asks: mpsc::Receiver<Show>, on_click: Box<dyn Fn(String) + Send + Sync>) {
    use dbus::message::MatchRule;
    let bus = match Connection::new_session() {
        Ok(bus) => bus,
        Err(error) => {
            tracing::warn!("notifications: no session bus: {error}");
            for ask in asks {
                let _ = ask.answer.send(Err("no session bus".into()));
            }
            return;
        }
    };
    // The server's ids, by the page's id, and back.
    let shown: std::sync::Arc<Mutex<HashMap<u32, String>>> = Default::default();
    let mut ids: HashMap<String, u32> = HashMap::new();
    let clicks = shown.clone();
    let rule = MatchRule::new_signal("org.freedesktop.Notifications", "ActionInvoked");
    let _ = bus.add_match(rule, move |(server_id, action): (u32, String), _, _| {
        if action == "default"
            && let Some(id) = clicks.lock().unwrap().get(&server_id).cloned()
        {
            on_click(id);
        }
        true
    });
    loop {
        match asks.recv_timeout(Duration::from_millis(250)) {
            Ok(ask) => {
                let replaces = ids.get(&ask.id).copied().unwrap_or(0);
                let proxy = bus.with_proxy("org.freedesktop.Notifications", "/org/freedesktop/Notifications", CALL_FOR);
                let hints: HashMap<&str, Variant<Box<dyn RefArg>>> = HashMap::from([("desktop-entry", Variant(Box::new("otterflo".to_string()) as Box<dyn RefArg>))]);
                let posted: Result<(u32,), _> = proxy.method_call(
                    "org.freedesktop.Notifications",
                    "Notify",
                    ("Otterflo", replaces, "otterflo", ask.title.as_str(), ask.body.as_str(), vec!["default", "Open"], hints, -1i32),
                );
                let answer = match posted {
                    Ok((server_id,)) => {
                        ids.insert(ask.id.clone(), server_id);
                        shown.lock().unwrap().insert(server_id, ask.id);
                        Ok(())
                    }
                    Err(error) => Err(error.to_string()),
                };
                let _ = ask.answer.send(answer);
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => return,
        }
        let _ = bus.process(Duration::from_millis(0));
    }
}

/// Posts `notice`: `unavailable` when no notification server runs.
pub async fn show_notification(notice: &crate::notifications::Notice) -> crate::state::BridgeResult<()> {
    use crate::state::BridgeError;
    let unavailable = || BridgeError::new("unavailable", "This desktop shows no notifications.");
    let (answer, answered) = tokio::sync::oneshot::channel();
    let ask = Show { id: notice.id.clone(), title: notice.title.clone(), body: notice.body.clone(), answer };
    SHOW.get().ok_or_else(unavailable)?.lock().unwrap().send(ask).map_err(|_| unavailable())?;
    match tokio::time::timeout(Duration::from_secs(10), answered).await {
        Ok(Ok(Ok(()))) => Ok(()),
        Ok(Ok(Err(error))) => {
            tracing::warn!("notifications: {error}");
            Err(unavailable())
        }
        _ => Err(BridgeError::new("failed", "The notification server didn't answer.")),
    }
}

/// A notice from the app itself (no page asked), such as [`NO_KEYRING`].
pub fn tell(title: &str, body: &str) {
    let notice = crate::notifications::Notice { id: "otterflo:app".into(), title: title.into(), body: body.into() };
    tauri::async_runtime::spawn(async move {
        let _ = show_notification(&notice).await;
    });
}

// --- Keeping the computer awake ----------------------------------------------------------------

/// systemd-logind's `Inhibit("idle:sleep", …, "block")` on the system bus: the computer doesn't
/// idle or suspend while the returned descriptor is open. Each hold is a thread that keeps it open
/// until released or until its backstop passes. Best effort: without logind (or when the desktop
/// refuses), runs go on and the computer may sleep.
#[derive(Default)]
pub struct Logind {
    holds: Mutex<HashMap<u32, mpsc::Sender<()>>>,
    next: Mutex<u32>,
}

impl Power for Logind {
    fn read(&self) -> Reading {
        read_power(Path::new("/sys/class/power_supply"))
    }

    fn hold(&self, name: &str, reason: &str, timeout: Duration) -> Result<u32, String> {
        let bus = Connection::new_system().map_err(|error| error.to_string())?;
        let proxy = bus.with_proxy("org.freedesktop.login1", "/org/freedesktop/login1", CALL_FOR);
        let (fd,): (dbus::arg::OwnedFd,) =
            proxy.method_call("org.freedesktop.login1.Manager", "Inhibit", ("idle:sleep", name, reason, "block")).map_err(|error| error.to_string())?;
        let (release, released) = mpsc::channel::<()>();
        std::thread::Builder::new()
            .name("otterflo-keep-awake".into())
            .spawn(move || {
                let _ = released.recv_timeout(timeout);
                drop(fd);
            })
            .map_err(|error| error.to_string())?;
        let id = {
            let mut next = self.next.lock().unwrap();
            *next += 1;
            *next
        };
        self.holds.lock().unwrap().insert(id, release);
        Ok(id)
    }

    fn release(&self, id: u32) {
        if let Some(release) = self.holds.lock().unwrap().remove(&id) {
            let _ = release.send(());
        }
    }
}

/// The power source from `/sys/class/power_supply`: on mains when a `Mains` or `USB` supply is
/// online, or when there is no battery at all (a desktop); the first battery's `capacity`.
pub fn read_power(root: &Path) -> Reading {
    let read = |path: PathBuf| std::fs::read_to_string(path).map(|text| text.trim().to_string()).unwrap_or_default();
    let mut mains_online = false;
    let mut battery = None;
    let mut has_battery = false;
    let Ok(entries) = std::fs::read_dir(root) else { return Reading { source: Source::Ac, battery_percent: None } };
    let mut supplies: Vec<PathBuf> = entries.flatten().map(|entry| entry.path()).collect();
    supplies.sort();
    for supply in supplies {
        match read(supply.join("type")).as_str() {
            "Mains" | "USB" => mains_online |= read(supply.join("online")) == "1",
            "Battery" if read(supply.join("scope")) != "Device" => {
                has_battery = true;
                if battery.is_none() {
                    battery = read(supply.join("capacity")).parse::<u8>().ok().filter(|percent| *percent <= 100);
                }
            }
            _ => {}
        }
    }
    let source = if mains_online || !has_battery { Source::Ac } else { Source::Battery };
    Reading { source, battery_percent: battery }
}

// --- The folder picker -------------------------------------------------------------------------

/// GTK's folder chooser (through the desktop portal when there is one, so it is the desktop's own),
/// starting at `start`. On the main thread, where GTK runs.
pub fn pick(start: Option<&Path>, what: crate::folders::picker::Pick) -> Option<PathBuf> {
    use gtk::prelude::*;
    let folder = what == crate::folders::picker::Pick::WorkspaceFolder;
    let action = if folder { gtk::FileChooserAction::SelectFolder } else { gtk::FileChooserAction::Open };
    let dialog = gtk::FileChooserNative::new(Some(what.title()), None::<&gtk::Window>, action, Some("Choose"), Some("Cancel"));
    dialog.set_create_folders(folder);
    dialog.set_show_hidden(!folder);
    if let Some(start) = start {
        let _ = dialog.set_current_folder(start);
    }
    let response = dialog.run();
    let picked = (response == gtk::ResponseType::Accept).then(|| dialog.filename()).flatten();
    dialog.destroy();
    picked
}

// --- Start at login: XDG autostart -------------------------------------------------------------

/// `~/.config/autostart/otterflo.desktop` (`$XDG_CONFIG_HOME`), starting the app with
/// `--background`: GNOME, KDE, Xfce and the others read it at login.
pub struct Autostart {
    pub file: PathBuf,
}

impl Autostart {
    pub fn new(home: &Path) -> Self {
        let config = std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).filter(|dir| dir.is_absolute()).unwrap_or_else(|| home.join(".config"));
        Self { file: config.join("autostart").join("otterflo.desktop") }
    }
}

/// The desktop entry: `Exec` with the app's path quoted as the spec says.
pub fn autostart_entry(app: &Path) -> String {
    let quoted: String = app.display().to_string().chars().flat_map(|c| if matches!(c, '"' | '`' | '$' | '\\') { vec!['\\', c] } else { vec![c] }).collect();
    format!(
        "[Desktop Entry]\nType=Application\nName=Otterflo\nComment=Keeps your Otterflo workspace folders in sync\nExec=\"{quoted}\" {}\nIcon=otterflo-desktop\nTerminal=false\nX-GNOME-Autostart-enabled=true\n",
        crate::platform::login::BACKGROUND_ARG
    )
}

impl crate::platform::login::StartAtLogin for Autostart {
    fn enabled(&self) -> bool {
        self.file.is_file()
    }

    fn set(&self, on: bool, app: &Path) -> anyhow::Result<()> {
        if on {
            crate::files::write_atomic(&self.file, autostart_entry(app).as_bytes(), Some(0o644))
        } else {
            match std::fs::remove_file(&self.file) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.into()),
                _ => Ok(()),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn supply(root: &Path, name: &str, files: &[(&str, &str)]) {
        let dir = root.join(name);
        std::fs::create_dir_all(&dir).unwrap();
        for (file, text) in files {
            std::fs::write(dir.join(file), format!("{text}\n")).unwrap();
        }
    }

    #[test]
    fn reads_the_power_source() {
        let dir = tempfile::tempdir().unwrap();
        // A desktop: no battery, so always on mains.
        assert_eq!(read_power(dir.path()), Reading { source: Source::Ac, battery_percent: None });
        supply(dir.path(), "BAT0", &[("type", "Battery"), ("capacity", "64")]);
        supply(dir.path(), "AC", &[("type", "Mains"), ("online", "0")]);
        // A mouse's battery doesn't count.
        supply(dir.path(), "hidpp_battery_0", &[("type", "Battery"), ("scope", "Device"), ("capacity", "5")]);
        assert_eq!(read_power(dir.path()), Reading { source: Source::Battery, battery_percent: Some(64) });
        supply(dir.path(), "AC", &[("type", "Mains"), ("online", "1")]);
        assert_eq!(read_power(dir.path()), Reading { source: Source::Ac, battery_percent: Some(64) });
    }

    #[test]
    fn the_autostart_entry_quotes_the_path() {
        let entry = autostart_entry(Path::new("/home/alex/Apps/Otterflo \"new\".AppImage"));
        assert!(entry.contains("Exec=\"/home/alex/Apps/Otterflo \\\"new\\\".AppImage\" --background\n"), "{entry}");
        let dir = tempfile::tempdir().unwrap();
        let autostart = Autostart { file: dir.path().join("autostart/otterflo.desktop") };
        use crate::platform::login::StartAtLogin;
        assert!(!autostart.enabled());
        autostart.set(true, Path::new("/usr/bin/otterflo-desktop")).unwrap();
        assert!(autostart.enabled());
        autostart.set(false, Path::new("/usr/bin/otterflo-desktop")).unwrap();
        assert!(!autostart.enabled());
        autostart.set(false, Path::new("/usr/bin/otterflo-desktop")).unwrap();
    }

    #[test]
    fn without_a_keyring_tokens_stay_in_memory_and_the_person_is_told_once() {
        // No session bus in the test's environment: the store falls back.
        // SAFETY: tests in this module don't read the variable from other threads.
        unsafe { std::env::set_var("DBUS_SESSION_BUS_ADDRESS", "unix:path=/nonexistent/otterflo-test-bus") };
        let told = std::sync::Arc::new(Mutex::new(Vec::new()));
        let heard = told.clone();
        let store = SecretService::new("com.otterflo.desktop.test", move |line| heard.lock().unwrap().push(line.to_string()));
        store.set("u1", "Otterflo test", "ofd_secret").unwrap();
        assert_eq!(store.get("u1").unwrap().as_deref(), Some("ofd_secret"));
        store.delete("u1").unwrap();
        assert_eq!(store.get("u1").unwrap(), None);
        assert_eq!(told.lock().unwrap().as_slice(), [NO_KEYRING.to_string()]);
    }
}
