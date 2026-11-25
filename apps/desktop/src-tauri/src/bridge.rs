//! `window.otterfloDesktop` (contracts/desktop.md, "The bridge"). src/bridge.js defines it in the
//! web app's pages and sends every call to the one `bridge` command, which only pages from the
//! configured Otterflo address may invoke (the `web-app` capability, src/lib.rs).

use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use crate::claude_code::open::OpenApp;
use crate::state::{AppState, BridgeError, BridgeResult, Change};
use crate::windows;

#[cfg(debug_assertions)]
fn app_label(app: &AppHandle) -> String {
    app.webview_windows().keys().cloned().collect::<Vec<_>>().join(",")
}

/// The script that defines the bridge, for the configured web origin only.
pub fn script(web_origin: &str) -> String {
    let script = include_str!("bridge.js").replace("__OTTERFLO_WEB_ORIGIN__", &serde_json::to_string(web_origin).expect("a string"));
    if cfg!(debug_assertions) {
        // Debug builds send the page's errors to the app's log.
        return format!("{script}\n{}", include_str!("debug-errors.js"));
    }
    script
}

/// `window.dispatchEvent(new CustomEvent("otterflo-desktop", { detail }))`, for every page.
pub fn event_script(change: &Change) -> String {
    let detail = serde_json::to_string(change).unwrap_or_else(|_| "{}".into());
    format!("window.dispatchEvent(new CustomEvent(\"otterflo-desktop\", {{ detail: {detail} }}));")
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Options {
    /// Which account's workspace, when two signed-in accounts share one.
    user_id: Option<String>,
    /// `connect`: add the hook that labels Claude Code's edits (the person said yes).
    label_edits: Option<bool>,
    /// `claudeCode`: look for Claude Code again instead of using what was found.
    check_again: Option<bool>,
}

fn arg<T: DeserializeOwned>(args: &[Value], index: usize, name: &str) -> BridgeResult<T> {
    let value = args.get(index).cloned().unwrap_or(Value::Null);
    serde_json::from_value(value).map_err(|_| BridgeError::new("invalid", format!("{name} is missing or the wrong type.")))
}

fn options(args: &[Value], index: usize) -> BridgeResult<Options> {
    match args.get(index) {
        None | Some(Value::Null) => Ok(Options::default()),
        Some(value) => serde_json::from_value(value.clone()).map_err(|_| BridgeError::new("invalid", "Unknown options.")),
    }
}

fn json<T: serde::Serialize>(value: T) -> BridgeResult<Value> {
    serde_json::to_value(value).map_err(|error| BridgeError::new("failed", error.to_string()))
}

#[tauri::command]
pub async fn bridge(app: AppHandle, state: State<'_, AppState>, method: String, args: Option<Vec<Value>>) -> Result<Value, BridgeError> {
    let args = args.unwrap_or_default();
    let state: &AppState = &state;
    #[cfg(debug_assertions)]
    if method != "debug.log" {
        tracing::debug!(%method, "bridge call");
    }
    match method.as_str() {
        // Accounts
        "accounts" => {
            let refresh = app.clone();
            tauri::async_runtime::spawn(async move {
                refresh.state::<AppState>().refresh_accounts(false).await;
            });
            json(state.accounts())
        }
        "activeAccount" => json(state.active_account()),
        "switchAccount" => {
            state.switch_account(&arg::<String>(&args, 0, "userId")?)?;
            json(())
        }
        "addAccount" => {
            let (url, done) = state.start_sign_in();
            windows::open_external(url.as_str())?;
            match tokio::time::timeout(crate::accounts::sign_in::PENDING_FOR, done).await {
                Ok(Ok(result)) => json(result?),
                // Timed out, or the app is shutting down.
                _ => json(Option::<()>::None),
            }
        }
        "signOut" => {
            state.sign_out(&arg::<String>(&args, 0, "userId")?).await?;
            if !state.has_accounts() {
                windows::show_page(&app, "/desktop/setup");
            }
            json(())
        }
        "authHeader" => json(state.auth_header()?),

        // Drives
        "drives" => json(state.drives().await?),
        "setDrive" => {
            let options = options(&args, 2)?;
            state.set_drive(&arg::<String>(&args, 0, "workspaceId")?, arg(&args, 1, "on")?, options.user_id.as_deref()).await?;
            json(())
        }
        "keepOnThisMac" => {
            state.keep_on_this_mac(&arg::<String>(&args, 0, "path")?, arg(&args, 1, "on")?).await?;
            json(())
        }
        "revealInFinder" => {
            state.reveal_in_finder(&arg::<String>(&args, 0, "path")?).await?;
            json(())
        }

        // Claude Code
        "claudeCode" => json(state.claude_code(options(&args, 0)?.check_again.unwrap_or(false)).await),
        "connect" => {
            let options = options(&args, 1)?;
            state.connect(&arg::<String>(&args, 0, "workspaceId")?, options.user_id.as_deref(), options.label_edits).await?;
            json(())
        }
        "disconnect" => {
            let options = options(&args, 1)?;
            state.disconnect(&arg::<String>(&args, 0, "workspaceId")?, options.user_id.as_deref()).await?;
            json(())
        }
        "openIn" => {
            let workspace: String = arg(&args, 0, "workspaceId")?;
            let app_name: Option<String> = arg(&args, 1, "app")?;
            let open_with = match app_name {
                Some(name) => OpenApp::parse(&name).ok_or_else(|| BridgeError::new("invalid", "Open in Terminal, iTerm, VS Code or Cursor."))?,
                None => state.open_with(),
            };
            state.open_in(&workspace, open_with, options(&args, 2)?.user_id.as_deref()).await?;
            json(())
        }

        // This Mac
        "syncStatus" => json(state.sync_status().await?),
        "pauseSync" => {
            state.pause_sync(arg(&args, 0, "on")?).await?;
            json(())
        }

        // The menu bar extra's own actions (window.otterfloDesktopShell, src/bridge.js).
        "shell.openWindow" => {
            let page: Option<String> = arg(&args, 0, "page")?;
            windows::hide_menu_bar(&app);
            windows::focus_main(&app);
            if let Some(page) = page {
                state.notify(Change::Navigate { page });
            }
            json(())
        }
        "shell.hideMenuBar" => {
            windows::hide_menu_bar(&app);
            json(())
        }
        "shell.resize" => {
            let height: f64 = arg(&args, 0, "height")?;
            windows::resize_menu_bar(&app, height);
            json(())
        }
        // Debug builds: a page's errors, in the app's log (src/bridge.js).
        #[cfg(debug_assertions)]
        "debug.log" => {
            let message: String = arg(&args, 0, "message")?;
            tracing::warn!(window = %app_label(&app), "page: {}", message.chars().take(2000).collect::<String>());
            json(())
        }
        "shell.quit" => {
            app.exit(0);
            json(())
        }
        other => Err(BridgeError::new("invalid", format!("No bridge method {other}."))),
    }
}
