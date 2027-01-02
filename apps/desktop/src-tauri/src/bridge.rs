//! `window.otterfloDesktop` (contracts/desktop.md, "The bridge"). src/bridge.js defines it in the
//! web app's pages and sends every call to the one `bridge` command, which only pages from the
//! configured Otterflo address may invoke (the `web-app` capability, src/lib.rs).

use std::sync::Arc;

use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use crate::claude_code::open::OpenApp;
use crate::mac_runs::MacRuns;
use crate::state::{AppState, BridgeError, BridgeResult, Change};
use crate::windows;

#[cfg(debug_assertions)]
fn app_label(app: &AppHandle) -> String {
    app.webview_windows().keys().cloned().collect::<Vec<_>>().join(",")
}

/// The script that defines the bridge, for the configured web origin only.
pub fn script(web_origin: &str) -> String {
    let script = include_str!("bridge.js")
        .replace("__OTTERFLO_WEB_ORIGIN__", &serde_json::to_string(web_origin).expect("a string"))
        .replace("__OTTERFLO_TOP_ROW__", &windows::TOP_ROW.to_string());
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
    /// `setFolder`: the drive is on, and the person said to use the folder instead.
    replace_drive: Option<bool>,
    /// `folderStatus`: read the repo mounts and check every repo now (D18b opened).
    refresh: Option<bool>,
    /// `setLeftOut`: also move the team folder's files here to the Trash once it is left out.
    trash: Option<bool>,
    /// `syncStatus`: read this drive's repo mounts and check its repos and links now (its page opened).
    refresh_repos: Option<String>,
    /// `testLocalServer`: the saved server the form edits, whose secrets fill the values left out.
    server_id: Option<String>,
}

/// `addPrivateFiles`: which runs on this computer may use the files.
#[derive(Debug, Deserialize)]
struct PrivateUses {
    tasks: bool,
    chats: bool,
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
        // The computer the app runs on: what the desktop pages adapt to (`platform`).
        "platform" => json(crate::platform::info()),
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
            let user_id = arg::<String>(&args, 0, "userId")?;
            // Its Macs turn off first, while its session can still tell Otterflo.
            app.state::<Arc<MacRuns>>().turn_off_user(&user_id).await;
            state.sign_out(&user_id).await?;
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
            let workspace: String = arg(&args, 0, "workspaceId")?;
            state.set_drive(&workspace, arg(&args, 1, "on")?, options.user_id.as_deref()).await?;
            app.state::<Arc<MacRuns>>().workspace_changed(&workspace, options.user_id.as_deref()).await;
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
        "openTerminal" => {
            state.open_terminal(&arg::<String>(&args, 0, "path")?).await?;
            json(())
        }

        // Workspace folders (D18a, D18b)
        "folderPlan" => {
            let options = options(&args, 2)?;
            let path: Option<String> = arg(&args, 1, "path")?;
            json(state.folder_plan(&arg::<String>(&args, 0, "workspaceId")?, path.as_deref(), options.user_id.as_deref()).await?)
        }
        "chooseFolder" => {
            let start: Option<String> = arg(&args, 0, "path")?;
            let start = start.map(|path| match path.strip_prefix("~/") {
                Some(rest) => state.config.home.join(rest),
                None => std::path::PathBuf::from(path),
            });
            let picked = crate::folders::picker::choose(&app, start.or_else(|| Some(crate::state::folder_actions::suggested_parent(&state.config.home))))
                .await
                .map_err(|error| BridgeError::new("failed", error.to_string()))?;
            json(picked.map(|path| path.display().to_string()))
        }
        "setFolder" => {
            let options = options(&args, 2)?;
            let path: Option<String> = arg(&args, 1, "path")?;
            let workspace: String = arg(&args, 0, "workspaceId")?;
            state.set_folder(&workspace, path.as_deref(), options.user_id.as_deref(), options.replace_drive.unwrap_or(false)).await?;
            app.state::<Arc<MacRuns>>().workspace_changed(&workspace, options.user_id.as_deref()).await;
            json(())
        }
        "folderStatus" => {
            let options = options(&args, 1)?;
            json(state.folder_status(&arg::<String>(&args, 0, "workspaceId")?, options.user_id.as_deref(), options.refresh.unwrap_or(false)).await?)
        }
        "pullRepo" => {
            let options = options(&args, 2)?;
            state.pull_repo(&arg::<String>(&args, 0, "workspaceId")?, &arg::<String>(&args, 1, "path")?, options.user_id.as_deref()).await?;
            json(())
        }
        "cloneRepo" => {
            let options = options(&args, 2)?;
            state.clone_repo(&arg::<String>(&args, 0, "workspaceId")?, &arg::<String>(&args, 1, "path")?, options.user_id.as_deref()).await?;
            json(())
        }
        "setLeftOut" => {
            let options = options(&args, 3)?;
            state
                .set_left_out(
                    &arg::<String>(&args, 0, "workspaceId")?,
                    &arg::<String>(&args, 1, "path")?,
                    arg(&args, 2, "leftOut")?,
                    options.trash.unwrap_or(false),
                    options.user_id.as_deref(),
                )
                .await?;
            json(())
        }

        // A repo's private files on this computer (src/private_files): names only, never a value.
        "privateFiles" => json(state.private_files(&arg::<String>(&args, 0, "workspaceId")?, &arg::<String>(&args, 1, "path")?, options(&args, 2)?.user_id.as_deref()).await?),
        "addPrivateFiles" => {
            let options = options(&args, 4)?;
            let uses: PrivateUses = arg(&args, 3, "uses")?;
            let files: Vec<String> = arg(&args, 2, "files")?;
            json(state.add_private_files(&arg::<String>(&args, 0, "workspaceId")?, &arg::<String>(&args, 1, "path")?, &files, uses.tasks, uses.chats, options.user_id.as_deref()).await?)
        }
        "removePrivateFile" => {
            let options = options(&args, 3)?;
            let file: String = arg(&args, 2, "file")?;
            json(state.remove_private_file(&arg::<String>(&args, 0, "workspaceId")?, &arg::<String>(&args, 1, "path")?, &file, options.user_id.as_deref()).await?)
        }
        "notNowPrivateFiles" => {
            let options = options(&args, 3)?;
            let files: Vec<String> = arg(&args, 2, "files")?;
            json(state.not_now_private_files(&arg::<String>(&args, 0, "workspaceId")?, &arg::<String>(&args, 1, "path")?, &files, options.user_id.as_deref()).await?)
        }
        "choosePrivateFile" => {
            let options = options(&args, 2)?;
            let (workspace, path): (String, String) = (arg(&args, 0, "workspaceId")?, arg(&args, 1, "path")?);
            let start = state.private_files_folder(&workspace, &path, options.user_id.as_deref()).await?;
            let picked = crate::folders::picker::choose_file(&app, start).await.map_err(|error| BridgeError::new("failed", error.to_string()))?;
            match picked {
                Some(picked) => json(state.picked_private_file(&workspace, &path, &picked, options.user_id.as_deref()).await?),
                None => json(Option::<String>::None),
            }
        }
        "showPrivateFile" => {
            let options = options(&args, 3)?;
            let file: String = arg(&args, 2, "file")?;
            state.show_private_file(&arg::<String>(&args, 0, "workspaceId")?, &arg::<String>(&args, 1, "path")?, &file, options.user_id.as_deref()).await?;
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

        // Agents in the folder's root (contracts/agents-anywhere.md, "Connect, per agent"): the Agents card.
        "agents" => json(state.agents(&arg::<String>(&args, 0, "workspaceId")?, options(&args, 1)?.user_id.as_deref()).await?),
        "setAgentConnected" => {
            let options = options(&args, 3)?;
            let agent: String = arg(&args, 1, "agentId")?;
            json(state.set_agent_connected(&arg::<String>(&args, 0, "workspaceId")?, &agent, arg(&args, 2, "on")?, options.user_id.as_deref()).await?)
        }
        "addMovedToInstructions" => {
            let options = options(&args, 2)?;
            let path: String = arg(&args, 1, "path")?;
            json(state.add_moved_to_instructions(&arg::<String>(&args, 0, "workspaceId")?, &path, options.user_id.as_deref()).await?)
        }
        "dismissMovedFile" => {
            let options = options(&args, 2)?;
            let path: String = arg(&args, 1, "path")?;
            json(state.dismiss_moved_file(&arg::<String>(&args, 0, "workspaceId")?, &path, options.user_id.as_deref()).await?)
        }

        // The person's own MCP servers on this computer (src/local_servers): "On this computer" on the Plugins page.
        "localServers" => json(state.local_servers(&arg::<String>(&args, 0, "workspaceId")?, options(&args, 1)?.user_id.as_deref()).await?),
        "addLocalServer" => {
            let options = options(&args, 2)?;
            let input = crate::state::server_input(args.get(1).unwrap_or(&Value::Null))?;
            json(state.add_local_server(&arg::<String>(&args, 0, "workspaceId")?, &input, options.user_id.as_deref()).await?)
        }
        "updateLocalServer" => {
            let options = options(&args, 3)?;
            let input = crate::state::server_input(args.get(2).unwrap_or(&Value::Null))?;
            json(state.update_local_server(&arg::<String>(&args, 0, "workspaceId")?, &arg::<String>(&args, 1, "serverId")?, &input, options.user_id.as_deref()).await?)
        }
        "setLocalServerEnabled" => {
            let options = options(&args, 3)?;
            json(state.set_local_server_enabled(&arg::<String>(&args, 0, "workspaceId")?, &arg::<String>(&args, 1, "serverId")?, arg(&args, 2, "enabled")?, options.user_id.as_deref()).await?)
        }
        "removeLocalServer" => {
            let options = options(&args, 2)?;
            state.remove_local_server(&arg::<String>(&args, 0, "workspaceId")?, &arg::<String>(&args, 1, "serverId")?, options.user_id.as_deref()).await?;
            json(())
        }
        "testLocalServer" => {
            let options = options(&args, 2)?;
            let input = crate::state::server_input(args.get(1).unwrap_or(&Value::Null))?;
            json(state.test_local_server(&arg::<String>(&args, 0, "workspaceId")?, &input, options.server_id.as_deref(), options.user_id.as_deref()).await?)
        }

        // This Mac
        "syncStatus" => json(state.sync_status(options(&args, 0)?.refresh_repos.as_deref()).await?),
        "pauseSync" => {
            state.pause_sync(arg(&args, 0, "on")?).await?;
            json(())
        }

        // Run my tasks on this Mac (D19, src/mac_runs)
        "macRuns" => json(app.state::<Arc<MacRuns>>().view(&arg::<String>(&args, 0, "workspaceId")?, options(&args, 1)?.user_id.as_deref())?),
        "setMacRuns" => {
            let options = options(&args, 2)?;
            let macs = app.state::<Arc<MacRuns>>().inner().clone();
            json(macs.set(&arg::<String>(&args, 0, "workspaceId")?, arg(&args, 1, "on")?, options.user_id.as_deref()).await?)
        }
        "setWhenAway" => {
            let options = options(&args, 2)?;
            let when_away: String = arg(&args, 1, "whenAway")?;
            json(app.state::<Arc<MacRuns>>().set_when_away(&arg::<String>(&args, 0, "workspaceId")?, &when_away, options.user_id.as_deref()).await?)
        }
        "setKeepAwake" => {
            let options = options(&args, 2)?;
            let keep_awake: String = arg(&args, 1, "keepAwake")?;
            json(app.state::<Arc<MacRuns>>().set_keep_awake(&arg::<String>(&args, 0, "workspaceId")?, &keep_awake, options.user_id.as_deref()).await?)
        }
        "installClaudeAdapter" => {
            let options = options(&args, 1)?;
            json(app.state::<Arc<MacRuns>>().install_adapter(&arg::<String>(&args, 0, "workspaceId")?, options.user_id.as_deref()).await?)
        }
        "installAdapter" => {
            let options = options(&args, 2)?;
            let agent: String = arg(&args, 1, "agent")?;
            json(app.state::<Arc<MacRuns>>().install_agent_adapter(&arg::<String>(&args, 0, "workspaceId")?, &agent, options.user_id.as_deref()).await?)
        }
        // Antigravity on this Mac (src/antigravity): its switch, sign-in and own `agy`.
        "setAntigravity" => {
            let options = options(&args, 2)?;
            json(app.state::<Arc<MacRuns>>().set_antigravity(&arg::<String>(&args, 0, "workspaceId")?, arg(&args, 1, "on")?, options.user_id.as_deref()).await?)
        }
        "signInAntigravity" => {
            let options = options(&args, 1)?;
            json(app.state::<Arc<MacRuns>>().sign_in_antigravity(&arg::<String>(&args, 0, "workspaceId")?, options.user_id.as_deref()).await?)
        }
        "sendAntigravityCode" => {
            let options = options(&args, 2)?;
            let code: String = arg(&args, 1, "code")?;
            json(app.state::<Arc<MacRuns>>().send_antigravity_code(&arg::<String>(&args, 0, "workspaceId")?, &code, options.user_id.as_deref()).await?)
        }
        "cancelAntigravitySignIn" => {
            let options = options(&args, 1)?;
            json(app.state::<Arc<MacRuns>>().cancel_antigravity_sign_in(&arg::<String>(&args, 0, "workspaceId")?, options.user_id.as_deref()).await?)
        }
        "signOutAntigravity" => {
            let options = options(&args, 1)?;
            json(app.state::<Arc<MacRuns>>().sign_out_antigravity(&arg::<String>(&args, 0, "workspaceId")?, options.user_id.as_deref()).await?)
        }
        "setAntigravityPath" => {
            let options = options(&args, 2)?;
            let path: Option<String> = arg(&args, 1, "path")?;
            json(app.state::<Arc<MacRuns>>().set_antigravity_path(&arg::<String>(&args, 0, "workspaceId")?, path.as_deref(), options.user_id.as_deref()).await?)
        }

        // Notifications (src/notifications.rs): the page decides when; a click comes back as `notification`.
        "notify" => {
            crate::notifications::show(&crate::notifications::notice(args.first())?).await?;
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
        // Where updates are, as the menu's item says it; null in a build that doesn't look.
        "shell.updates" => {
            let current = app.package_info().version.to_string();
            json(app.try_state::<crate::updates::Updates>().and_then(|updates| updates.status(&current)))
        }
        // As the menu's item: installs a downloaded release and restarts, or looks now.
        "shell.checkForUpdates" => {
            crate::updates::chosen(&app);
            json(())
        }
        // Zoom's keys, heard in the page (src/zoom.rs): `in`, `out` or `actual`; the new percent.
        "shell.zoom" => {
            let step: String = arg(&args, 0, "step")?;
            let step = crate::zoom::Step::parse(&step).ok_or_else(|| BridgeError::new("invalid", "Zoom is in, out or actual."))?;
            json(crate::zoom::take(&app, step))
        }
        // As the menu's Quit: a downloaded update goes in place first (src/updates.rs).
        "shell.quit" => {
            crate::updates::quit(&app);
            json(())
        }
        other => Err(BridgeError::new("invalid", format!("No bridge method {other}."))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The page draws its top row as high as the app says, with the traffic lights in the middle of it.
    #[test]
    fn the_page_hears_how_high_its_top_row_is() {
        let script = script("https://app.acme.example");
        assert!(script.contains(&format!("topRow: {}", windows::TOP_ROW)));
        assert!(!script.contains("__OTTERFLO_"), "every name in bridge.js is filled in");
    }

    #[test]
    fn a_clicked_notification_reaches_the_pages_with_its_id() {
        assert_eq!(
            event_script(&Change::Notification { id: "agents:ws-1:run-2".into() }),
            r#"window.dispatchEvent(new CustomEvent("otterflo-desktop", { detail: {"what":"notification","id":"agents:ws-1:run-2"} }));"#
        );
    }
}
