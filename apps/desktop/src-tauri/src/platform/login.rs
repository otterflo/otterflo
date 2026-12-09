//! Start at login (Windows and Linux): the app starts in the tray when the person signs in to the
//! computer, so workspace folders keep syncing. On at the first start, like other sync apps; the
//! tray's "Open at login" turns it off and on. The Mac doesn't use it: System Settings › General
//! › Login Items is where Mac apps are started at login.

use std::path::{Path, PathBuf};

/// The argument the app is started with at login: it starts in the tray, without the workbench.
pub const BACKGROUND_ARG: &str = "--background";

/// Where the app is set to start at login, and the switch.
pub trait StartAtLogin: Send + Sync {
    fn enabled(&self) -> bool;
    /// On, starting `app` with [`BACKGROUND_ARG`]; or off.
    fn set(&self, on: bool, app: &Path) -> anyhow::Result<()>;
}

/// This OS's, or none (the Mac).
pub fn for_this_os(home: &Path) -> Option<Box<dyn StartAtLogin>> {
    #[cfg(windows)]
    {
        let _ = home;
        Some(Box::new(crate::platform::windows::RunKey))
    }
    #[cfg(target_os = "linux")]
    {
        Some(Box::new(crate::platform::linux::Autostart::new(home)))
    }
    #[cfg(target_os = "macos")]
    {
        let _ = home;
        None
    }
}

/// The app to start: the AppImage itself when it runs as one (its own binary is inside a mount
/// that goes when it quits), else this binary.
pub fn app_path() -> Option<PathBuf> {
    std::env::var_os("APPIMAGE").map(PathBuf::from).filter(|path| path.is_absolute()).or_else(|| std::env::current_exe().ok())
}

/// Whether the app was started at login (it then stays in the tray).
pub fn started_in_background(args: &[String]) -> bool {
    args.iter().any(|arg| arg == BACKGROUND_ARG)
}

/// At each start: the first time, turns start at login on (`login.json` in the app's data folder
/// remembers it was decided); later, while it is on, points it at where the app is now (an
/// AppImage the person moved).
pub fn settle(login: &dyn StartAtLogin, data_dir: &Path, app: &Path) {
    let decided = data_dir.join("login.json");
    if !decided.exists() {
        if let Err(error) = login.set(true, app) {
            tracing::warn!("start at login: {error}");
            return;
        }
        let _ = crate::files::write_private(&decided, br#"{"version":1,"decided":true}"#);
    } else if login.enabled()
        && let Err(error) = login.set(true, app)
    {
        tracing::warn!("start at login: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[derive(Default)]
    struct Fake {
        on: Mutex<Option<PathBuf>>,
    }

    impl StartAtLogin for Fake {
        fn enabled(&self) -> bool {
            self.on.lock().unwrap().is_some()
        }
        fn set(&self, on: bool, app: &Path) -> anyhow::Result<()> {
            *self.on.lock().unwrap() = on.then(|| app.to_path_buf());
            Ok(())
        }
    }

    #[test]
    fn on_at_first_start_then_the_persons_choice() {
        let dir = tempfile::tempdir().unwrap();
        let login = Fake::default();
        settle(&login, dir.path(), Path::new("/opt/Otterflo.AppImage"));
        assert!(login.enabled());
        // Turned off from the tray: it stays off.
        login.set(false, Path::new("/opt/Otterflo.AppImage")).unwrap();
        settle(&login, dir.path(), Path::new("/opt/Otterflo.AppImage"));
        assert!(!login.enabled());
        // On, and the AppImage moved: it follows.
        login.set(true, Path::new("/opt/Otterflo.AppImage")).unwrap();
        settle(&login, dir.path(), Path::new("/home/alex/Apps/Otterflo.AppImage"));
        assert_eq!(login.on.lock().unwrap().as_deref(), Some(Path::new("/home/alex/Apps/Otterflo.AppImage")));
    }

    #[test]
    fn knows_a_start_at_login() {
        assert!(started_in_background(&["otterflo-desktop".into(), "--background".into()]));
        assert!(!started_in_background(&["otterflo-desktop".into(), "otterflo://open?path=/w/acme".into()]));
    }
}
