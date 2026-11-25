//! The menu bar extra (D12): the otter in the menu bar. A click shows the panel (src/windows.rs,
//! the web app's `/desktop/menu-bar`); a right-click shows a short native menu, which works even
//! when the panel's page can't load.

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, Manager};

use crate::windows;

pub fn create(app: &App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Otterflo", true, Some("CmdOrCtrl+O"))?;
    let settings = MenuItem::with_id(app, "settings", "Drives and settings…", true, Some("CmdOrCtrl+,"))?;
    let quit = MenuItem::with_id(app, "quit", "Quit Otterflo", true, Some("CmdOrCtrl+Q"))?;
    let menu = Menu::with_items(app, &[&open, &settings, &PredefinedMenuItem::separator(app)?, &quit])?;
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
            "quit" => app.exit(0),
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
