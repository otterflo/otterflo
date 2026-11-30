//! The local socket `otterflo-hook` writes to (apps/desktop/hook): one JSON line for each file
//! Claude Code changed. It is `~/Library/Application Support/Otterflo/hook.sock`, 0600 in a 0700
//! folder, so only this user connects; anything that isn't an edit inside a drive is dropped.

use std::os::unix::fs::PermissionsExt;

use tauri::{AppHandle, Manager};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
use tokio::net::UnixListener;

use crate::hook_protocol::{self, Edit};
use crate::state::AppState;

/// A line longer than this is not from the helper.
const MAX_LINE: u64 = 64 * 1024;

pub async fn listen(app: AppHandle) -> anyhow::Result<()> {
    let path = app.state::<AppState>().hook_dir()?.join(hook_protocol::SOCKET_NAME);
    let _ = std::fs::remove_file(&path);
    let listener = UnixListener::bind(&path)?;
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))?;
    loop {
        let (stream, _) = listener.accept().await?;
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stream.take(MAX_LINE)).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if let Ok(edit) = serde_json::from_str::<Edit>(&line) {
                    app.state::<AppState>().record_edit(edit);
                }
            }
        });
    }
}
