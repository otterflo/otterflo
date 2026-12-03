//! The menu bar extra (D12): the otter in the menu bar. A click shows the panel (src/windows.rs,
//! the web app's `/desktop/menu-bar`); a right-click shows a short native menu, which works even
//! when the panel's page can't load.

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Manager};

use crate::drive_host::SyncState;
use crate::windows;

pub fn create(app: &App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Otterflo", true, Some("CmdOrCtrl+O"))?;
    let settings = MenuItem::with_id(app, "settings", "Drives and settings…", true, Some("CmdOrCtrl+,"))?;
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
    let mut items: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = vec![&open, &settings];
    if let Some(update) = &update {
        items.push(update);
    }
    items.extend([&separator as &dyn tauri::menu::IsMenuItem<tauri::Wry>, &quit]);
    let menu = Menu::with_items(app, &items)?;
    // A template image (L-IO-10's menu bar template): black, the shape in alpha, so macOS tints it
    // for light, dark and highlighted menu bars. The mark is 16 pt tall with 1 pt above and below,
    // since the menu bar draws the image 18 pt tall; the @2x file, which macOS scales for 1x screens.
    let icon = Image::from_bytes(include_bytes!("../icons/tray@2x.png"))?;
    TrayIconBuilder::with_id("otterflo")
        .icon(icon)
        .icon_as_template(true)
        .tooltip("Otterflo")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => windows::focus_main(app),
            "settings" => {
                windows::focus_main(app);
                if let Some(state) = app.try_state::<crate::state::AppState>() {
                    state.notify(crate::state::Change::Navigate { page: "drives".into() });
                }
            }
            crate::updates::MENU_ID => crate::updates::chosen(app),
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
