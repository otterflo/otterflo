//! The menu bar extra (D12): the otter in the menu bar. A click shows the panel (src/windows.rs,
//! the web app's `/desktop/menu-bar`); a right-click shows a short native menu, which works even
//! when the panel's page can't load.
//!
//! On Windows the otter is in the taskbar's notification area, and the same. On Linux it is an
//! AppIndicator, which shows only the menu (indicators get no clicks), so the menu is the way in;
//! without one (`platform::tray_available`) there is no tray, and the workbench stays in the
//! taskbar. Windows and Linux add "Open at login" (`platform::login`).

use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Manager};

use crate::drive_host::SyncState;
use crate::windows;

/// "Open at login"'s id (Windows, Linux).
const LOGIN_ID: &str = "open-at-login";

pub fn create(app: &App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Otterflo", true, Some("CmdOrCtrl+O"))?;
    let settings_label = if crate::platform::OS.drives() { "Drives and settings…" } else { "Folders and settings…" };
    let settings = MenuItem::with_id(app, "settings", settings_label, true, Some("CmdOrCtrl+,"))?;
    let quit = MenuItem::with_id(app, "quit", "Quit Otterflo", true, Some("CmdOrCtrl+Q"))?;
    let separator = PredefinedMenuItem::separator(app)?;
    // Where updates are (src/updates.rs), in builds that look for them.
    let update = match app.try_state::<crate::updates::Updates>() {
        Some(updates) if updates.enabled() => {
            let (text, enabled) = crate::updates::label(&updates.phase());
            let item = MenuItem::with_id(app, crate::updates::MENU_ID, text, enabled, None::<&str>)?;
            updates.set_item(item.clone());
            Some(item)
        }
        _ => None,
    };
    // Windows and Linux: start at login, as a check item.
    let home = app.try_state::<crate::state::AppState>().map(|state| state.config.home.clone()).unwrap_or_default();
    let at_login = match crate::platform::login::for_this_os(&home) {
        Some(login) => Some(CheckMenuItem::with_id(app, LOGIN_ID, "Open at login", true, login.enabled(), None::<&str>)?),
        None => None,
    };
    let mut items: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = vec![&open, &settings];
    if let Some(update) = &update {
        items.push(update);
    }
    if let Some(at_login) = &at_login {
        items.push(at_login);
    }
    // Windows and Linux have no menu bar: View's zoom items are here (src/zoom.rs; the keys work
    // in every window). The app's own handler hears them (src/lib.rs).
    let view = if cfg!(target_os = "macos") {
        None
    } else {
        Some(Submenu::with_items(
            app,
            "View",
            true,
            &[
                &MenuItem::with_id(app, crate::zoom::MENU_IN, "Zoom In", true, Some("CmdOrCtrl+="))?,
                &MenuItem::with_id(app, crate::zoom::MENU_OUT, "Zoom Out", true, Some("CmdOrCtrl+-"))?,
                &MenuItem::with_id(app, crate::zoom::MENU_ACTUAL, "Actual Size", true, Some("CmdOrCtrl+0"))?,
            ],
        )?)
    };
    if let Some(view) = &view {
        items.push(view);
    }
    items.extend([&separator as &dyn tauri::menu::IsMenuItem<tauri::Wry>, &quit]);
    let menu = Menu::with_items(app, &items)?;
    // macOS tints the black template and scales its canvas to 18 pt tall. Keep the visible face
    // about 19 × 12 pt with 3 pt of transparent space above and below, including on 1x screens.
    // Windows' and Linux's trays show the app's own icon, in color: a template would be black on a
    // dark taskbar.
    let icon = if cfg!(target_os = "macos") { Image::from_bytes(include_bytes!("../icons/tray@2x.png"))? } else { Image::from_bytes(include_bytes!("../icons/32x32.png"))? };
    let login_item = at_login.clone();
    TrayIconBuilder::with_id("otterflo")
        .icon(icon)
        .icon_as_template(cfg!(target_os = "macos"))
        .tooltip("Otterflo")
        .menu(&menu)
        // Linux's indicators show only the menu, on any click.
        .show_menu_on_left_click(cfg!(target_os = "linux"))
        .on_menu_event(move |app, event| match event.id().as_ref() {
            "open" => windows::focus_main(app),
            "settings" => {
                windows::focus_main(app);
                if let Some(state) = app.try_state::<crate::state::AppState>() {
                    state.notify(crate::state::Change::Navigate { page: "drives".into() });
                }
            }
            crate::updates::MENU_ID => crate::updates::chosen(app),
            LOGIN_ID => {
                let home = app.try_state::<crate::state::AppState>().map(|state| state.config.home.clone()).unwrap_or_default();
                if let (Some(login), Some(app_path)) = (crate::platform::login::for_this_os(&home), crate::platform::login::app_path()) {
                    let on = !login.enabled();
                    if let Err(error) = login.set(on, &app_path) {
                        tracing::warn!("start at login: {error}");
                    }
                    if let Some(item) = &login_item {
                        let _ = item.set_checked(login.enabled());
                    }
                }
            }
            // A downloaded update goes in place first.
            "quit" => crate::updates::quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, rect, .. } = event {
                windows::toggle_menu_bar(tray.app_handle(), rect);
            }
        })
        .build(app)?;
    Ok(())
}

/// Debug builds: `OTTERFLO_OPEN_MENU_BAR=1` opens the panel once at start, through the same code
/// as a click on the otter, for screenshots without moving anyone's pointer.
#[cfg(debug_assertions)]
pub fn open_at_start(app: &tauri::AppHandle) {
    if std::env::var("OTTERFLO_OPEN_MENU_BAR").as_deref() != Ok("1") {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(3)).await;
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(Ok(Some(rect))) = handle.tray_by_id("otterflo").map(|tray| tray.rect()) {
                windows::toggle_menu_bar(&handle, rect);
            }
        });
    });
}

/// The otter's tooltip: the panel's first line (D12), for every drive and workspace folder.
pub fn tooltip(states: &[(SyncState, u32)]) -> String {
    let line = if states.is_empty() {
        return "Otterflo".into();
    } else if states.iter().all(|(state, _)| *state == SyncState::Paused) {
        "Syncing paused".to_string()
    } else {
        let pending: u32 = states.iter().map(|(_, pending)| pending).sum();
        if pending > 0 {
            format!("Syncing {pending} {}", if pending == 1 { "file" } else { "files" })
        } else if states.iter().any(|(state, _)| *state == SyncState::Syncing) {
            "Syncing".into()
        } else if states.iter().any(|(state, _)| *state == SyncState::Offline) {
            "Offline, waiting to sync".into()
        } else if states.iter().any(|(state, _)| *state == SyncState::Error) {
            "Some files can\u{2019}t sync".into()
        } else {
            "All files synced".into()
        }
    };
    format!("Otterflo: {line}")
}

/// Keeps the tooltip current, every 10 seconds.
pub fn keep_status(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut shown = String::new();
        loop {
            if let Some(state) = app.try_state::<crate::state::AppState>()
                && let Ok(statuses) = state.sync_status(None).await
            {
                let text = tooltip(&statuses.iter().map(|status| (status.state, status.pending)).collect::<Vec<_>>());
                if text != shown
                    && let Some(tray) = app.tray_by_id("otterflo")
                    && tray.set_tooltip(Some(&text)).is_ok()
                {
                    shown = text;
                }
            }
            tokio::time::sleep(std::time::Duration::from_secs(10)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn menu_bar_templates_are_the_logo_in_one_color_with_its_eye_cut_out() {
        for (bytes, scale, eye) in [(include_bytes!("../icons/tray.png").as_slice(), 1, (6, 3)), (include_bytes!("../icons/tray@2x.png").as_slice(), 2, (13, 6))] {
            let icon = Image::from_bytes(bytes).unwrap();
            assert_eq!((icon.width(), icon.height()), (20 * scale, 18 * scale));
            let pixels = icon.rgba().as_chunks::<4>().0;
            // The system colors a template by its alpha alone.
            assert!(pixels.iter().all(|pixel| pixel[..3] == [0, 0, 0]));

            // The same room above it as below it.
            let mut rows = pixels.chunks_exact(icon.width() as usize).map(|row| row.iter().any(|pixel| pixel[3] > 0));
            assert_eq!(rows.position(|visible| visible), Some(scale as usize));
            assert_eq!(rows.rev().position(|visible| visible), Some(scale as usize));

            // The eye is a hole, with solid fur to its left.
            let alpha = |x: u32, y: u32| pixels[(y * icon.width() + x) as usize][3];
            assert!(alpha(eye.0, eye.1) == 0, "missing eye at {scale}x");
            assert_eq!(alpha(eye.0 - 3 * scale, eye.1), 255);
        }
    }

    #[test]
    fn the_tooltip_says_what_sync_is_doing() {
        assert_eq!(tooltip(&[]), "Otterflo");
        assert_eq!(tooltip(&[(SyncState::Synced, 0), (SyncState::Synced, 0)]), "Otterflo: All files synced");
        assert_eq!(tooltip(&[(SyncState::Synced, 0), (SyncState::Syncing, 3)]), "Otterflo: Syncing 3 files");
        assert_eq!(tooltip(&[(SyncState::Syncing, 1)]), "Otterflo: Syncing 1 file");
        assert_eq!(tooltip(&[(SyncState::Paused, 0)]), "Otterflo: Syncing paused");
        assert_eq!(tooltip(&[(SyncState::Offline, 0), (SyncState::Synced, 0)]), "Otterflo: Offline, waiting to sync");
        assert_eq!(tooltip(&[(SyncState::Error, 0)]), "Otterflo: Some files can\u{2019}t sync");
    }
}
