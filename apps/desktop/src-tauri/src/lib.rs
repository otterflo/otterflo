//! Otterflo for macOS, Windows and Linux (contracts/desktop.md): the workbench in a window,
//! several accounts, the menu bar extra (the tray off the Mac), the bridge to the web UI and the
//! person's own Claude Code. What differs by OS is in `platform`.
//!
//! Hard rules, from the contract: no Claude sign-in anywhere, never touch Claude credentials,
//! never start work in the person's Claude Code.

pub mod accounts;
pub mod agent_files;
pub mod antigravity;
pub mod api;
pub mod bridge;
pub mod claude_code;
pub mod codex;
pub mod config;
pub mod deep_link;
pub mod drive_host;
pub mod drives;
pub mod favorites;
pub mod files;
pub mod folders;
/// What the app and the `otterflo-hook` helper agree on (apps/desktop/hook).
pub use otterflo_hook as hook_protocol;
pub mod hook_socket;
pub mod logs;
pub mod local_servers;
pub mod mac_runs;
pub mod mcp_socket;
pub mod notifications;
pub mod platform;
pub mod power;
pub mod private_files;
pub mod random;
pub mod state;
pub mod tray;
pub mod updates;
pub mod windows;
pub mod zoom;

use std::sync::Arc;

use tauri::ipc::CapabilityBuilder;
use tauri::{Manager, RunEvent, WindowEvent};
use tauri_plugin_deep_link::DeepLinkExt;

use crate::accounts::keychain::SecretStore;
use crate::deep_link::DeepLink;
use crate::config::Config;
use crate::drive_host::{DriveHost, StubDrives};
use crate::state::{AppState, Change};

/// An `otterflo://` link (src/deep_link.rs). Anything that doesn't check out is dropped quietly:
/// no dialog ever names an account or a drive a link asked for.
fn handle_deep_link(app: &tauri::AppHandle, raw: &str) {
    let Some(link) = deep_link::parse(raw) else {
        tracing::debug!("ignored a link");
        return;
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        match link {
            DeepLink::SignedIn { code, state: sent } => {
                if let Err(error) = state.finish_sign_in(&code, &sent).await {
                    tracing::warn!(code = error.code, "sign-in didn't finish: {}", error.message);
                }
                windows::focus_main(&app);
            }
            // Cancel in the browser: the sign-in waiting with that `state` ends quietly.
            DeepLink::SignInCanceled { state: sent } => {
                state.sign_in_canceled(&sent);
                windows::focus_main(&app);
            }
            DeepLink::Open { slug, path, user, workspace } => {
                let Some(user) = state.account_for_link(&slug, user.as_deref(), workspace.as_deref()) else { return };
                if state.active_account().is_some_and(|active| active.user_id != user) {
                    let _ = state.switch_account(&user);
                }
                windows::show_page(&app, &path);
            }
            DeepLink::ClaudeCode { user, workspace, node } => {
                if !state.open_from_link(&user, &workspace, node.as_deref()).await {
                    tracing::debug!("ignored an Open in Claude Code link");
                }
            }
        }
    });
}

/// Whether the tray shows the app (`platform::tray_available`): without one, closing the
/// workbench minimizes it instead of hiding it, so it can be found again.
struct TrayShown(bool);

/// The arguments a second start handed over (Windows, Linux): its links, or a plain start, which
/// brings the workbench forward.
fn handle_args(app: &tauri::AppHandle, args: &[String]) {
    let links: Vec<&String> = args.iter().filter(|arg| arg.starts_with("otterflo:")).collect();
    for link in &links {
        handle_deep_link(app, link);
    }
    if links.is_empty() && !platform::login::started_in_background(args) {
        windows::focus_main(app);
    }
}

/// The Mac's default menu bar, with Zoom In, Zoom Out and Actual Size in its View menu, and Show
/// Log in its Help menu (which is empty otherwise) when the app keeps a log file.
#[cfg(target_os = "macos")]
fn app_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{HELP_SUBMENU_ID, Menu, MenuItem, MenuItemKind, PredefinedMenuItem};
    let menu = Menu::default(app)?;
    let items = [
        MenuItem::with_id(app, zoom::MENU_ACTUAL, "Actual Size", true, Some("CmdOrCtrl+0"))?,
        MenuItem::with_id(app, zoom::MENU_IN, "Zoom In", true, Some("CmdOrCtrl+="))?,
        MenuItem::with_id(app, zoom::MENU_OUT, "Zoom Out", true, Some("CmdOrCtrl+-"))?,
    ];
    for item in menu.items()? {
        let MenuItemKind::Submenu(submenu) = item else { continue };
        if submenu.text()? == "View" {
            submenu.append(&PredefinedMenuItem::separator(app)?)?;
            for zoom in &items {
                submenu.append(zoom)?;
            }
        } else if submenu.id() == HELP_SUBMENU_ID && logs::path().is_some() {
            submenu.append(&MenuItem::with_id(app, logs::MENU_SHOW, "Show Log", true, None::<&str>)?)?;
        }
    }
    Ok(menu)
}

pub fn run() {
    // The console, and a log file that rotates (src/logs.rs): an app opened from Finder keeps one too.
    logs::init(std::env::home_dir().as_deref());

    let mut config = Config::load().expect("the app's settings");
    let args: Vec<String> = std::env::args().skip(1).collect();
    // One app at a time off the Mac: a second start hands its links to the first and quits.
    let instance = if platform::OS == platform::Os::Macos {
        None
    } else {
        match tauri::async_runtime::block_on(platform::instance::claim(&hook_protocol::helper_dir(&config.home), args.clone())) {
            Some(platform::instance::Claim::HandedOver) => return,
            Some(platform::instance::Claim::First(listener)) => Some(listener),
            None => None,
        }
    };
    let background = platform::login::started_in_background(&args);
    tracing::info!(web = %config.web_url, api = %config.api_url, os = platform::OS.name(), "starting");

    // Drives in Finder (src/drives), when the app runs from a bundle with the drive extension in
    // it; otherwise (`tauri dev`, a build without the extension) plain folders stand in.
    // Debug builds: `OTTERFLO_DRIVES=folders` uses plain folders even in a bundle with the extension.
    // Windows and Linux have no drives: workspace folders only.
    let folders_only = !platform::OS.drives() || (cfg!(debug_assertions) && std::env::var("OTTERFLO_DRIVES").is_ok_and(|value| value == "folders"));
    let real = if folders_only { Err(anyhow::anyhow!("OTTERFLO_DRIVES=folders")) } else { drives::FileProviderDrives::new(&config) };
    let drives: Arc<dyn DriveHost> = match real {
        Ok(real) => {
            // The extension's App Group is also the Keychain access group it reads tokens from.
            config.app_group = Some(real.app_group().to_string());
            Arc::new(real)
        }
        Err(error) => {
            if platform::OS.drives() {
                tracing::warn!("drives as plain folders under ~/Otterflo: {error}");
            }
            Arc::new(StubDrives::new(&config.home, &config.data_dir))
        }
    };

    // Saved sign-ins: the Keychain, Windows Credential Manager, or the Secret Service (platform).
    #[cfg(target_os = "macos")]
    let secrets: Arc<dyn SecretStore> = Arc::new(accounts::keychain::Keychain::new(config.app_group.clone()));
    #[cfg(windows)]
    let secrets: Arc<dyn SecretStore> = Arc::new(platform::windows::CredentialStore::new(accounts::keychain::SESSION_SERVICE));
    #[cfg(target_os = "linux")]
    let secrets: Arc<dyn SecretStore> = Arc::new(platform::linux::SecretService::new(accounts::keychain::SESSION_SERVICE, |line| platform::linux::tell("Otterflo can't save your sign-in", line)));
    let state = AppState::new(config.clone(), secrets, drives).expect("the app's data folder");
    // The person's own MCP servers on this computer (src/local_servers): their secret values, in a service of their own.
    #[cfg(target_os = "macos")]
    let local_secrets: Arc<dyn SecretStore> = Arc::new(accounts::keychain::Keychain::for_local_servers());
    #[cfg(windows)]
    let local_secrets: Arc<dyn SecretStore> = Arc::new(platform::windows::CredentialStore::new(local_servers::SECRET_SERVICE));
    #[cfg(target_os = "linux")]
    let local_secrets: Arc<dyn SecretStore> = Arc::new(platform::linux::SecretService::new(local_servers::SECRET_SERVICE, |_| {}));
    state.folders().shared().agent_files.local_servers().set_secrets(local_secrets);
    // Run my tasks on this computer (src/mac_runs): each runner token, in a service of its own.
    #[cfg(target_os = "macos")]
    let runner_tokens: Arc<dyn SecretStore> = Arc::new(accounts::keychain::Keychain::for_runners(config.app_group.clone()));
    #[cfg(windows)]
    let runner_tokens: Arc<dyn SecretStore> = Arc::new(platform::windows::CredentialStore::new(accounts::keychain::RUNNER_SERVICE));
    #[cfg(target_os = "linux")]
    let runner_tokens: Arc<dyn SecretStore> = Arc::new(platform::linux::SecretService::new(accounts::keychain::RUNNER_SERVICE, |_| {}));
    let mac_runs = mac_runs::MacRuns::new(config.api_url.clone(), &config.user_agent(), &config.device_name, &config.data_dir, runner_tokens)
        .expect("the app's data folder");

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(zoom::Zoom::load(&config.data_dir))
        .manage(state)
        .manage(mac_runs.clone())
        .invoke_handler(tauri::generate_handler![bridge::bridge])
        .setup(move |app| {
            // Only pages from the configured Otterflo address reach the bridge.
            app.add_capability(
                CapabilityBuilder::new("web-app")
                    .remote(format!("{}/*", config.web_origin()))
                    .windows([windows::MAIN, windows::MENU_BAR])
                    .permission("allow-bridge")
                    .permission("core:window:allow-start-dragging")
                    .permission("core:window:allow-internal-toggle-maximize"),
            )?;

            let handle = app.handle().clone();
            let state = app.state::<AppState>();
            state.set_notifier(move |change| {
                let script = bridge::event_script(change);
                for window in handle.webview_windows().values() {
                    let _ = window.eval(&script);
                }
                if matches!(change, Change::Navigate { .. } | Change::Notification { .. }) {
                    windows::focus_main(&handle);
                }
            });
            // A click on a notification a page showed (src/notifications.rs) goes back to the pages.
            let clicks = app.handle().clone();
            notifications::start(move |id| {
                if let Some(state) = clicks.try_state::<AppState>() {
                    state.notify(Change::Notification { id });
                }
            });

            // Started at login (Windows, Linux): the workbench waits, hidden, until the tray opens it.
            let tray_shown = platform::tray_available();
            app.manage(TrayShown(tray_shown));
            windows::create_main_shown(app.handle(), &config, if state.has_accounts() { "/" } else { "/desktop/setup" }, !(background && tray_shown))?;
            windows::create_menu_bar(app.handle(), &config)?;
            if platform::OS != platform::Os::Macos {
                // The helpers' place and the app's path for them; start at login, once decided.
                platform::helpers::settle();
                if let (Some(login), Some(app_path)) = (platform::login::for_this_os(&config.home), platform::login::app_path()) {
                    platform::login::settle(login.as_ref(), &config.data_dir, &app_path);
                }
                // `otterflo://` links, for this user, pointing at this app: the installers register
                // them too, but an AppImage (or a build run from a folder) has no installer, and the
                // browser's sign-in comes back through them.
                if let Err(error) = app.deep_link().register_all() {
                    tracing::warn!("otterflo:// links: {error}");
                }
                if let Some(listener) = instance {
                    let handoffs = app.handle().clone();
                    tauri::async_runtime::spawn(platform::instance::serve(listener, move |args| {
                        let app = handoffs.clone();
                        let _ = handoffs.run_on_main_thread(move || handle_args(&app, &args));
                    }));
                }
            }
            // Updates (src/updates.rs): before the menu, which shows where they are.
            let key = updates::configured_key(app.handle());
            app.manage(updates::Updates::new(updates::source(cfg!(debug_assertions), &key, |name| std::env::var(name).ok())));
            let notify = app.handle().clone();
            app.state::<updates::Updates>().set_notifier(move || {
                if let Some(state) = notify.try_state::<AppState>() {
                    state.notify(Change::Updates);
                }
            });
            if tray_shown {
                tray::create(app)?;
            } else {
                tracing::info!("no tray on this desktop: the workbench stays in the taskbar");
            }
            updates::start(app.handle());
            // Zoom (src/zoom.rs): View's items in the Mac's menu bar (the tray's menu elsewhere),
            // heard here from wherever they are chosen; every window at this computer's level.
            // Help › Show Log shows the log file in Finder (src/logs.rs).
            #[cfg(target_os = "macos")]
            app.set_menu(app_menu(app.handle())?)?;
            app.on_menu_event(|app, event| {
                if let Some(step) = zoom::Step::from_menu(event.id().as_ref()) {
                    zoom::take(app, step);
                } else if event.id() == logs::MENU_SHOW
                    && let Some(path) = logs::path()
                {
                    tauri::async_runtime::spawn(async move {
                        if let Err(error) = platform::reveal(path).await {
                            tracing::warn!("Show Log: {error}");
                        }
                    });
                }
            });
            zoom::apply(app.handle());
            #[cfg(debug_assertions)]
            tray::open_at_start(app.handle());

            let links = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    handle_deep_link(&links, url.as_str());
                }
            });
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                for url in urls {
                    handle_deep_link(app.handle(), url.as_str());
                }
            }

            let background = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let state = background.state::<AppState>();
                if let Err(error) = state.refresh_hook() {
                    tracing::warn!("Claude Code's hook: {error}");
                }
                state.write_roots().await;
                state.refresh_accounts(true).await;
                // Workspace folders sync in the app itself.
                state.start_folders().await;
                // Agents' tokens for otterflo-mcp, once the drives and folders are known, so an
                // agent that started the app is answered for its folder (src/mcp_socket.rs).
                let tokens = background.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(error) = mcp_socket::listen(tokens).await {
                        tracing::warn!("mcp socket: {error}");
                    }
                });
                // Key-based Claude Code connections become its switch (contracts/agents-anywhere.md, "Upgrading a folder").
                state.upgrade_key_connections().await;
                tray::keep_status(background.clone());
                // Run my tasks on this Mac: its own task, so looking for Claude Code doesn't hold up the hook's socket.
                let macs = background.state::<Arc<mac_runs::MacRuns>>().inner().clone();
                let host = Arc::new(mac_runs::AppHost(background.clone()));
                tauri::async_runtime::spawn(async move { macs.start(host).await });
                if let Err(error) = hook_socket::listen(background.clone()).await {
                    tracing::warn!("hook socket: {error}");
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| match event {
            // The panel closes when the person clicks elsewhere, like a menu.
            WindowEvent::Focused(false) if window.label() == windows::MENU_BAR => {
                let _ = window.hide();
            }
            // Closing the workbench keeps the app (and its drives) running in the menu bar, or the
            // tray. Without a tray, it minimizes, so the taskbar still has it.
            WindowEvent::CloseRequested { api, .. } if window.label() == windows::MAIN => {
                api.prevent_close();
                if window.try_state::<TrayShown>().is_none_or(|shown| shown.0) {
                    let _ = window.hide();
                } else {
                    let _ = window.minimize();
                }
            }
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("the Otterflo app");

    app.run(move |app, event| match event {
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => windows::focus_main(app),
        // Runs on this Mac end before the app does, saying so (contracts/desktop.md, "The app quit").
        RunEvent::Exit => tauri::async_runtime::block_on(mac_runs.shutdown()),
        _ => {
            let _ = app;
        }
    });
}
