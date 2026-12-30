//! The workbench window (D10, D11) and the menu bar extra's panel (D12). Both load the web app
//! from the configured address and never leave it: links elsewhere open in the default browser.

use tauri::webview::{NewWindowResponse, PermissionKind, PermissionResponse};
#[cfg(target_os = "macos")]
use tauri::TitleBarStyle;
use tauri::{AppHandle, LogicalPosition, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use url::Url;

use crate::bridge;
use crate::config::Config;

pub const MAIN: &str = "main";
pub const MENU_BAR: &str = "menu-bar";

/// The menu bar extra's panel, in points (D12: 360 wide; the page sizes its height).
pub const MENU_BAR_SIZE: (f64, f64) = (360.0, 420.0);

/// How high a page's top row is in the Mac app, in points. The page hears it from here
/// (`window.otterfloDesktopShell.topRow`, src/bridge.js), because the web app and this app are updated
/// at different times: a page draws the row this app's traffic lights stand in the middle of.
pub const TOP_ROW: u32 = 40;

/// How far the traffic lights' middle is under the y they are placed at: that y is where AppKit's
/// title bar container ends below the buttons, not their middle (measured 2026-12-04).
#[cfg(target_os = "macos")]
const LIGHTS_CENTER: f64 = 2.5;

/// Opens a link in the person's default browser.
///
/// Debug builds only: `OTTERFLO_OPEN_WITH=<program>` runs that program with the link instead, so
/// a test can sign in with a browser of its own rather than the person's.
pub fn open_external(url: &str) -> anyhow::Result<()> {
    let parsed = Url::parse(url)?;
    anyhow::ensure!(matches!(parsed.scheme(), "http" | "https" | "mailto"), "Only web links open in the browser.");
    #[cfg(debug_assertions)]
    if let Some(program) = std::env::var_os("OTTERFLO_OPEN_WITH").filter(|program| !program.is_empty()) {
        crate::platform::std_command(program).arg(parsed.as_str()).spawn()?;
        return Ok(());
    }
    crate::platform::open_url(parsed.as_str())?;
    Ok(())
}

/// Whether a page may load in the app's windows: the web app's own origin only.
pub fn allowed(config: &Config, url: &Url) -> bool {
    url.origin() == config.web_url.origin() || url.scheme() == "about" || url.scheme() == "tauri"
}

/// What a page in the app's windows may use, when it asks (`on_permission_request`): the web app's
/// own pages may record from the microphone, for dictation in the composer, without the web view's
/// own prompt (macOS still asks once for the app, with NSMicrophoneUsageDescription; Windows keeps
/// its own privacy settings). The microphone for anything else is refused. Every other permission
/// keeps the web view's own behavior.
pub fn permission(config: &Config, page: Option<&Url>, kind: PermissionKind) -> PermissionResponse {
    match kind {
        PermissionKind::Microphone if page.is_some_and(|url| url.origin() == config.web_url.origin()) => PermissionResponse::Allow,
        PermissionKind::Microphone => PermissionResponse::Deny,
        _ => PermissionResponse::Default,
    }
}

fn guarded<'a, R: Runtime>(builder: WebviewWindowBuilder<'a, R, AppHandle<R>>, config: &Config) -> WebviewWindowBuilder<'a, R, AppHandle<R>> {
    let nav_config = config.clone();
    let permission_config = config.clone();
    builder
        .initialization_script(bridge::script(&config.web_origin()))
        .on_navigation(move |url| {
            if allowed(&nav_config, url) {
                return true;
            }
            let _ = open_external(url.as_str());
            false
        })
        .on_new_window(|url, _features| {
            let _ = open_external(url.as_str());
            NewWindowResponse::Deny
        })
        // The web app takes dropped files itself (uploads), as it does in a browser.
        .disable_drag_drop_handler()
        .on_permission_request(move |webview, kind| permission(&permission_config, webview.url().ok().as_ref(), kind))
        .on_page_load(|window, payload| {
            tracing::debug!(window = window.label(), url = %payload.url(), event = ?payload.event(), "page load");
        })
}

/// The workbench: the web app with the Mac's traffic lights over the top of its left menu, in the
/// middle of the row of the panes' headers (D11; the web app has no title bar since 2026-12-08). On Windows
/// and Linux, the OS's own title bar above the web app.
pub fn create_main<R: Runtime>(app: &AppHandle<R>, config: &Config, path: &str) -> tauri::Result<WebviewWindow<R>> {
    create_main_shown(app, config, path, true)
}

/// [`create_main`], hidden when the app started at login (Windows and Linux: it waits in the tray).
pub fn create_main_shown<R: Runtime>(app: &AppHandle<R>, config: &Config, path: &str, visible: bool) -> tauri::Result<WebviewWindow<R>> {
    let url = config.web_page(path);
    let builder = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::External(url))
        .title("Otterflo")
        .inner_size(1440.0, 900.0)
        .min_inner_size(960.0, 600.0)
        .center()
        .visible(visible);
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(TitleBarStyle::Overlay)
        .hidden_title(true)
        // In the middle of the page's top row, 14 px from the left edge (D11;
        // apps/web/src/shell/window-chrome.tsx, TRAFFIC_LIGHTS).
        .traffic_light_position(LogicalPosition::new(14.0, f64::from(TOP_ROW) / 2.0 - LIGHTS_CENTER));
    let window = guarded(builder, config).build()?;
    zoom_as_set(app, &window);
    Ok(window)
}

/// A new window at this computer's zoom (src/zoom.rs).
fn zoom_as_set<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) {
    if let Some(zoom) = app.try_state::<crate::zoom::Zoom>() {
        let _ = window.set_zoom(f64::from(zoom.percent()) / 100.0);
    }
}

/// The menu bar extra's panel (D12): no frame, above other windows, hidden until the otter is clicked.
pub fn create_menu_bar<R: Runtime>(app: &AppHandle<R>, config: &Config) -> tauri::Result<WebviewWindow<R>> {
    let builder = WebviewWindowBuilder::new(app, MENU_BAR, WebviewUrl::External(config.web_page("/desktop/menu-bar")))
        .title("Otterflo")
        .inner_size(MENU_BAR_SIZE.0, MENU_BAR_SIZE.1)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        // macOS draws the shadow around the panel's rounded shape.
        .shadow(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .focused(false);
    let window = guarded(builder, config).build()?;
    zoom_as_set(app, &window);
    Ok(window)
}

pub fn focus_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    } else if let Some(state) = app.try_state::<crate::state::AppState>() {
        let path = if state.has_accounts() { "/" } else { "/desktop/setup" };
        if let Ok(window) = create_main(app, &state.config, path) {
            let _ = window.set_focus();
        }
    }
}

/// Loads a page of the web app in the workbench window.
pub fn show_page<R: Runtime>(app: &AppHandle<R>, path: &str) {
    let Some(state) = app.try_state::<crate::state::AppState>() else { return };
    match app.get_webview_window(MAIN) {
        Some(window) => {
            let _ = window.navigate(state.config.web_page(path));
            let _ = window.show();
            let _ = window.set_focus();
        }
        None => {
            let _ = create_main(app, &state.config, path);
        }
    }
}

/// Fits the panel's window to its content (the page measures itself), within reason.
pub fn resize_menu_bar<R: Runtime>(app: &AppHandle<R>, height: f64) {
    if let Some(window) = app.get_webview_window(MENU_BAR)
        && height.is_finite()
    {
        let _ = window.set_size(tauri::LogicalSize::new(MENU_BAR_SIZE.0, height.clamp(120.0, 720.0)));
    }
}

pub fn hide_menu_bar<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(MENU_BAR) {
        let _ = window.hide();
    }
}

/// Shows the panel under the otter in the menu bar, or hides it when it's showing.
pub fn toggle_menu_bar<R: Runtime>(app: &AppHandle<R>, icon: tauri::Rect) {
    let Some(window) = app.get_webview_window(MENU_BAR) else { return };
    if window.is_visible().unwrap_or(false) {
        let _ = window.hide();
        return;
    }
    let scale = window.scale_factor().unwrap_or(2.0);
    let icon_position = icon.position.to_logical::<f64>(scale);
    let icon_size = icon.size.to_logical::<f64>(scale);
    let width = MENU_BAR_SIZE.0;
    let mut x = icon_position.x + icon_size.width / 2.0 - width / 2.0;
    // Keep it on the screen the icon is on.
    if let Ok(Some(monitor)) = window.current_monitor().or_else(|_| window.primary_monitor()) {
        let origin = monitor.position().to_logical::<f64>(monitor.scale_factor());
        let size = monitor.size().to_logical::<f64>(monitor.scale_factor());
        x = x.clamp(origin.x + 8.0, origin.x + size.width - width - 8.0);
    }
    // Under the otter in the Mac's menu bar; above it in a taskbar at the bottom of the screen
    // (Windows' usual place).
    let mut y = icon_position.y + icon_size.height + 4.0;
    if let Ok(Some(monitor)) = window.current_monitor().or_else(|_| window.primary_monitor()) {
        let origin = monitor.position().to_logical::<f64>(monitor.scale_factor());
        let size = monitor.size().to_logical::<f64>(monitor.scale_factor());
        let height = window.outer_size().map(|size| size.to_logical::<f64>(scale).height).unwrap_or(MENU_BAR_SIZE.1);
        if icon_position.y > origin.y + size.height / 2.0 {
            y = (icon_position.y - height - 8.0).max(origin.y + 8.0);
        }
    }
    let _ = window.set_position(LogicalPosition::new(x, y));
    let _ = window.show();
    let _ = window.set_focus();
    // Fresh numbers each time it opens.
    let _ = window.eval(bridge::event_script(&crate::state::Change::Sync));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_web_app_s_origin_loads() {
        let mut config = Config::load().unwrap();
        config.web_url = Url::parse("http://app.otterflo.localhost:4300").unwrap();
        assert!(allowed(&config, &Url::parse("http://app.otterflo.localhost:4300/w/acme").unwrap()));
        assert!(!allowed(&config, &Url::parse("http://api.otterflo.localhost:4300/").unwrap()));
        assert!(!allowed(&config, &Url::parse("https://app.otterflo.localhost:4300/").unwrap()));
        assert!(!allowed(&config, &Url::parse("https://claude.com/").unwrap()));
    }

    #[test]
    fn only_the_web_app_s_pages_record_from_the_microphone() {
        let mut config = Config::load().unwrap();
        config.web_url = Url::parse("http://app.otterflo.localhost:4300").unwrap();
        let page = |url: &str| Url::parse(url).unwrap();
        let app = page("http://app.otterflo.localhost:4300/w/acme/chats/1");
        assert!(matches!(permission(&config, Some(&app), PermissionKind::Microphone), PermissionResponse::Allow));
        assert!(matches!(permission(&config, Some(&page("https://acme.example/")), PermissionKind::Microphone), PermissionResponse::Deny));
        assert!(matches!(permission(&config, Some(&page("https://app.otterflo.localhost:4300/")), PermissionKind::Microphone), PermissionResponse::Deny));
        assert!(matches!(permission(&config, None, PermissionKind::Microphone), PermissionResponse::Deny));
        // Everything else is the web view's own business, the camera included.
        assert!(matches!(permission(&config, Some(&app), PermissionKind::Camera), PermissionResponse::Default));
        assert!(matches!(permission(&config, Some(&app), PermissionKind::Notifications), PermissionResponse::Default));
    }
}
