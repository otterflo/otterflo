//! Otterflo for macOS (contracts/desktop.md): the workbench in a Mac window, several accounts,
//! the menu bar extra, the bridge to the web UI and the person's own Claude Code.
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
pub mod mac_runs;
pub mod mcp_socket;
pub mod notifications;
pub mod power;
pub mod random;
pub mod state;
pub mod tray;
pub mod updates;
pub mod windows;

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

pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_env("OTTERFLO_LOG").unwrap_or_else(|_| "info".into()))
        .init();

    let mut config = Config::load().expect("the app's settings");
    tracing::info!(web = %config.web_url, api = %config.api_url, "starting");

    // Drives in Finder (src/drives), when the app runs from a bundle with the drive extension in
    // it; otherwise (`tauri dev`, a build without the extension) plain folders stand in.
    // Debug builds: `OTTERFLO_DRIVES=folders` uses plain folders even in a bundle with the extension.
    let folders_only = cfg!(debug_assertions) && std::env::var("OTTERFLO_DRIVES").is_ok_and(|value| value == "folders");
    let real = if folders_only { Err(anyhow::anyhow!("OTTERFLO_DRIVES=folders")) } else { drives::FileProviderDrives::new(&config) };
    let drives: Arc<dyn DriveHost> = match real {
        Ok(real) => {
            // The extension's App Group is also the Keychain access group it reads tokens from.
            config.app_group = Some(real.app_group().to_string());
            Arc::new(real)
        }
        Err(error) => {
            tracing::warn!("drives as plain folders under ~/Otterflo: {error}");
            Arc::new(StubDrives::new(&config.home, &config.data_dir))
        }
    };

    #[cfg(target_os = "macos")]
    let secrets: Arc<dyn SecretStore> = Arc::new(accounts::keychain::Keychain::new(config.app_group.clone()));
    #[cfg(not(target_os = "macos"))]
    let secrets: Arc<dyn SecretStore> = Arc::new(accounts::keychain::MemoryStore::default());
    let state = AppState::new(config.clone(), secrets, drives).expect("the app's data folder");
    // Run my tasks on this Mac (src/mac_runs): each Mac's runner token, in a Keychain service of its own.
    #[cfg(target_os = "macos")]
    let runner_tokens: Arc<dyn SecretStore> = Arc::new(accounts::keychain::Keychain::for_runners(config.app_group.clone()));
    #[cfg(not(target_os = "macos"))]
    let runner_tokens: Arc<dyn SecretStore> = Arc::new(accounts::keychain::MemoryStore::default());
    let mac_runs = mac_runs::MacRuns::new(config.api_url.clone(), &config.user_agent(), &config.device_name, &config.data_dir, runner_tokens)
        .expect("the app's data folder");

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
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

            windows::create_main(app.handle(), &config, if state.has_accounts() { "/" } else { "/desktop/setup" })?;
            windows::create_menu_bar(app.handle(), &config)?;
            // Updates (src/updates.rs): before the menu, which shows where they are.
            let key = updates::configured_key(app.handle());
            app.manage(updates::Updates::new(updates::source(cfg!(debug_assertions), &key, |name| std::env::var(name).ok())));
            let notify = app.handle().clone();
            app.state::<updates::Updates>().set_notifier(move || {
                if let Some(state) = notify.try_state::<AppState>() {
                    state.notify(Change::Updates);
                }
            });
            tray::create(app)?;
            updates::start(app.handle());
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
            // Closing the workbench keeps the app (and its drives) running in the menu bar.
            WindowEvent::CloseRequested { api, .. } if window.label() == windows::MAIN => {
                api.prevent_close();
                let _ = window.hide();
            }
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("the Otterflo app");

    app.run(move |app, event| match event {
        RunEvent::Reopen { .. } => windows::focus_main(app),
        // Runs on this Mac end before the app does, saying so (contracts/desktop.md, "The app quit").
        RunEvent::Exit => tauri::async_runtime::block_on(mac_runs.shutdown()),
        _ => {}
    });
}
